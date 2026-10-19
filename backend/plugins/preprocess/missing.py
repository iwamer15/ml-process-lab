"""欠損値（NaN・無限大）の処理。"""

import numpy as np

from mlab import P, Plugin


class Missing(Plugin):
    name = "欠損値の処理"
    category = "preprocess"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "列ごとの欠損数と割合",
        "除外（または埋めた）点の数",
        "処理後の点数",
    ]
    summary = "値が無い（NaN）・無限大の点を、除外するか、平均値・中央値で埋める。"
    how = "目的変数と各列で NaN / ±∞ を探し、方法に応じて行ごと除外するか、その列の代表値で置き換える。"
    when = "CAE の出力で空欄やエラー値がある場合。機械学習のほとんどの手法は NaN があると動かない。"
    caution = "埋める方法は手軽だが、本当の値とは違う値を作ることになる。欠損が多い列は、列ごと使わない判断も必要。"
    params = [P("method", "方法", "select", "drop",
                options=[["drop", "その点を除外"], ["mean", "平均値で埋める"], ["median", "中央値で埋める"]])]

    def run(self, frame, p, ctx):
        r = ctx.report
        bad = ~np.isfinite(frame.target) if frame.target is not None else np.zeros(frame.n, bool)
        rows = []
        for c, v in {**frame.cols, **frame.extra}.items():
            nb = int((~np.isfinite(v)).sum())
            rows.append([c, nb, f"{nb / max(frame.n, 1) * 100:.3f} %"])
        rows.insert(0, [f"{frame.target_name}（目的変数）", int(bad.sum()), f"{bad.mean() * 100:.3f} %"])
        r.table("列ごとの欠損数", ["列", "欠損", "割合"], rows)
        if p["method"] == "drop":
            for v in frame.cols.values():
                bad |= ~np.isfinite(v)
            f = frame.take(~bad) if bad.any() else frame
            r.summary("除外した点", f"{int(bad.sum()):,}")
        else:
            f = frame.copy()
            fn = np.nanmean if p["method"] == "mean" else np.nanmedian
            for c, v in frame.cols.items():
                m = ~np.isfinite(v)
                if m.any():
                    f.set_col(c, np.where(m, fn(np.where(m, np.nan, v)), v), self.name)
            if frame.target is not None and bad.any():
                y = frame.target.copy(); y[bad] = fn(np.where(bad, np.nan, y)); f.target = y
            r.summary("埋めた点（目的変数）", f"{int(bad.sum()):,}")
        r.summary("処理後の点数", f"{f.n:,}")
        if not any(row[1] for row in rows):
            r.info("欠損はありませんでした")
        return f
