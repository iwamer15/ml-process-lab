import numpy as np

from mlab import ColumnTransform, P


class Log(ColumnTransform):
    name = "対数変換"
    category = "normalize"
    summary = "log をとって、右に長く裾を引いた分布（小さい値が多く、ときどき大きい値）を左右対称に近づける。"
    how = "x + c の対数をとる。c は 0 以下の値があるときに底上げする定数（学習データの最小値から自動で決める）。"
    formula = r"x'=\log(x+c)"
    when = "凝固時間・応力など、桁が大きく変わる量。特に目的変数にかけると、小さい値の誤差も大きい値の誤差も「割合」で効くようになる。"
    caution = "目的変数に使うと、予測後に exp で元に戻す。戻したあとの誤差は大きい値ほど大きくなりやすい。"
    extra_params = [P("offset", "加える定数（0 で自動）", "number", 0.0)]

    def fit(self, x, p):
        lo = float(x.min())
        c = p["offset"] or ((-lo + 1e-3 * (float(np.ptp(x)) or 1.0)) if lo <= 0 else 0.0)
        return {"定数 c": c}

    def transform(self, x, s, p):
        return np.log(np.maximum(x + s["定数 c"], 1e-12))

    def inverse(self, z, s, p):
        return np.exp(z) - s["定数 c"]
