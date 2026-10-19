import numpy as np

from mlab import ColumnTransform


class MaxAbs(ColumnTransform):
    name = "最大絶対値で割る"
    category = "normalize"
    summary = "絶対値の最大で割って −1〜1 に収める。0 の位置（符号）を変えない。"
    how = "学習データの |x| の最大 M を求め、x ÷ M にする。"
    formula = r"x'=\frac{x}{\max|x|}"
    when = "0 に意味がある値（誤差・変位・温度差など）や、ほとんど 0 の疎なデータ。"
    caution = "外れ値に弱い（最小最大正規化と同じ）。"

    def fit(self, x, p):
        return {"最大絶対値 M": float(np.abs(x).max()) or 1.0}

    def transform(self, x, s, p):
        return x / s["最大絶対値 M"]

    def inverse(self, z, s, p):
        return z * s["最大絶対値 M"]
