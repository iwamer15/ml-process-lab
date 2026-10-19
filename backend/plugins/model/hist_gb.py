import math

from sklearn.ensemble import HistGradientBoostingRegressor

from mlab import P, Plugin
from mlab.modeling import Trainer


class HistGB(Plugin):
    name = "勾配ブースティング（HistGB）"
    category = "model"
    summary = "前の木の「間違い（残差）」を次の木が少しずつ直していく、を繰り返す。表形式データで最も精度が出やすい定番。"
    how = ("1. まず全体の平均で予測する\n"
           "2. 残差（実測 − 予測）を予測する小さな木を作り、学習率 η を掛けて足す\n"
           "3. 2 を反復回数だけ繰り返す。値はヒストグラム（256 区間）にまとめて分岐を探すので高速")
    formula = r"F_m(\mathbf x)=F_{m-1}(\mathbf x)+\eta\, h_m(\mathbf x)"
    when = "精度を出したいときの第一候補。100 万点級でも速い。学習曲線で「検証が下がらなくなる反復回数」を確認する。"
    caution = "反復を増やしすぎると過学習（学習の誤差だけ下がり、検証の誤差が上がる）。学習率を下げたら反復を増やす。"
    params = [P("model_name", "モデル名", "text", "HistGB"), P("max_iter", "反復回数", "int", 200, min=10),
              P("learning_rate", "学習率 η", "number", 0.1, min=0.001, max=1, step=0.01),
              P("max_leaf_nodes", "1 本の木の葉の数", "int", 63, min=2),
              P("l2", "L2 正則化", "number", 0.0, min=0)]

    def run(self, frame, p, ctx):
        t = Trainer(frame, ctx, p["model_name"] or "HistGB")
        total = int(p["max_iter"]); step = max(10, total // 20)
        m = HistGradientBoostingRegressor(max_iter=step, learning_rate=p["learning_rate"], max_leaf_nodes=int(p["max_leaf_nodes"]),
                                          l2_regularization=p["l2"], early_stopping=False, warm_start=True, random_state=0)
        for i in range(1, math.ceil(total / step) + 1):
            ctx.check()
            n = min(total, i * step)
            m.set_params(max_iter=n)
            m.fit(t.Xtr, t.ytr)
            t.step(m, n, "反復回数")
            ctx.progress(n / total, f"反復 {n}/{total}")
        return t.finish(m, "勾配ブースティング", "反復回数")
