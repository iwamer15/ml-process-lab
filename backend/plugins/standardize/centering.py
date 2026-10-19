from mlab import ColumnTransform


class Centering(ColumnTransform):
    name = "中心化（平均を引くだけ）"
    category = "standardize"
    summary = "平均を 0 にずらすだけで、ばらつきの大きさはそのまま。"
    how = "学習データの平均 μ を求め、x − μ にする。"
    formula = r"x'=x-\mu"
    when = "標準化との違いを確かめる教材として。PCA の前処理（共分散行列）では中心化だけを使うこともある。"
    caution = "列ごとの桁の違いは残る。"

    def fit(self, x, p):
        return {"平均 μ": float(x.mean())}

    def transform(self, x, s, p):
        return x - s["平均 μ"]

    def inverse(self, z, s, p):
        return z + s["平均 μ"]
