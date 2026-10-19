"""データの入出力（ml-process-lab）。

- STL（バイナリ / ASCII）の読み書き
- CAE 結果 CSV（x, y, z, 値… / 100万行規模）の高速読み込み（.npy キャッシュ付き）
- データセットフォルダからのサンプル探索（CSV と STL の対応付けは dataset_spec.py）

データセットの置き方
--------------------
結果 CSV はフォルダの下のどの階層にあってもよい。STL は次の順で決まる（dataset_spec.py）。
  1. 画面で個別に選んだもの（dataset_overrides.yml）
  2. dataset.yml に書いたルール（例: cad/{id}.stl）
  3. CSV と同じフォルダの STL（名前.stl → 無ければ最初の *.stl）
鋳造条件（任意）は conditions.csv（"名前,値" の行、またはヘッダ＋1行）。
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from . import dataset_spec as DS

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = (BACKEND_DIR.parent / "data").resolve()
CACHE_DIR = DATA_DIR / ".cache"
MODELS_DIR = DATA_DIR / "models"
RESULTS_DIR = DATA_DIR / "results"
RECIPES_DIR = DATA_DIR / "recipes"


# ---------------------------------------------------------------------------
# STL
# ---------------------------------------------------------------------------

_STL_DTYPE = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])


def read_stl(path: Path) -> np.ndarray:
    """三角形の頂点 (T, 3, 3) float32 を返す。"""
    raw = Path(path).read_bytes()
    if len(raw) >= 84:
        n = int.from_bytes(raw[80:84], "little")
        if 84 + 50 * n == len(raw):
            return np.frombuffer(raw, _STL_DTYPE, count=n, offset=84)["v"].astype(np.float32)
    text = raw.decode("utf-8", errors="ignore")
    nums = re.findall(r"vertex\s+(\S+)\s+(\S+)\s+(\S+)", text)
    if not nums or len(nums) % 3:
        raise ValueError(f"STL を読めません: {Path(path).name}")
    return np.array(nums, dtype=np.float32).reshape(-1, 3, 3)


def write_stl(path: Path, tris: np.ndarray) -> None:
    tris = np.asarray(tris, dtype=np.float32)
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    rec = np.zeros(len(tris), dtype=_STL_DTYPE)
    rec["n"], rec["v"] = n, tris
    with open(path, "wb") as f:
        f.write(b"surrogate-manager".ljust(80, b" "))
        f.write(np.uint32(len(tris)).tobytes())
        f.write(rec.tobytes())


def stl_stats(tris: np.ndarray) -> dict:
    """体積・表面積・外寸。体積は閉じたメッシュ前提（符号付き四面体の和）。"""
    a, b, c = tris[:, 0].astype(np.float64), tris[:, 1].astype(np.float64), tris[:, 2].astype(np.float64)
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()
    vol = abs(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6.0)
    flat = tris.reshape(-1, 3)
    return {"volume": float(vol), "area": float(area),
            "bbox_min": flat.min(axis=0).tolist(), "bbox_max": flat.max(axis=0).tolist()}


# ---------------------------------------------------------------------------
# CSV
# ---------------------------------------------------------------------------

def _encoding(path: Path) -> str:
    head = path.open("rb").read(1 << 16)
    for enc in ("utf-8-sig", "cp932"):
        try:
            head.decode(enc)
            return enc
        except UnicodeDecodeError:
            # 末尾でマルチバイト文字が途中切れの場合もあるので 1 バイトずつ削って再判定
            for cut in range(1, 4):
                try:
                    head[:-cut].decode(enc)
                    return enc
                except UnicodeDecodeError:
                    pass
    raise ValueError(f"{path.name}: 文字コードを判別できません（UTF-8 か Shift_JIS で保存してください）")


def _is_number(s: str) -> bool:
    try:
        float(s)
        return True
    except ValueError:
        return False


def _cache_key(path: Path) -> str:
    st = path.stat()
    raw = f"{path.resolve()}|{st.st_mtime_ns}|{st.st_size}".encode()
    return hashlib.sha1(raw).hexdigest()[:16]


def read_table(path: Path, use_cache: bool = True) -> tuple[list[str], np.ndarray]:
    """数値 CSV を (列名, float32 配列 (N, C)) で返す。区切り・ヘッダ有無は自動判定。

    100 万行を毎回パースすると数秒かかるので、初回に .npy をキャッシュする。
    """
    path = Path(path)
    cdir = CACHE_DIR / "csv"
    key = _cache_key(path)
    npy, meta = cdir / f"{key}.npy", cdir / f"{key}.json"
    if use_cache and npy.exists() and meta.exists():
        return json.loads(meta.read_text("utf-8")), np.load(npy)

    enc = _encoding(path)
    with path.open("r", encoding=enc, errors="replace") as f:
        first = ""
        for ln in f:
            if ln.strip() and not ln.lstrip().startswith("#"):
                first = ln
                break
    if not first:
        raise ValueError(f"{path.name}: CSV が空です")
    sep = "," if "," in first else ("\t" if "\t" in first else r"\s+")
    cells = [c.strip() for c in (re.split(sep, first.strip()) if sep == r"\s+" else first.split(sep))]
    has_header = not all(_is_number(c) for c in cells if c)
    df = pd.read_csv(path, sep=sep, header=0 if has_header else None, encoding=enc,
                     comment="#", engine="c", skip_blank_lines=True)
    if has_header:
        cols = [str(c).strip() for c in df.columns]
    else:
        cols = ["x", "y", "z"] + [f"value{i}" for i in range(1, df.shape[1] - 2)]
    data = df.apply(pd.to_numeric, errors="coerce").to_numpy(dtype=np.float32)
    if data.shape[1] < 3:
        raise ValueError(f"{path.name}: 列が足りません（x, y, z の3列以上が必要。学習には値の列も必要）")

    if use_cache:
        cdir.mkdir(parents=True, exist_ok=True)
        np.save(npy, data)
        meta.write_text(json.dumps(cols, ensure_ascii=False), "utf-8")
    return cols, data


def xyz_columns(cols: list[str]) -> list[int]:
    """x, y, z 列の位置。名前で見つからなければ先頭3列。"""
    norm = [re.sub(r"[\s\[\(].*$", "", c.strip().lower()) for c in cols]
    idx = []
    for ax in ("x", "y", "z"):
        hit = [i for i, n in enumerate(norm) if n in (ax, f"{ax}_mm", f"coord_{ax}", f"{ax}coord")]
        idx.append(hit[0] if hit else -1)
    return idx if -1 not in idx and len(set(idx)) == 3 else [0, 1, 2]


def read_conditions(path: Path | None) -> dict[str, float]:
    """鋳造条件。"名前,値" の縦持ち、またはヘッダ＋1行の横持ち、または JSON。"""
    if path is None or not Path(path).exists():
        return {}
    path = Path(path)
    if path.suffix.lower() == ".json":
        return {k: float(v) for k, v in json.loads(path.read_text("utf-8")).items() if _is_number(str(v))}
    text = path.read_bytes().decode(_encoding(path), errors="replace")
    rows = [[c.strip() for c in re.split(r"[,\t]", ln)] for ln in text.splitlines()
            if ln.strip() and not ln.lstrip().startswith("#")]
    out: dict[str, float] = {}
    if len(rows) >= 2 and all(len(r) >= 2 for r in rows) and not _is_number(rows[0][0]) \
            and all(_is_number(r[1]) for r in rows[1:]) and (len(rows[0]) == 2):
        start = 0 if _is_number(rows[0][1]) else 1  # "name,value" ヘッダ行は飛ばす
        for r in rows[start:]:
            out[r[0]] = float(r[1])
    elif len(rows) >= 2:
        for k, v in zip(rows[0], rows[1]):
            if k and _is_number(v):
                out[k] = float(v)
    return out


# ---------------------------------------------------------------------------
# サンプル探索
# ---------------------------------------------------------------------------

@dataclass
class SampleFiles:
    name: str
    csv: Path
    stl: Path | None = None
    conditions: Path | None = None

    def to_dict(self) -> dict:
        return {"name": self.name, "csv": str(self.csv), "stl": str(self.stl) if self.stl else None,
                "conditions": str(self.conditions) if self.conditions else None}


def resolve_root(root: str) -> Path:
    """絶対パス、または data/ からの相対パス。"""
    p = Path(root).expanduser()
    if not p.is_absolute():
        p = DATA_DIR / p
    p = p.resolve()
    if not p.is_dir():
        raise ValueError(f"フォルダが見つかりません: {root}")
    return p


def _is_cond(p: Path) -> bool:
    return p.stem.lower().startswith(("condition", "cond", "条件"))


def _pick_result_csv(csvs: list[Path]) -> Path | None:
    """1 つのフォルダの CSV から結果 CSV を選ぶ（名前に result/結果/field/cae → 無ければ一番大きいもの）。"""
    cands = [p for p in csvs if not _is_cond(p)]
    if not cands:
        return None
    named = [p for p in cands if re.search(r"result|結果|field|cae", p.stem, re.I)]
    return (named or sorted(cands, key=lambda p: -p.stat().st_size))[0]


def discover(root: Path) -> list[SampleFiles]:
    """データセットのフォルダから、サンプル（結果 CSV・STL・鋳造条件の組）を探す。"""
    res = DS.resolve(root)
    return [SampleFiles(s.name, s.csv, s.stl, s.conditions) for s in res.samples]


def sample_from_path(path: Path) -> SampleFiles:
    """1 サンプル分: サンプルのフォルダ、または結果 CSV のパス。"""
    path = Path(path).expanduser()
    if not path.is_absolute():
        path = DATA_DIR / path
    if path.is_dir():
        csv = _pick_result_csv(sorted(path.glob("*.csv")))
        if csv is None:
            raise ValueError(f"{path} に CSV がありません")
        stls = sorted(path.glob("*.stl")) + sorted(path.glob("*.STL"))
        conds = [q for q in path.glob("*.csv") if _is_cond(q)]
        return SampleFiles(path.name, csv, stls[0] if stls else None, conds[0] if conds else None)
    if path.suffix.lower() == ".csv" and path.exists():
        stl = next((q for q in (path.with_suffix(".stl"), path.with_suffix(".STL")) if q.exists()), None)
        return SampleFiles(path.stem, path, stl, None)
    raise ValueError(f"サンプルのフォルダか CSV を指定してください: {path}")


def find_datasets(max_depth: int = 3) -> list[dict]:
    """data/ 配下でサンプルが見つかるフォルダの一覧（画面の候補用）。"""
    found = []
    if not DATA_DIR.exists():
        return found

    def walk(d: Path, depth: int):
        if depth > max_depth or d.name.startswith("."):
            return
        try:
            samples = discover(d)
        except (OSError, ValueError):   # 書きかけの dataset.yml などは候補に出さないだけ
            samples = []
        if len(samples) >= 2 or (samples and any(s.stl for s in samples)):
            found.append({"path": d.relative_to(DATA_DIR).as_posix() or ".", "samples": len(samples)})
            return
        for sub in sorted(p for p in d.iterdir() if p.is_dir()):
            walk(sub, depth + 1)

    for sub in sorted(p for p in DATA_DIR.iterdir() if p.is_dir()):
        walk(sub, 1)
    return found


# ---------------------------------------------------------------------------
# ボクセル格子
# ---------------------------------------------------------------------------

def detect_pitch(xyz: np.ndarray) -> np.ndarray:
    out = []
    for i in range(3):
        u = np.unique(np.round(xyz[:, i].astype(np.float64), 5))
        d = np.diff(u)
        d = d[d > 1e-6]
        # ノイズで微小な差が出ることがあるので、小さい方から 5% 点を採用
        out.append(float(np.percentile(d, 5)) if len(d) else np.nan)
    known = [v for v in out if np.isfinite(v)]
    fb = min(known) if known else 1.0
    return np.array([v if np.isfinite(v) else fb for v in out])


@dataclass
class Grid:
    origin: np.ndarray
    pitch: np.ndarray
    shape: tuple[int, int, int]
    ijk: np.ndarray        # 各点のグリッド番号（外周 1 マスの余白込み）

    def occupancy(self) -> np.ndarray:
        occ = np.zeros(self.shape, dtype=bool)
        occ[tuple(self.ijk.T)] = True
        return occ


def make_grid(xyz: np.ndarray, pitch: np.ndarray, pad: int = 1) -> Grid:
    origin = xyz.min(axis=0) - pad * pitch
    ijk = np.rint((xyz - origin) / pitch).astype(np.int32)   # 100万点で 12MB（int64 だと倍）
    shape = tuple(int(s) for s in ijk.max(axis=0) + 1 + pad)
    n = int(np.prod(shape))
    if n > 600_000_000:
        raise ValueError(f"格子が大きすぎます（{shape}）。ピッチ指定を確認してください")
    return Grid(origin, pitch, shape, ijk)


def peek_columns(sf: SampleFiles) -> list[str]:
    """ヘッダだけ読む（画面の目的変数候補用）。"""
    enc = _encoding(sf.csv)
    with sf.csv.open("r", encoding=enc, errors="replace") as f:
        for ln in f:
            if ln.strip() and not ln.lstrip().startswith("#"):
                sep = "," if "," in ln else ("\t" if "\t" in ln else None)
                cells = [c.strip() for c in (ln.split(sep) if sep else ln.split())]
                if all(_is_number(c) for c in cells if c):
                    return ["x", "y", "z"] + [f"value{i}" for i in range(1, len(cells) - 2)]
                return cells
    return []
