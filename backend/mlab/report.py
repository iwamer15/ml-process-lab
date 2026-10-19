"""プラグインの結果を画面に出すための「レポート」。

プラグインは ctx.report の関数を呼ぶだけでよい。画面は種類ごとに汎用の描画をする。
  r.summary("ラベル", 値)              … 上段の数値タイル
  r.note("文章")                       … 注意・気づき（黄色）
  r.info("文章")                       … 補足（青）
  r.table(タイトル, 列名, 行)           … 表（並べ替え可）
  r.hist(タイトル, {系列名: 配列})       … ヒストグラム（複数系列は重ね描き）
  r.hist_pair(タイトル, 前, 後)          … 処理前・処理後を横に並べたヒストグラム
  r.box(タイトル, {列名: 配列})          … 箱ひげ図（列のばらつき・範囲の比較）
  r.line(タイトル, x, {系列名: y})       … 折れ線（学習曲線・変換カーブ）
  r.bar(タイトル, {ラベル: 値})          … 横棒（重要度・相関）
  r.heatmap(タイトル, 行列, x名, y名)    … ヒートマップ（相関行列・予測 vs 実測）
  r.points(タイトル, {列名: 配列}, 色列)   … 散布図（画面で X/Y の列を選べる）
  with r.group("列名"): ...            … 列ごとの図をまとめる（画面で列を切り替えて表示）
"""

from __future__ import annotations

from contextlib import contextmanager

import numpy as np


def rnd(x, d: int = 4):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return x
    if not np.isfinite(x):
        return None
    return float(f"{x:.{d}g}")


def _clean(v) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64).ravel()
    return v[np.isfinite(v)]


def _hist(v: np.ndarray, edges: np.ndarray) -> list[int]:
    return np.histogram(v, edges)[0].tolist()


class Report:
    def __init__(self):
        self.d = {"summary": [], "notes": [], "infos": [], "items": []}
        self._group: str | None = None

    def _add(self, item: dict) -> None:
        if self._group is not None:
            item["group"] = self._group
        self.d["items"].append(item)

    @contextmanager
    def group(self, name: str):
        """この中で作った図は「列の切り替え」でまとめて表示する（列が多いときに画面を埋めないため）。"""
        prev, self._group = self._group, name
        try:
            yield
        finally:
            self._group = prev

    def to_dict(self) -> dict:
        return self.d

    # ── テキスト系 ─────────────────────────
    def summary(self, label: str, value) -> None:
        self.d["summary"].append([label, rnd(value) if isinstance(value, (float, np.floating)) else value])

    def note(self, text: str) -> None:
        if text not in self.d["notes"]:
            self.d["notes"].append(text)

    def info(self, text: str) -> None:
        if text not in self.d["infos"]:
            self.d["infos"].append(text)

    def table(self, title: str, columns: list[str], rows: list[list], highlight: str | None = None) -> None:
        rows = [[rnd(c) if isinstance(c, (float, np.floating)) else c for c in r] for r in rows]
        self._add({"type": "table", "title": title, "columns": columns, "rows": rows,
                                "highlight": highlight})

    # ── グラフ系 ──────────────────────────
    def hist(self, title: str, series: dict[str, np.ndarray], xlabel: str = "", bins: int = 40,
             density: bool | None = None) -> None:
        arrs = {k: _clean(v) for k, v in series.items()}
        allv = np.concatenate([v for v in arrs.values() if len(v)] or [np.zeros(1)])
        lo, hi = float(allv.min()), float(allv.max())
        if hi <= lo:
            hi = lo + 1.0
        edges = np.linspace(lo, hi, bins + 1)
        self._add({
            "type": "hist", "title": title, "xlabel": xlabel,
            "density": len(arrs) > 1 if density is None else density,
            "edges": [rnd(e, 5) for e in edges],
            "series": [{"name": k, "counts": _hist(v, edges)} for k, v in arrs.items()],
        })

    def hist_pair(self, title: str, before: np.ndarray, after: np.ndarray, bins: int = 40) -> None:
        """処理前・後をそれぞれ自分の軸で描く（値の範囲が変わる変換を見比べる用）。"""
        out = {"type": "hist_pair", "title": title, "panels": []}
        for name, v in (("処理前", before), ("処理後", after)):
            v = _clean(v)
            lo, hi = (float(v.min()), float(v.max())) if len(v) else (0.0, 1.0)
            if hi <= lo:
                hi = lo + 1.0
            e = np.linspace(lo, hi, bins + 1)
            out["panels"].append({"name": name, "edges": [rnd(x, 5) for x in e], "counts": _hist(v, e),
                                  "mean": rnd(v.mean()) if len(v) else None,
                                  "std": rnd(v.std()) if len(v) else None})
        self._add(out)

    def box(self, title: str, cols: dict[str, np.ndarray], ylabel: str = "") -> None:
        rows = []
        for k, v in cols.items():
            v = _clean(v)
            if not len(v):
                continue
            q = np.percentile(v, [0, 1, 25, 50, 75, 99, 100])
            rows.append({"name": k, "min": rnd(q[0]), "p1": rnd(q[1]), "q1": rnd(q[2]), "med": rnd(q[3]),
                         "q3": rnd(q[4]), "p99": rnd(q[5]), "max": rnd(q[6]), "mean": rnd(v.mean())})
        self._add({"type": "box", "title": title, "ylabel": ylabel, "boxes": rows})

    def line(self, title: str, x, series: dict[str, list], xlabel: str = "", ylabel: str = "",
             key: str | None = None) -> None:
        self._add({"type": "line", "title": title, "xlabel": xlabel, "ylabel": ylabel,
                                "key": key or title,
                                "x": [rnd(v, 6) for v in x],
                                "series": [{"name": k, "y": [rnd(v, 5) for v in ys]} for k, ys in series.items()]})

    def bar(self, title: str, items: dict[str, float], unit: str = "", signed: bool = False, sort: bool = True) -> None:
        it = [{"label": k, "value": rnd(v, 4)} for k, v in items.items()]
        if sort:
            it.sort(key=lambda d: -abs(d["value"] or 0))
        self._add({"type": "bar", "title": title, "unit": unit, "signed": signed, "items": it})

    def heatmap(self, title: str, matrix, xlabels: list[str] | None = None, ylabels: list[str] | None = None,
                xedges=None, yedges=None, xlabel: str = "", ylabel: str = "", diverging: bool = False,
                diag: bool = False, log: bool = False) -> None:
        m = np.asarray(matrix, dtype=np.float64)
        self._add({
            "type": "heatmap", "title": title, "xlabel": xlabel, "ylabel": ylabel,
            "matrix": [[rnd(v, 3) for v in row] for row in m],
            "xlabels": xlabels, "ylabels": ylabels,
            "xedges": None if xedges is None else [rnd(v, 5) for v in xedges],
            "yedges": None if yedges is None else [rnd(v, 5) for v in yedges],
            "diverging": diverging, "diag": diag, "log": log,
        })

    def density2d(self, title: str, x, y, xlabel: str, ylabel: str, bins: int = 60, diag: bool = True) -> None:
        """点が多い散布図の代わりに 2 次元ヒストグラム（予測 vs 実測など）。"""
        x, y = np.asarray(x, np.float64), np.asarray(y, np.float64)
        ok = np.isfinite(x) & np.isfinite(y)
        x, y = x[ok], y[ok]
        lo, hi = (min(x.min(), y.min()), max(x.max(), y.max())) if diag else (x.min(), x.max())
        if hi <= lo:
            hi = lo + 1
        xe = np.linspace(lo, hi, bins + 1)
        ye = xe if diag else np.linspace(y.min(), y.max() + 1e-12, bins + 1)
        h, _, _ = np.histogram2d(x, y, [xe, ye])
        self.heatmap(title, h.T, xedges=xe, yedges=ye, xlabel=xlabel, ylabel=ylabel, diag=diag, log=True)

    def points(self, title: str, cols: dict[str, np.ndarray], color: str | None = None,
               n: int = 2500, seed: int = 0, groups: dict[str, dict[str, np.ndarray]] | None = None) -> None:
        """散布図用の抜き取り点。groups を渡すと「処理前 / 処理後」などを切り替えて見られる。"""
        def pick(d):
            m = len(next(iter(d.values())))
            idx = np.random.default_rng(seed).choice(m, min(n, m), replace=False) if m else np.zeros(0, int)
            return {k: [rnd(v, 4) for v in np.asarray(a)[idx]] for k, a in d.items()}
        g = groups or {"": cols}
        self._add({"type": "points", "title": title, "color": color,
                                "groups": {k: pick(v) for k, v in g.items()}})
