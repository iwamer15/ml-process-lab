import numpy as np

from mlab import P, Plugin, SPLIT_NAMES, rnd
from mlab.modeling import predict_raw


def metrics(y, pred, tol):
    e = pred - y
    ss = float(((y - y.mean()) ** 2).sum())
    return {"RMSE": float(np.sqrt((e ** 2).mean())), "MAE": float(np.abs(e).mean()),
            "R²": 1 - float((e ** 2).sum()) / ss if ss > 0 else None,
            "95%誤差": float(np.percentile(np.abs(e), 95)), "最大誤差": float(np.abs(e).max()),
            "許容内 %": float((np.abs(e) <= tol).mean() * 100)}


class Evaluate(Plugin):
    name = "精度評価"
    category = "evaluate"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "最良モデルと RMSE・MAE・R²",
        "モデル比較の表",
        "予測 vs 実測の図",
        "誤差の分布",
        "実測値の大きさ別の誤差",
        "サンプル別の RMSE",
        "3D タブで予測・誤差を形状の上に表示",
    ]
    single = True
    summary = "学習したモデルで全点を予測し、実測（CAE）と比べる。モデルどうしの比較・誤差の分布・場所を見る。"
    how = ("予測値を元の単位に戻してから（標準化・正規化の逆変換）、次の指標を計算する\n"
           "・RMSE: 誤差の二乗平均の平方根（大きな外れに敏感）\n"
           "・MAE: 誤差の絶対値の平均（直感的な平均のずれ）\n"
           "・R²: 1 − 誤差の二乗和 ÷ ばらつきの二乗和（1 に近いほど良い。0 は「平均値で予測」と同じ）")
    formula = r"\mathrm{RMSE}=\sqrt{\tfrac1n\sum(\hat y_i-y_i)^2},\ \ R^2=1-\frac{\sum(\hat y_i-y_i)^2}{\sum(y_i-\bar y)^2}"
    when = "学習の後に必ず置く。テスト（最後まで使っていないデータ）の値が本当の実力。"
    caution = "学習データでの精度は良く見えるのが当たり前。検証で設定を選び、テストは最後に 1 回だけ見るのが理想。"
    params = [P("tol", "許容誤差（0 で値の範囲の 5%）", "number", 0, min=0)]

    def run(self, frame, p, ctx):
        if not frame.models:
            raise ValueError("学習済みのモデルがありません（「学習」の分類からモデルを追加してください）")
        f = frame.copy()
        y = f.inverse_target(f.target).astype(np.float64)
        tol = p["tol"] or 0.05 * float(np.ptp(y) or 1)
        splits = [k for k in (0, 1, 2) if len(f.rows_of(k, False))]
        main = 2 if 2 in splits else (1 if 1 in splits else 0)
        preds, M = {}, {}
        for i, (name, entry) in enumerate(f.models.items()):
            ctx.check()
            ctx.progress(i / len(f.models), f"{name} で予測中")
            preds[name] = predict_raw(f, entry).astype(np.float64)
            M[name] = {k: metrics(y[f.rows_of(k, False)], preds[name][f.rows_of(k, False)], tol) for k in splits}
        f.meta["pred"] = {k: v.astype(np.float32) for k, v in preds.items()}
        f.meta["y_true"] = y.astype(np.float32)
        best = min(M, key=lambda m: M[m][main]["RMSE"])
        f.meta["best"] = best
        r = ctx.report
        bm = M[best][main]
        r.summary("最良モデル", f"{best}（{SPLIT_NAMES[main]}の RMSE が最小）")
        for k in ("RMSE", "MAE", "R²"):
            r.summary(k, rnd(bm[k]))
        r.summary(f"±{rnd(tol)} 以内の割合", f"{bm['許容内 %']:.1f} %")
        cols = ["モデル", "区分", "RMSE", "MAE", "R²", "95%誤差", "最大誤差", "許容内 %"]
        r.table("モデル比較", cols, [[m, SPLIT_NAMES[k]] + [rnd(v) for v in M[m][k].values()] for m in M for k in splits], highlight=best)
        if len(M) > 1:
            r.bar(f"RMSE の比較（{SPLIT_NAMES[main]}・小さいほど良い）", {m: M[m][main]["RMSE"] for m in M}, sort=False)
        if 0 in splits and main != 0:
            r.bar(f"学習 と {SPLIT_NAMES[main]} の RMSE の差（大きいほど過学習）",
                  {m: M[m][main]["RMSE"] - M[m][0]["RMSE"] for m in M}, sort=False)
        rows = f.rows_of(main, False)
        sub = rows[np.random.default_rng(0).choice(len(rows), min(40000, len(rows)), replace=False)]
        yy, pp = y[sub], preds[best][sub]
        r.density2d(f"予測 vs 実測（{best}・{SPLIT_NAMES[main]}）。点線に乗るほど正確", yy, pp, f"実測 {f.target_name}", "予測")
        r.hist("誤差（予測 − 実測）の分布", {m: (preds[m] - y)[sub] for m in M}, "誤差")
        edges = np.quantile(yy, np.linspace(0, 1, 11))
        b = np.clip(np.searchsorted(edges, yy, side="right") - 1, 0, 9)
        xs = [float(yy[b == i].mean()) for i in range(10) if (b == i).any()]
        series = {}
        for m in M:
            e = (preds[m] - y)[sub]
            series[f"{m} 平均絶対誤差"] = [float(np.abs(e[b == i]).mean()) for i in range(10) if (b == i).any()]
        r.line("実測値の大きさ別の誤差（大きい値を外していないか）", xs, series, f"実測 {f.target_name}（10 分位）", "誤差")
        srows = []
        for s, idx in f.per_sample():
            k = int(f.split[idx[0]]) if f.split is not None else 0
            srows.append([s.name, SPLIT_NAMES[k], len(idx)] + [rnd(metrics(y[idx], preds[m][idx], tol)["RMSE"]) for m in M])
        r.table("サンプル別の RMSE", ["サンプル", "区分", "点数"] + list(M), srows)
        r.info("「3D」タブで 予測・誤差 を選ぶと、どこで外しているかを形状の上で確認できます")
        return f
