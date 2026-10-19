import numpy as np
from scipy import stats

from mlab import ColumnTransform, P


class Quantile(ColumnTransform):
    name = "分位変換（順位で写す）"
    category = "normalize"
    summary = "値の「順位」を使って、どんな分布でも一様分布か正規分布に写す。外れ値に非常に強い。"
    how = ("1. 学習データの分位点（0%, 0.1%, …, 100% の値）を記録する\n"
           "2. 各値がその中で何 % の位置かを線形補間で求める（0〜1）\n"
           "3. 正規分布を選んだ場合は、その % に当たる正規分布の値に置き換える")
    formula = r"x'=\Phi^{-1}\!\left(\hat F(x)\right)\quad(\hat F:\ \text{学習データの累積分布})"
    when = "分布がいびつ・外れ値が多い・複数の山がある列。変換カーブを見ると「順位」に変えていることが分かる。"
    caution = "値どうしの間隔の情報が失われる（1 と 2 の差も 1 と 1000 の差も、順位が隣なら同じ）。学習範囲の外の値は端に張り付く。"
    extra_params = [P("dist", "変換後の分布", "select", "normal", options=[["normal", "正規分布"], ["uniform", "一様分布（0〜1）"]]),
                    P("nq", "分位点の数", "int", 1000, min=10)]

    def fit(self, x, p):
        qs = np.linspace(0, 1, int(p["nq"]))
        return {"q": np.quantile(x, qs), "levels": qs, "分位点の数": int(p["nq"])}

    def state_info(self, s):
        return {"分位点の数": s["分位点の数"], "最小": float(s["q"][0]), "中央値": float(s["q"][len(s["q"]) // 2]), "最大": float(s["q"][-1])}

    def transform(self, x, s, p):
        u = np.interp(x, s["q"], s["levels"])
        if p["dist"] == "uniform":
            return u
        return stats.norm.ppf(np.clip(u, 1e-7, 1 - 1e-7))

    def inverse(self, z, s, p):
        u = z if p["dist"] == "uniform" else stats.norm.cdf(z)
        return np.interp(u, s["levels"], s["q"])
