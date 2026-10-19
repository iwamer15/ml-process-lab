"""学習時と同じ処理を 1 サンプルにかけ直す（全点評価・保存モデルでの予測で使う）。

学習のときは点を間引いていても、ここでは間引かずに全点を読み、
  読込 → 記録しておいた前処理・特徴量 → 学習データで fit 済みの標準化・正規化・PCA
の順に適用する。外れ値処理など目的変数を使う処理は飛ばす（正解の値を変えないため）。
"""

from __future__ import annotations

import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from . import plugin as PL
from .data import MODELS_DIR, RESULTS_DIR
from .frame import Frame
from .modeling import predict_raw
from .report import Report


def replay(source: dict, steps: list, transforms: list, sample, require_target: bool) -> tuple[Frame, np.ndarray | None]:
    """戻り値: (変換済みの Frame, 変換前の目的変数＝実測)。"""
    loader = PL.get(source["key"])
    f = loader.load_one(sample, source["params"], require_target)
    ctx = PL.Ctx(Report())
    for key, params in steps:
        plug = PL.get(key)
        if plug.needs_target:
            continue
        if f.target is None and getattr(plug, "needs_target", False):
            continue
        f = plug.run(f, params, ctx) or f
    y_true = None if f.target is None else f.target.astype(np.float64).copy()
    for t in transforms:
        f = t.apply(f)
    f.transforms = list(transforms)
    return f, y_true


# ---------------------------------------------------------------------------
# モデルの保存・読み込み・予測
# ---------------------------------------------------------------------------

def safe_name(name: str) -> str:
    import re
    return re.sub(r'[\\/:*?"<>|\s]+', "_", name).strip("_") or "model"


def save_model(frame: Frame, model: str, name: str, metrics: dict | None = None) -> Path:
    if model not in frame.models:
        raise ValueError(f"モデル '{model}' がありません（{', '.join(frame.models) or 'なし'}）")
    src = frame.meta.get("source")
    if not src:
        raise ValueError("読込の情報がありません")
    e = frame.models[model]
    bundle = {
        "version": 1,
        "created": time.strftime("%Y-%m-%d %H:%M:%S"),
        "model_name": model,
        "label": e["label"],
        "target": frame.target_name,
        "features": e["features"],
        "source": {"key": src["key"], "params": src["params"]},
        "steps": frame.meta.get("replay", []),
        "transforms": frame.transforms,
        "model": e["model"],
        "metrics": metrics or {},
        "train_samples": [frame.samples[i].name for i in np.unique(frame.sid[frame.rows_of(0)])],
    }
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    path = MODELS_DIR / f"{safe_name(name)}.joblib"
    joblib.dump(bundle, path, compress=3)
    return path


def load_model(file: str) -> dict:
    p = MODELS_DIR / Path(file).name
    if not p.exists():
        raise ValueError(f"モデルが見つかりません: {file}")
    PL.scan()   # 変換を復元するのにプラグインが必要
    return joblib.load(p)


def list_models() -> list[dict]:
    out = []
    if not MODELS_DIR.exists():
        return out
    for p in sorted(MODELS_DIR.glob("*.joblib"), key=lambda p: -p.stat().st_mtime):
        try:
            b = load_model(p.name)
            m = b.get("metrics") or {}
            out.append({"file": p.name, "model": b["model_name"], "label": b["label"], "target": b["target"],
                        "created": b["created"], "features": len(b["features"]), "steps": len(b["steps"]),
                        "transforms": [t.name for t in b["transforms"]],
                        "rmse": None if m.get("RMSE") is None else float(m["RMSE"]),
                        "r2": None if m.get("R²") is None else float(m["R²"]), "metrics_on": m.get("on"),
                        "size_mb": round(p.stat().st_size / 1e6, 2)})
        except Exception as ex:  # noqa: BLE001
            out.append({"file": p.name, "error": str(ex)})
    return out


def dataset_sample(root: str, name: str):
    """データのフォルダのサンプルを、データセットの組み立て（STL の個別指定・ルール）どおりに取り出す。"""
    from . import dataset_spec as DS
    from .data import SampleFiles, resolve_root
    for s in DS.resolve(resolve_root(root)).samples:
        if s.name == name:
            return SampleFiles(s.name, s.csv, s.stl, s.conditions)
    raise ValueError(f"サンプル '{name}' が見つかりません（{root}）")


def predict(file: str, sample_path: str = "", out_dir: str = "", root: str = "", name: str = "") -> dict:
    """保存したモデルで 1 サンプルを予測して CSV に出す。

    サンプルの指定は 2 通り:
      root + name … データのフォルダのサンプル（STL はデータセットの組み立てどおり）
      sample_path … サンプルのフォルダ、または結果 CSV のパス（STL は同じフォルダから探す）
    """
    b = load_model(file)
    t0 = time.perf_counter()
    sample = dataset_sample(root, name) if root and name else sample_path
    if not sample:
        raise ValueError("予測するサンプルを指定してください")
    f, y = replay(b["source"], b["steps"], b["transforms"], sample, require_target=False)
    pred = predict_raw(f, {"model": b["model"], "features": b["features"]})
    tn = b["target"]
    cols = {"x": f.xyz[:, 0], "y": f.xyz[:, 1], "z": f.xyz[:, 2], f"{tn}_pred": pred}
    res = {"sample": f.samples[0].name, "points": int(f.n), "model": b["model_name"]}
    if y is not None and np.isfinite(y).any():
        e = pred.astype(np.float64) - y
        ss = float(((y - y.mean()) ** 2).sum())
        cols[f"{tn}_cae"] = y.astype(np.float32)
        cols["error"] = e.astype(np.float32)
        res.update(rmse=float(np.sqrt((e ** 2).mean())), mae=float(np.abs(e).mean()),
                   r2=1 - float((e ** 2).sum()) / ss if ss > 0 else None)
    out = Path(out_dir).expanduser() if out_dir else RESULTS_DIR
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{safe_name(f.samples[0].name + '_' + b['model_name'])}_pred.csv"
    pd.DataFrame(cols).to_csv(path, index=False, float_format="%.6g")
    res.update(output=str(path), elapsed=round(time.perf_counter() - t0, 2),
               value_min=float(pred.min()), value_max=float(pred.max()))
    return res
