"""動作確認用のデモデータセット（STL + CAE 結果 CSV + 鋳造条件）を作る。

各サンプル: 板 + ボス（1〜3個）+ 押湯。寸法・位置・鋳造条件をランダムに変える。
凝固時間 ≒ k(条件) × (局所の厚み)^2 （Chvorinov 則の簡易版）+ 押湯の保温 + 底面の冷やし金 + ノイズ。
STL はボクセルの外側の面から作る（閉じたメッシュ）。

python -m mlab.demo ../data/demo --samples 12 --points 100000
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import ndimage

from .data import write_stl

SIZE = (240.0, 120.0, 80.0)   # 外形 [mm]


def _shape(rng) -> list[dict]:
    parts = [{"kind": "plate", "t": float(rng.uniform(8, 16))}]
    nb = int(rng.integers(1, 4))
    xs = np.sort(rng.uniform(30, 150, nb))
    for x in xs:
        parts.append({"kind": "boss", "x": float(x), "y": float(rng.uniform(40, 80)),
                      "r": float(rng.uniform(10, 22)), "h": float(rng.uniform(22, 48)),
                      "square": bool(rng.random() < 0.35)})
    parts.append({"kind": "riser", "x": float(rng.uniform(190, 212)), "y": 60.0,
                  "r": float(rng.uniform(15, 21)), "h": float(rng.uniform(55, 72))})
    return parts


def _occupancy(parts, pitch: float):
    n = [int(np.ceil(s / pitch)) for s in SIZE]
    c = [(np.arange(k) + 0.5) * pitch for k in n]
    x, y, z = np.meshgrid(*c, indexing="ij")
    occ = np.zeros(x.shape, bool)
    riser = np.zeros(x.shape, bool)
    for p in parts:
        if p["kind"] == "plate":
            occ |= (z < p["t"]) & (x > 8) & (x < 232) & (y > 12) & (y < 108)
        elif p["kind"] == "boss":
            if p["square"]:
                m = (np.abs(x - p["x"]) < p["r"]) & (np.abs(y - p["y"]) < p["r"] * 0.8)
            else:
                m = (x - p["x"]) ** 2 + (y - p["y"]) ** 2 < p["r"] ** 2
            occ |= m & (z < p["h"])
        else:
            m = ((x - p["x"]) ** 2 + (y - p["y"]) ** 2 < p["r"] ** 2) & (z < p["h"])
            occ |= m
            riser |= m
    return occ, riser, (x, y, z)


def _surface_tris(occ: np.ndarray, pitch: float) -> np.ndarray:
    """ボクセルの露出面を三角形に（外向き）。"""
    pad = np.pad(occ, 1)
    tris = []
    for ax in range(3):
        for sgn in (1, -1):
            nb = np.roll(pad, -sgn, axis=ax)
            face = pad & ~nb
            idx = np.argwhere(face[1:-1, 1:-1, 1:-1]).astype(np.float64)
            if not len(idx):
                continue
            base = idx.copy()
            if sgn > 0:
                base[:, ax] += 1
            u, v = [a for a in range(3) if a != ax]
            q = np.zeros((len(idx), 4, 3))
            q[:, 0] = base
            q[:, 1] = base; q[:, 1, u] += 1
            q[:, 2] = base; q[:, 2, u] += 1; q[:, 2, v] += 1
            q[:, 3] = base; q[:, 3, v] += 1
            # 右手系で外向きになるよう向きをそろえる
            flip = (sgn > 0) != ((v - u) % 3 == 1)
            t1 = q[:, [0, 1, 2]] if not flip else q[:, [0, 2, 1]]
            t2 = q[:, [0, 2, 3]] if not flip else q[:, [0, 3, 2]]
            tris.append(np.concatenate([t1, t2]))
    return (np.concatenate(tris) * pitch).astype(np.float32)


def pitch_for(target_points: int) -> float:
    """平均的な形状でボクセル数が target_points 前後になるピッチ（CAE と同じくデータセット内で共通）。"""
    rng = np.random.default_rng(123)
    vol = np.mean([_occupancy(_shape(rng), 4.0)[0].sum() * 64.0 for _ in range(6)])
    pitch = float(np.clip((vol / target_points) ** (1 / 3), 0.25, 8.0))
    return max(0.25, round(pitch * 4) / 4)   # 0.25mm 刻みにそろえる


def make_sample(rng, pitch: float) -> tuple[np.ndarray, pd.DataFrame, dict, dict]:
    parts = _shape(rng)
    occ, riser, (x, y, z) = _occupancy(parts, pitch)

    cond = {"pour_temp": round(float(rng.uniform(680, 740)), 1),      # 注湯温度 ℃
            "mold_temp": round(float(rng.uniform(150, 320)), 1),      # 金型温度 ℃
            "chill": int(rng.random() < 0.5)}                        # 底面冷やし金 有無

    depth = ndimage.distance_transform_edt(occ, sampling=pitch)
    sig = 6.0 / pitch
    num = ndimage.gaussian_filter(depth, sig)
    den = ndimage.gaussian_filter(occ.astype(float), sig)
    smooth = num / np.maximum(den, 1e-6)
    mod = 0.55 * depth + 0.45 * smooth                     # 局所モジュラス相当
    k = 0.010 * (1 + (cond["mold_temp"] - 200) / 260) * (1 + (cond["pour_temp"] - 700) / 220)
    t = k * mod ** 2
    t = np.where(riser & (z > 14), t * 1.55, t)          # 押湯スリーブの保温
    if cond["chill"]:
        t *= 1 - 0.35 * np.exp(-z / 12.0)                 # 底面の冷やし金
    t += 0.02
    t *= 1 + rng.normal(0, 0.015, t.shape)
    t = np.clip(t, 0.01, None)

    solidus = 560.0
    cr = (cond["pour_temp"] - solidus) / t                 # 平均冷却速度 ℃/s

    m = occ
    df = pd.DataFrame({"x": x[m].round(4), "y": y[m].round(4), "z": z[m].round(4),
                       "solidification_time": t[m].round(5), "cooling_rate": cr[m].round(4)})
    info = {"pitch": pitch, "parts": parts}
    return _surface_tris(occ, pitch), df, cond, info


def make_dataset(out: Path, n_samples: int = 12, points: int = 100_000, seed: int = 0) -> list[dict]:
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    pitch = pitch_for(points)
    made = []
    for i in range(n_samples):
        tris, df, cond, info = make_sample(rng, pitch)
        d = out / f"sample_{i + 1:03d}"
        d.mkdir(exist_ok=True)
        write_stl(d / "geometry.stl", tris)
        df.to_csv(d / "results.csv", index=False)
        pd.DataFrame({"name": list(cond), "value": list(cond.values())}).to_csv(d / "conditions.csv", index=False)
        (d / "shape.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), "utf-8")
        made.append({"name": d.name, "points": len(df), "pitch": info["pitch"], **cond})
    return made


def main() -> None:
    ap = argparse.ArgumentParser(description="デモデータを作る")
    ap.add_argument("out", nargs="?", default="../data/demo")
    ap.add_argument("--samples", type=int, default=12)
    ap.add_argument("--points", type=int, default=100_000, help="1 サンプルあたりのボクセル数の目安")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    for m in make_dataset(Path(a.out), a.samples, a.points, a.seed):
        print(m)


if __name__ == "__main__":
    main()
