import numpy as np

from mlab import P, Plugin


class Importance(Plugin):
    name = "特徴量の重要度（並べ替え法）"
    category = "evaluate"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "特徴量ごとの重要度（シャッフルしたときの誤差の悪化量）",
    ]
    modifies = False
    summary = "特徴量を 1 列ずつシャッフルして、誤差がどれだけ悪くなるかで重要度を測る。どのモデルにも使える。"
    how = "検証データで、ある列の値だけをランダムに並べ替えて予測し直す。誤差が大きく悪化する列ほど、モデルがその列に頼っている。"
    formula = r"\mathrm{Imp}_j=\mathrm{RMSE}(\text{列 } j \text{ をシャッフル})-\mathrm{RMSE}(\text{元})"
    when = "特徴量を減らす・増やす判断に。モデルの種類で頼る列が違うことも分かる。"
    caution = "似た列が 2 つあると、片方をシャッフルしてももう片方で補えるため、両方とも重要度が低く出る。"
    params = [P("model", "対象モデル（空欄で全部）", "text", ""), P("n", "使う点数", "int", 10000, min=1000),
              P("repeats", "繰り返し", "int", 3, min=1)]

    def run(self, frame, p, ctx):
        if not frame.models:
            raise ValueError("学習済みのモデルがありません")
        rows = frame.rows_of(1)
        if not len(rows):
            rows = frame.rows_of(0)
        rng = np.random.default_rng(0)
        rows = rows[rng.choice(len(rows), min(int(p["n"]), len(rows)), replace=False)]
        y = frame.inverse_target(frame.target[rows])
        names = [p["model"]] if p["model"].strip() else list(frame.models)
        r = ctx.report
        for mi, name in enumerate(names):
            e = frame.models[name]
            X = frame.X(e["features"], rows)
            base = float(np.sqrt(np.mean((frame.inverse_target(e["model"].predict(X)) - y) ** 2)))
            imp = {}
            for j, c in enumerate(e["features"]):
                ctx.check()
                d = []
                for _ in range(int(p["repeats"])):
                    Xp = X.copy(); Xp[:, j] = rng.permutation(Xp[:, j])
                    d.append(float(np.sqrt(np.mean((frame.inverse_target(e["model"].predict(Xp)) - y) ** 2))) - base)
                imp[c] = float(np.mean(d))
                ctx.progress((mi + (j + 1) / len(e["features"])) / len(names), f"{name}: {c}")
            r.bar(f"{name}: シャッフルしたときの RMSE の悪化量", imp)
            r.summary(f"{name} の元の RMSE", base)
        return frame
