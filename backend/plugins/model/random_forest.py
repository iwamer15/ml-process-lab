import math
import warnings

from sklearn.ensemble import ExtraTreesRegressor, RandomForestRegressor

from mlab import P, Plugin
from mlab.modeling import Trainer


class RandomForest(Plugin):
    name = "ランダムフォレスト"
    category = "model"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "学習曲線（木の数ごと・実行中もリアルタイムに更新）",
        "学習・検証データの RMSE と学習時間",
        "特徴量の重要度",
        "学習中の予測を 3D で途中経過表示",
    ]
    summary = "データと特徴量を少しずつ変えた決定木をたくさん作り、その平均で予測する。"
    how = ("1. 学習データから重複ありで抜き出したデータで決定木を 1 本作る（分岐ごとに使う特徴量もランダムに一部だけ）\n"
           "2. これを何本も繰り返し、予測は全部の木の平均にする → 1 本の木より安定する")
    when = "設定をあまり調整しなくても安定した精度が出る。標準化の有無で結果がほぼ変わらない（木は大小関係しか見ないため）。"
    caution = "学習データの範囲の外（最大より大きい値など）は予測できない。木が深いとファイルが大きい。"
    params = [P("model_name", "モデル名", "text", "RF"), P("n_estimators", "木の数", "int", 100, min=10),
              P("max_depth", "木の深さの上限（0 で無制限）", "int", 0, min=0),
              P("min_samples_leaf", "葉の最小点数", "int", 5, min=1),
              P("max_features", "分岐で見る特徴量の割合", "number", 0.6, min=0.1, max=1, step=0.1),
              P("extra", "Extra Trees にする（分岐位置もランダム）", "bool", False)]

    def run(self, frame, p, ctx):
        t = Trainer(frame, ctx, p["model_name"] or "RF")
        total = int(p["n_estimators"]); step = max(1, total // 10)
        cls = ExtraTreesRegressor if p["extra"] else RandomForestRegressor
        m = cls(n_estimators=step, max_depth=int(p["max_depth"]) or None, min_samples_leaf=int(p["min_samples_leaf"]),
                max_features=p["max_features"], warm_start=True, n_jobs=-1, random_state=0)
        for i in range(1, math.ceil(total / step) + 1):
            ctx.check()
            n = min(total, i * step)
            m.set_params(n_estimators=n)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                m.fit(t.Xtr, t.ytr)
            t.step(m, n, "木の数")
            ctx.progress(n / total, f"木 {n}/{total}")
        out = t.finish(m, "Extra Trees" if p["extra"] else "ランダムフォレスト", "木の数")
        ctx.report.bar("特徴量の重要度（分岐でどれだけ誤差を減らしたか）", dict(zip(t.feat, m.feature_importances_)))
        return out
