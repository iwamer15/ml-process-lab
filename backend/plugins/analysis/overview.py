import numpy as np
from scipy import stats

from mlab import P, Plugin, rnd


class Overview(Plugin):
    name = "列の分布の一覧"
    category = "analysis"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "各列の統計表（最小・最大・平均・標準偏差・歪度・尖度）",
        "各列の範囲の箱ひげ図",
        "歪度の棒グラフ",
        "標準化・正規化が必要かの案内",
        "列ごとの分布",
    ]
    modifies = False
    summary = "全部の特徴量の範囲・ばらつき・歪み（偏り）を並べて見る。標準化・正規化が必要かの判断材料。"
    how = "各列の最小・最大・平均・標準偏差・歪度・尖度を計算し、箱ひげ図で範囲を並べる。"
    formula = r"\text{歪度}=\frac{1}{n}\sum\left(\frac{x_i-\bar x}{s}\right)^3"
    when = "特徴量を作ったあと、標準化・正規化の前。列ごとに桁が違う → 標準化、歪度が大きい（|歪度|>1 目安）→ 対数変換など。"
    caution = "観察だけで、データは変えない。"
    params = [P("n", "使う点数", "int", 30000, min=1000)]

    def run(self, frame, p, ctx):
        r = ctx.report
        sub = np.random.default_rng(0).choice(frame.n, min(int(p["n"]), frame.n), replace=False)
        cols = {**{c: frame.cols[c][sub] for c in frame.names}}
        if frame.target is not None:
            cols[f"{frame.target_name}（目的変数）"] = frame.target[sub]
        rows, skews = [], {}
        for c, v in cols.items():
            v = v.astype(np.float64)
            sk = float(stats.skew(v)) if v.std() > 0 else 0.0
            skews[c] = sk
            rows.append([c, rnd(v.min()), rnd(v.max()), rnd(v.mean()), rnd(v.std()), rnd(sk, 3),
                         rnd(float(stats.kurtosis(v)) if v.std() > 0 else 0, 3)])
        r.table("各列の統計", ["列", "最小", "最大", "平均", "標準偏差", "歪度", "尖度"], rows)
        r.box("各列の範囲（そのままの単位）", cols)
        r.bar("歪度（0 から離れるほど左右非対称）", skews, signed=True)
        stds = [row[4] or 0 for row in rows]
        if stds and min(s for s in stds if s > 0) * 100 < max(stds):
            r.note("列ごとの標準偏差が 100 倍以上違います → 距離や勾配を使う手法（k近傍・MLP・Ridge）では「標準化」がほぼ必須です")
        big = [c for c, s in skews.items() if abs(s) > 1]
        if big:
            r.info(f"歪度が大きい列: {', '.join(big)} → 「対数変換」や「べき変換」で左右対称に近づけると効くことがあります")
        r.summary("列数", len(frame.names))
        r.summary("点数（集計に使用）", f"{len(sub):,}")
        for c, v in cols.items():
            with r.group(c):
                r.hist(f"{c} の分布", {c: v}, c)
        return frame
