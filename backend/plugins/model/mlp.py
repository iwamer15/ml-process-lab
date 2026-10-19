import copy
import warnings

from sklearn.neural_network import MLPRegressor

from mlab import P, Plugin
from mlab.modeling import Trainer


class MLP(Plugin):
    name = "ニューラルネット（MLP）"
    category = "model"
    summary = "層を重ねた全結合ニューラルネット。エポック（全データを 1 周）ごとに重みを少しずつ更新する。"
    how = ("1. 入力 → 中間層（ReLU）→ … → 出力 の計算で予測する\n"
           "2. 誤差を小さくする方向に重みを動かす（誤差逆伝播 ＋ Adam）を、ミニバッチごとに繰り返す\n"
           "3. 検証の誤差が一定回数改善しなければ止め、最も良かった時点の重みを使う（早期終了）")
    formula = r"\mathbf h=\mathrm{ReLU}(W_1\mathbf x+\mathbf b_1),\ \ \hat y=W_2\mathbf h+b_2"
    when = "特徴量どうしの複雑な関係を表したいとき。標準化・正規化の効果がはっきり出る（無いと学習がうまく進まない）。"
    caution = "入力の標準化はほぼ必須。学習率が大きすぎると学習曲線がギザギザ・発散する。乱数で結果が少し変わる。"
    params = [P("model_name", "モデル名", "text", "MLP"), P("hidden", "中間層のユニット数（カンマ区切り）", "text", "64, 64"),
              P("lr", "学習率", "number", 0.001, min=1e-5, step=0.0005), P("alpha", "L2 正則化", "number", 0.0001, min=0),
              P("batch", "バッチサイズ", "int", 512, min=16), P("epochs", "最大エポック", "int", 40, min=1),
              P("patience", "早期終了の我慢回数（0 で無効）", "int", 6, min=0)]

    def run(self, frame, p, ctx):
        t = Trainer(frame, ctx, p["model_name"] or "MLP")
        hidden = tuple(int(v) for v in p["hidden"].replace("、", ",").split(",") if v.strip()) or (64,)
        m = MLPRegressor(hidden_layer_sizes=hidden, learning_rate_init=p["lr"], alpha=p["alpha"],
                         batch_size=int(p["batch"]), max_iter=1, warm_start=True, random_state=0)
        best, best_ep, best_m = float("inf"), 0, None
        E = int(p["epochs"])
        for ep in range(1, E + 1):
            ctx.check()
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                m.fit(t.Xtr, t.ytr)
            t.step(m, ep, "エポック", field_every=1.0)
            score = t.hist["検証"][-1] if t.hist["検証"][-1] is not None else t.hist["学習"][-1]
            if score < best:
                best, best_ep, best_m = score, ep, copy.deepcopy(m)
            ctx.progress(ep / E, f"エポック {ep}/{E}（最良 {best_ep}）")
            if p["patience"] and ep - best_ep >= int(p["patience"]):
                ctx.log(f"{p['patience']} エポック改善しないので終了（最良 {best_ep}）")
                break
        return t.finish(best_m or m, f"MLP {hidden}", "エポック", {"採用したエポック": best_ep})
