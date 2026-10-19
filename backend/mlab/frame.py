"""パイプラインを流れるデータの入れ物。

Frame = 「行（ボクセル点）× 列（特徴量）」の表 ＋ 目的変数 ＋ 位置情報。
各プラグインは Frame を受け取り、新しい Frame を返す（元の Frame は書き換えない）。
→ 途中のどのステップの「入力」「出力」も残るので、処理前後の比較や 3D 表示ができる。
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

import numpy as np

from .data import Grid, make_grid

SPLIT_NAMES = {0: "学習", 1: "検証", 2: "テスト"}


@dataclass
class Sample:
    """1 サンプル（1 形状・1 条件）の元データ。形状系の特徴量は全ボクセルから計算する。"""

    name: str
    xyz: np.ndarray                 # (N, 3) 全ボクセルの座標 [mm]
    stl: np.ndarray | None          # (T, 3, 3) 三角形
    cond: dict[str, float]          # 鋳造条件
    pitch: np.ndarray               # (3,) ボクセルピッチ
    cache: dict = field(default_factory=dict)

    def grid(self) -> Grid:
        if "grid" not in self.cache:
            self.cache["grid"] = make_grid(self.xyz, self.pitch)
        return self.cache["grid"]

    def volume(self, key: str, fn, keep: bool = False) -> np.ndarray:
        """格子上の計算結果（距離変換など）。

        格子 1 つで十数 MB あるので、keep=True のときだけ覚えておく（全サンプル分を残すとメモリが足りなくなる）。
        """
        if key in self.cache:
            return self.cache[key]
        v = fn(self)
        if keep:
            self.cache[key] = v
        return v


@dataclass
class Frame:
    samples: list[Sample]
    sid: np.ndarray                         # (n,) 行 → サンプル番号
    rid: np.ndarray                         # (n,) 行 → サンプル内の点番号（Sample.xyz の添字）
    xyz: np.ndarray                         # (n, 3) float32
    cols: dict[str, np.ndarray]             # 特徴量（学習に使う列）
    target: np.ndarray | None = None        # 目的変数
    target_name: str = "target"
    extra: dict[str, np.ndarray] = field(default_factory=dict)   # CSV の他の列（特徴量にはまだ使わない）
    split: np.ndarray | None = None         # (n,) 0=学習 1=検証 2=テスト
    use: np.ndarray | None = None           # (n,) bool 学習・fit に使う点（「学習点の抽出」で決める。None=全部）
    transforms: list = field(default_factory=list)               # 適用済みの変換（予測時・逆変換用）
    history: dict[str, list[str]] = field(default_factory=dict)  # 列ごとに受けた処理の名前
    models: dict = field(default_factory=dict)
    meta: dict = field(default_factory=dict)

    # ── 基本 ────────────────────────────
    @property
    def n(self) -> int:
        return len(self.sid)

    @property
    def names(self) -> list[str]:
        return list(self.cols)

    def copy(self) -> "Frame":
        """浅いコピー。配列は共有するので、書き換えるときは新しい配列を代入すること。"""
        return replace(self, cols=dict(self.cols), extra=dict(self.extra), transforms=list(self.transforms),
                       history={k: list(v) for k, v in self.history.items()}, models=dict(self.models),
                       meta=dict(self.meta))

    def take(self, mask: np.ndarray) -> "Frame":
        """行を絞り込んだ Frame（前処理で点を除外するとき）。"""
        f = self.copy()
        f.sid, f.rid, f.xyz = self.sid[mask], self.rid[mask], self.xyz[mask]
        f.cols = {k: v[mask] for k, v in self.cols.items()}
        f.extra = {k: v[mask] for k, v in self.extra.items()}
        if self.target is not None:
            f.target = self.target[mask]
        if self.split is not None:
            f.split = self.split[mask]
        if self.use is not None:
            f.use = self.use[mask]
        if "pred" in self.meta:
            f.meta["pred"] = {k: v[mask] for k, v in self.meta["pred"].items()}
        return f

    def set_col(self, name: str, values: np.ndarray, step: str | None = None) -> None:
        self.cols[name] = np.asarray(values, dtype=np.float32)
        if step:
            self.history.setdefault(name, []).append(step)

    def X(self, names: list[str] | None = None, rows=None) -> np.ndarray:
        names = names or self.names
        if not names:
            raise ValueError("特徴量が 1 列もありません（「特徴量」のプラグインを追加してください）")
        sel = slice(None) if rows is None else rows
        return np.column_stack([self.cols[n][sel] for n in names]).astype(np.float32)

    # ── 分割 ────────────────────────────
    def rows_of(self, split: int, for_fit: bool = True) -> np.ndarray:
        """区分の行番号。for_fit=True なら「学習点の抽出」で選ばれた点だけ（評価では False で全点）。"""
        if self.split is None:
            m = np.ones(self.n, bool) if split == 0 else np.zeros(self.n, bool)
        else:
            m = self.split == split
        if for_fit and self.use is not None:
            m = m & self.use
        return np.flatnonzero(m)

    def fit_rows(self) -> tuple[np.ndarray, bool]:
        """変換の fit に使う行（分割済みなら学習行のみ）。2 番目は分割済みかどうか。"""
        return self.rows_of(0), self.split is not None

    # ── サンプル単位の処理 ───────────────────
    def per_sample(self):
        """(サンプル, その行の添字) を順に返す。"""
        order = np.argsort(self.sid, kind="stable")
        s_sorted = self.sid[order]
        bounds = np.flatnonzero(np.r_[True, s_sorted[1:] != s_sorted[:-1], True])
        for a, b in zip(bounds[:-1], bounds[1:]):
            idx = order[a:b]
            yield self.samples[int(self.sid[idx[0]])], idx

    def gather_volume(self, key: str, fn) -> np.ndarray:
        """サンプルごとに格子上で計算した量 fn(sample)->体積 を、各行の位置で取り出す（格子は残さない）。"""
        out = np.empty(self.n, dtype=np.float32)
        for s, idx in self.per_sample():
            vol = s.volume(key, fn)
            g = s.grid()
            ijk = g.ijk[self.rid[idx]]
            out[idx] = vol[tuple(ijk.T)]
        return out

    def sample_names(self) -> list[str]:
        return [s.name for s in self.samples]

    # ── 逆変換 ──────────────────────────
    def inverse_target(self, y: np.ndarray) -> np.ndarray:
        for t in reversed(self.transforms):
            if getattr(t, "on_target", False):
                y = t.inverse_target(y)
        return y


def label(frame: Frame, name: str) -> str:
    h = frame.history.get(name)
    return f"{name}（{' → '.join(h)}）" if h else name
