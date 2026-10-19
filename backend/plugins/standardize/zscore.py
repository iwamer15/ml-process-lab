
from mlab import ColumnTransform


class ZScore(ColumnTransform):
    name = "標準化（Zスコア）"
    category = "standardize"
    summary = "各列を「平均 0・標準偏差 1」にそろえる。最もよく使う前処理。"
    how = ("1. 学習データでその列の平均 μ と標準偏差 σ を求める（fit）\n"
           "2. 全データを (x − μ) ÷ σ に置き換える（transform）\n"
           "→ 「平均から標準偏差いくつ分ずれているか」という単位のない数になる")
    formula = r"z=\frac{x-\mu}{\sigma}"
    when = "単位や桁の違う列（mm と ℃ など）を同時に使うとき。k近傍・MLP・Ridge・PCA など距離や勾配を使う手法ではほぼ必須。決定木系（ランダムフォレスト・勾配ブースティング）は無くても結果がほぼ変わらない。"
    caution = "外れ値があると μ と σ が引っ張られる（→ ロバスト標準化）。分布の形（偏り）は変わらない。"

    def fit(self, x, p):
        return {"平均 μ": float(x.mean()), "標準偏差 σ": float(x.std()) or 1.0}

    def transform(self, x, s, p):
        return (x - s["平均 μ"]) / s["標準偏差 σ"]

    def inverse(self, z, s, p):
        return z * s["標準偏差 σ"] + s["平均 μ"]
