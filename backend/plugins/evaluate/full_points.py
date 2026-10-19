"""全点での精度評価（surrogate-manager の学習パイプラインから移植）。"""

import numpy as np

from mlab import P, Plugin, SPLIT_NAMES, rnd
from mlab.modeling import predict_raw
from mlab.replay import replay


class FullPoints(Plugin):
    name = "全点で精度評価（元データから）"
    category = "evaluate"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "全点でのモデル比較の表（RMSE・MAE・R²・最大誤差）",
        "サンプル別の RMSE",
        "RMSE の棒グラフ",
    ]
    summary = "検証・テストのサンプルを元のデータから 1 件ずつ間引かずに読み直し、学習時と同じ処理をかけて全ボクセルで評価する。"
    how = ("1. 検証・テストのサンプルを 1 件ずつ、点を間引かずに読む\n"
           "2. 記録しておいた前処理・特徴量の処理と、学習データで fit 済みの標準化・正規化をそのままかける\n"
           "3. 全ボクセルを予測し、実測（CAE）と比べる。1 件ずつ処理するので 100 万点 × 多数でもメモリに収まる")
    when = "読込で点を間引いた・「学習点の抽出」を使ったときの最終確認。保存したモデルで新しい形状を予測したときと同じ手順なので、実運用での精度に近い。"
    caution = "外れ値処理など目的変数を使う処理はかけない（正解の値をそのまま使う）。サンプル数・点数が多いと時間がかかる。"
    modifies = False
    params = [P("splits", "評価する区分", "multiselect", ["test"], options=[["val", "検証"], ["test", "テスト"]]),
              P("max_samples", "評価するサンプル数の上限（0 で全部）", "int", 0, min=0),
              P("tol", "許容誤差（0 で値の範囲の 5%）", "number", 0, min=0)]

    def run(self, frame, p, ctx):
        if not frame.models:
            raise ValueError("学習済みのモデルがありません")
        src = frame.meta.get("source")
        if not src or "files" not in src:
            raise ValueError("読込の情報がありません（読込プラグインが元データの場所を記録していません）")
        if frame.split is None:
            raise ValueError("先に「分割」が必要です")
        want = {"val": 1, "test": 2}
        targets = []
        for s, idx in frame.per_sample():
            k = int(frame.split[idx[0]])
            if k in [want[x] for x in p["splits"]]:
                targets.append((s.name, k))
        if p["max_samples"]:
            targets = targets[: int(p["max_samples"])]
        if not targets:
            raise ValueError("評価するサンプルがありません")
        tol = p["tol"] or 0.05 * float(np.ptp(frame.inverse_target(frame.target)) or 1)
        acc = {m: {"n": 0, "se": 0.0, "ae": 0.0, "sy": 0.0, "syy": 0.0, "ok": 0, "mx": 0.0} for m in frame.models}
        rows = []
        for i, (name, k) in enumerate(targets):
            ctx.check()
            ctx.progress(i / len(targets), f"{name} を全点で読み直して予測中")
            f, y = replay(src, frame.meta.get("replay", []), frame.transforms, src["files"][name], True)
            row = [name, SPLIT_NAMES[k], f.n]
            for m, e in frame.models.items():
                pred = predict_raw(f, e).astype(np.float64)
                err = pred - y
                a = acc[m]
                a["n"] += len(y); a["se"] += float((err ** 2).sum()); a["ae"] += float(np.abs(err).sum())
                a["sy"] += float(y.sum()); a["syy"] += float((y ** 2).sum()); a["ok"] += int((np.abs(err) <= tol).sum())
                a["mx"] = max(a["mx"], float(np.abs(err).max()))
                row.append(rnd(np.sqrt((err ** 2).mean())))
            rows.append(row)
            ctx.log(f"{name}: {f.n:,} 点を評価")
        r = ctx.report
        res = {}
        for m, a in acc.items():
            n = a["n"]; ss = a["syy"] - a["sy"] ** 2 / n
            res[m] = {"RMSE": np.sqrt(a["se"] / n), "MAE": a["ae"] / n, "R²": 1 - a["se"] / ss if ss > 0 else None,
                      "最大誤差": a["mx"], "許容内 %": a["ok"] / n * 100, "点数": n}
        best = min(res, key=lambda m: res[m]["RMSE"])
        frame.meta["full_eval"] = {"best": best, "metrics": res, "on": "+".join(p["splits"])}
        r.summary("最良モデル（全点）", best)
        r.summary("RMSE", rnd(res[best]["RMSE"])); r.summary("R²", rnd(res[best]["R²"]))
        r.summary("評価した点", f"{res[best]['点数']:,}（{len(targets)} サンプル）")
        r.table("モデル比較（全点）", ["モデル", "RMSE", "MAE", "R²", "最大誤差", f"±{rnd(tol)} 以内 %", "点数"],
                [[m] + [rnd(v) for v in d.values()] for m, d in res.items()], highlight=best)
        r.table("サンプル別の RMSE（全点）", ["サンプル", "区分", "点数"] + list(frame.models), rows)
        if len(res) > 1:
            r.bar("RMSE（全点・小さいほど良い）", {m: d["RMSE"] for m, d in res.items()}, sort=False)
        r.info("読込で間引いた点や「学習点の抽出」で選ばなかった点も含めた評価です。「精度評価」（間引いた点での評価）と比べてみてください")
        return frame
