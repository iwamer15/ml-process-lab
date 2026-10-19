import numpy as np
from scipy import stats

from mlab import ColumnTransform


class YeoJohnson(ColumnTransform):
    name = "べき変換（Yeo-Johnson）"
    category = "normalize"
    summary = "列ごとに最適な「べき乗」λ を探して、分布を正規分布（釣り鐘型）に近づける。"
    how = ("1. 学習データで、変換後の分布が最も正規分布らしくなる λ を最尤法で求める\n"
           "2. λ でべき変換したあと、平均 0・標準偏差 1 にそろえる\n"
           "λ = 1 ならほぼそのまま、λ = 0 なら対数変換に近い")
    formula = r"x'=\begin{cases}\frac{(x+1)^\lambda-1}{\lambda} & x\ge0,\lambda\ne0\\ \log(x+1) & x\ge0,\lambda=0\\ -\frac{(1-x)^{2-\lambda}-1}{2-\lambda} & x<0,\lambda\ne2\end{cases}"
    when = "偏りの強い列を自動で整えたいとき。対数変換をかけるべきか迷う列にも（λ を見ると判断できる）。"
    caution = "変換後の値の意味は直感的でなくなる。"

    def fit(self, x, p):
        # λ の推定は点数に比例して重いので、5 万点の抜き取りで行う（結果はほぼ変わらない）
        xs = x if len(x) <= 50000 else np.random.default_rng(0).choice(x, 50000, replace=False)
        lam = float(stats.yeojohnson_normmax(xs))
        y = stats.yeojohnson(x, lam)
        return {"λ": lam, "変換後の平均": float(y.mean()), "変換後の標準偏差": float(y.std()) or 1.0}

    def transform(self, x, s, p):
        return (stats.yeojohnson(x, s["λ"]) - s["変換後の平均"]) / s["変換後の標準偏差"]

    def inverse(self, z, s, p):
        y = z * s["変換後の標準偏差"] + s["変換後の平均"]
        lam = s["λ"]; x = np.empty_like(y)
        pos = y >= 0
        if abs(lam) > 1e-12:
            x[pos] = np.power(np.maximum(y[pos] * lam + 1, 1e-12), 1 / lam) - 1
        else:
            x[pos] = np.exp(y[pos]) - 1
        if abs(lam - 2) > 1e-12:
            x[~pos] = 1 - np.power(np.maximum(-(2 - lam) * y[~pos] + 1, 1e-12), 1 / (2 - lam))
        else:
            x[~pos] = 1 - np.exp(-y[~pos])
        return x
