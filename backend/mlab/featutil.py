"""特徴量プラグインの共通の結果表示。"""

import numpy as np

from .frame import Frame
from .report import rnd


def feature_report(frame: Frame, ctx, names: list[str]) -> None:
    r = ctx.report
    sub = np.random.default_rng(0).choice(frame.n, min(20000, frame.n), replace=False)
    y = frame.target[sub] if frame.target is not None else None
    rows, corr = [], {}
    for n in names:
        v = frame.cols[n][sub].astype(np.float64)
        rows.append([n, rnd(v.min()), rnd(v.mean()), rnd(v.std()), rnd(v.max())])
        if y is not None and v.std() > 0:
            corr[n] = float(np.corrcoef(v, y)[0, 1])
    r.summary("作った列", ", ".join(names))
    r.summary("特徴量の合計", f"{len(frame.names)} 列")
    r.table("作った特徴量の統計", ["列", "最小", "平均", "標準偏差", "最大"], rows)
    if corr:
        r.bar(f"目的変数（{frame.target_name}）との相関係数", corr, signed=True)
    for n in names:
        with r.group(n):
            r.hist(f"{n} の分布", {n: frame.cols[n][sub]}, n)
            if y is not None:
                r.density2d(f"{n} と目的変数の関係", frame.cols[n][sub], y, n, frame.target_name, bins=40, diag=False)
    r.info("右上の「3D」タブで、作った特徴量を形状の上に色で表示できます")
