"""学習プラグインの共通処理。

- 学習行・検証行の取り出し
- 誤差を「元の単位」で計算（標準化・正規化した目的変数を逆変換してから比べる）
- 学習曲線・学習中の予測（3D）を途中経過として画面に送る
"""

from __future__ import annotations

import time

import numpy as np

from .frame import Frame
from .plugin import Ctx
from .report import rnd


class Trainer:
    def __init__(self, frame: Frame, ctx: Ctx, name: str, max_val: int = 20000):
        self.f, self.ctx, self.name = frame, ctx, name
        self.feat = frame.names
        tr = frame.rows_of(0)
        if not len(tr):
            raise ValueError("学習データがありません")
        va = frame.rows_of(1)
        rng = np.random.default_rng(0)
        self.tr = tr
        self.Xtr, self.ytr = frame.X(self.feat, tr), frame.target[tr]
        self.tr_sub = rng.choice(len(tr), min(5000, len(tr)), replace=False)
        self.va = va[rng.choice(len(va), min(max_val, len(va)), replace=False)] if len(va) else va
        self.Xva = frame.X(self.feat, self.va) if len(self.va) else None
        self.ytrue_tr = frame.inverse_target(self.ytr[self.tr_sub])
        self.ytrue_va = frame.inverse_target(frame.target[self.va]) if len(self.va) else None
        # 3D の途中経過に使うサンプル（検証の最初、なければ学習の最初）
        base = va if len(va) else tr
        sid = frame.sid[base[0]]
        self.live_rows = np.flatnonzero(frame.sid == sid)
        self.hist = {"x": [], "学習": [], "検証": []}
        self.t0 = time.perf_counter()
        self._last_field = 0.0
        if frame.split is None:
            ctx.report.note("分割していないので、学習データで精度を見ています（「分割」を追加すると検証データで確認できます）")

    def rmse(self, model, which: str) -> float | None:
        if which == "train":
            pred = self.f.inverse_target(model.predict(self.Xtr[self.tr_sub]))
            return float(np.sqrt(np.mean((pred - self.ytrue_tr) ** 2)))
        if self.Xva is None:
            return None
        pred = self.f.inverse_target(model.predict(self.Xva))
        return float(np.sqrt(np.mean((pred - self.ytrue_va) ** 2)))

    def step(self, model, x, xlabel: str, field_every: float = 1.5) -> None:
        """1 区切り学習したら呼ぶ: 学習曲線を更新し、ときどき 3D の予測も送る。"""
        self.hist["x"].append(x)
        self.hist["学習"].append(self.rmse(model, "train"))
        self.hist["検証"].append(self.rmse(model, "val"))
        series = {"学習": self.hist["学習"]}
        if self.Xva is not None:
            series["検証"] = self.hist["検証"]
        self.ctx.live_line("curve", "学習曲線（RMSE・元の単位）", self.hist["x"], series, xlabel, "RMSE")
        now = time.perf_counter()
        if now - self._last_field > field_every:
            self._last_field = now
            self.send_field(model)

    def send_field(self, model) -> None:
        pred = self.f.inverse_target(model.predict(self.f.X(self.feat, self.live_rows)))
        self.ctx.live_field(f"学習中の予測（{self.name}）", self.f, pred.astype(np.float32), self.live_rows)

    def finish(self, model, label: str, xlabel: str = "", extra: dict | None = None) -> Frame:
        el = time.perf_counter() - self.t0
        self.send_field(model)
        out = self.f.copy()
        out.models[self.name] = {"model": model, "label": label, "features": list(self.feat),
                                 "history": self.hist, "elapsed": el}
        r = self.ctx.report
        tr, va = self.rmse(model, "train"), self.rmse(model, "val")
        r.summary("モデル名", self.name)
        r.summary("学習時間", f"{el:.1f} 秒")
        r.summary("学習データの RMSE", rnd(tr))
        r.summary("検証データの RMSE", rnd(va) if va is not None else "—")
        r.summary("学習に使った点", f"{len(self.tr):,}")
        r.summary("特徴量の数", len(self.feat))
        if self.hist["x"]:
            series = {"学習": self.hist["学習"]}
            if self.Xva is not None:
                series["検証"] = self.hist["検証"]
            r.line("学習曲線（RMSE・元の単位）", self.hist["x"], series, xlabel, "RMSE", key="curve")
        if va is not None and tr is not None and va > tr * 1.5:
            r.note("検証の誤差が学習の誤差より大きく離れています（過学習のサイン）。正則化を強める・木を浅くする・特徴量を見直す などを試す")
        for k, v in (extra or {}).items():
            r.summary(k, v)
        return out


def predict_raw(frame: Frame, entry: dict, rows: np.ndarray | None = None, chunk: int = 200_000) -> np.ndarray:
    """モデルで予測して元の単位に戻す。"""
    idx = np.arange(frame.n) if rows is None else rows
    out = np.empty(len(idx), dtype=np.float32)
    for s in range(0, len(idx), chunk):
        X = frame.X(entry["features"], idx[s:s + chunk])
        out[s:s + chunk] = frame.inverse_target(entry["model"].predict(X))
    return out
