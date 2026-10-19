from sklearn.linear_model import Ridge as SkRidge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures

from mlab import P, Plugin
from mlab.modeling import Trainer


class Ridge(Plugin):
    name = "線形回帰（Ridge・多項式）"
    category = "model"
    summary = "特徴量の重み付き和（＋2 乗・掛け算の項）で予測する、最も基本のモデル。比較の基準に使う。"
    how = "誤差の二乗和 ＋ α×（重みの二乗和）が最小になる重み w を、連立方程式を解いて一度に求める。次数 2 なら x², x·y の項も加える。"
    formula = r"\min_{\mathbf w}\ \sum_i (y_i-\mathbf w^\top\phi(\mathbf x_i))^2+\alpha\lVert\mathbf w\rVert^2"
    when = "まず最初の基準として。これより複雑なモデルがどれだけ良くなるかを見る。"
    caution = "特徴量の桁が違うと α の効き方が列ごとに変わる → 標準化してから使う。"
    params = [P("model_name", "モデル名", "text", "Ridge"), P("alpha", "正則化の強さ α", "number", 1.0, min=0),
              P("degree", "多項式の次数", "int", 2, min=1, max=4)]

    def run(self, frame, p, ctx):
        t = Trainer(frame, ctx, p["model_name"] or "Ridge")
        m = make_pipeline(PolynomialFeatures(int(p["degree"]), include_bias=False), SkRidge(alpha=p["alpha"], solver="cholesky"))
        ctx.progress(0.2, "学習中…")
        m.fit(t.Xtr, t.ytr)
        return t.finish(m, f"Ridge（次数{int(p['degree'])}・α={p['alpha']}）")
