import numpy as np

from mlab import ColumnTransform


class Robust(ColumnTransform):
    name = "ロバスト標準化（中央値・IQR）"
    category = "standardize"
    summary = "平均・標準偏差の代わりに中央値・四分位範囲（IQR）を使う標準化。外れ値に強い。"
    how = "学習データの中央値 m と IQR（75% 点 − 25% 点）を求め、(x − m) ÷ IQR にする。"
    formula = r"z=\frac{x-\operatorname{median}(x)}{Q_3-Q_1}"
    when = "外れ値・極端な値が残っている列。Zスコアと結果を比べると外れ値の影響が分かる。"
    caution = "値の半分以上が同じ値（IQR = 0）の列は割れないので 1 で割る。"

    def fit(self, x, p):
        q1, m, q3 = np.percentile(x, [25, 50, 75])
        return {"中央値 m": float(m), "IQR": float(q3 - q1) or 1.0}

    def transform(self, x, s, p):
        return (x - s["中央値 m"]) / s["IQR"]

    def inverse(self, z, s, p):
        return z * s["IQR"] + s["中央値 m"]
