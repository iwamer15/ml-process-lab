import numpy as np

from mlab import P, Plugin


class Correlation(Plugin):
    name = "相関行列"
    category = "analysis"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "相関行列のヒートマップ",
        "目的変数との相関（棒グラフ）",
        "よく似た特徴量の組の注意",
    ]
    modifies = False
    summary = "特徴量どうし・特徴量と目的変数の相関係数を一覧にする。"
    how = "2 つの列の相関係数 r（−1〜1）を全部の組み合わせで計算してヒートマップにする。"
    formula = r"r_{xy}=\frac{\sum (x_i-\bar x)(y_i-\bar y)}{\sqrt{\sum (x_i-\bar x)^2}\sqrt{\sum (y_i-\bar y)^2}}"
    when = "似た特徴量（r が ±0.9 以上）が重なっていないか、目的変数に効きそうな列はどれかを見る。"
    caution = "相関係数は「直線的な関係」しか測れない。曲がった関係（2 乗など）は小さく出る → 順位相関（Spearman）も見る。"
    params = [P("method", "種類", "select", "pearson", options=[["pearson", "Pearson（直線的な関係）"], ["spearman", "Spearman（順位の関係）"]]),
              P("n", "使う点数", "int", 30000, min=1000)]

    def run(self, frame, p, ctx):
        sub = np.random.default_rng(0).choice(frame.n, min(int(p["n"]), frame.n), replace=False)
        names = frame.names + ([frame.target_name] if frame.target is not None else [])
        M = np.column_stack([frame.cols[c][sub] for c in frame.names] + ([frame.target[sub]] if frame.target is not None else [])).astype(np.float64)
        if p["method"] == "spearman":
            M = np.argsort(np.argsort(M, axis=0), axis=0).astype(np.float64)
        sd = M.std(0); sd[sd == 0] = 1
        Z = (M - M.mean(0)) / sd
        C = Z.T @ Z / len(Z)
        r = ctx.report
        r.heatmap("相関行列（赤 = 正の相関・青 = 負の相関）", C, names, names, diverging=True)
        if frame.target is not None:
            r.bar(f"目的変数（{frame.target_name}）との相関", {n: C[-1, i] for i, n in enumerate(frame.names)}, signed=True)
        pairs = [(names[i], names[j], C[i, j]) for i in range(len(frame.names)) for j in range(i + 1, len(frame.names)) if abs(C[i, j]) >= 0.9]
        if pairs:
            r.note("よく似た特徴量の組（|r| ≥ 0.9）: " + "、".join(f"{a} と {b}（{c:.2f}）" for a, b, c in pairs[:8]) + " → 片方を外しても精度が落ちないことが多い")
        r.summary("列数", len(names))
        return frame
