from mlab import ColumnTransform, P


class MinMax(ColumnTransform):
    name = "最小最大正規化"
    category = "normalize"
    summary = "学習データの最小値〜最大値を、指定の範囲（ふつう 0〜1）に写す。"
    how = "学習データの最小 a・最大 b を求め、(x − a) ÷ (b − a) で 0〜1 にしてから、指定の範囲に伸ばす。"
    formula = r"x'=\frac{x-x_{\min}}{x_{\max}-x_{\min}}\,(\text{上限}-\text{下限})+\text{下限}"
    when = "値の範囲を決まった区間にそろえたいとき（ニューラルネットの入力、画像の画素値など）。"
    caution = "外れ値が 1 つあるだけで他の値が狭い範囲に押し込まれる。テストデータに学習の範囲外の値があると 0〜1 をはみ出す（間違いではない）。"
    extra_params = [P("lo", "下限", "number", 0.0), P("hi", "上限", "number", 1.0)]

    def fit(self, x, p):
        return {"最小": float(x.min()), "最大": float(x.max())}

    def transform(self, x, s, p):
        w = (s["最大"] - s["最小"]) or 1.0
        return (x - s["最小"]) / w * (p["hi"] - p["lo"]) + p["lo"]

    def inverse(self, z, s, p):
        w = (s["最大"] - s["最小"]) or 1.0
        return (z - p["lo"]) / ((p["hi"] - p["lo"]) or 1.0) * w + s["最小"]
