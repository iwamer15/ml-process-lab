from sklearn.neighbors import KNeighborsRegressor

from mlab import P, Plugin
from mlab.modeling import Trainer


class KNN(Plugin):
    name = "k 近傍法"
    category = "model"
    summary = "特徴量が似ている（距離が近い）学習点を k 個探し、その値の平均で予測する。"
    how = "学習は「覚えるだけ」。予測のときに、特徴量空間でのユークリッド距離が近い k 点を探して平均する。"
    formula = r"\hat y(\mathbf x)=\frac{1}{k}\sum_{i\in N_k(\mathbf x)} y_i"
    when = "標準化の効果を体感するのに最適（標準化なしだと、桁の大きい列だけで距離が決まる）。"
    caution = "予測が遅い（点数が多いと全点評価に時間がかかる）。特徴量が多いと距離の意味が薄れる。"
    params = [P("model_name", "モデル名", "text", "kNN"), P("k", "近傍の数 k", "int", 10, min=1),
              P("weights", "重み", "select", "distance", options=[["distance", "近いほど重く"], ["uniform", "均等"]])]

    def run(self, frame, p, ctx):
        t = Trainer(frame, ctx, p["model_name"] or "kNN", max_val=5000)
        m = KNeighborsRegressor(int(p["k"]), weights=p["weights"], n_jobs=-1).fit(t.Xtr, t.ytr)
        return t.finish(m, f"k近傍（k={int(p['k'])}）")
