"""学習済みモデルの保存（surrogate-manager の学習パイプラインから移植）。"""

from mlab import P, Plugin, rnd
from mlab.replay import save_model


class SaveModel(Plugin):
    name = "モデルを保存"
    category = "evaluate"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "保存したファイルとモデル名",
        "保存した手順の一覧",
        "「モデル・予測」画面で予測に使える",
    ]
    modifies = False
    summary = "学習済みモデルを、前処理・特徴量・標準化などの手順ごと data/models/ に保存する。"
    how = ("読込の設定・前処理と特徴量の手順・fit 済みの標準化／正規化・モデルを 1 ファイル（.joblib）にまとめる。\n"
           "画面上部の「モデル・予測」から、新しい形状（STL ＋ 座標 CSV）を予測できる。")
    when = "精度評価で納得できたモデルを、実際の予測に使うとき。精度評価の後に置く。"
    caution = "保存したモデルは、そのときのプラグインのコードで処理をかけ直す。プラグインを書き換えた場合は保存し直すこと。"
    params = [P("model", "保存するモデル（空欄で最良）", "text", ""),
              P("file", "ファイル名", "text", "surrogate_model")]

    def run(self, frame, p, ctx):
        full = frame.meta.get("full_eval")
        model = p["model"].strip() or (full or {}).get("best") or frame.meta.get("best") or next(iter(frame.models), "")
        metrics = None
        if full and model in full["metrics"]:
            metrics = {**full["metrics"][model], "on": f"全点（{full['on']}）"}
        path = save_model(frame, model, p["file"] or model, metrics)
        r = ctx.report
        r.summary("保存したモデル", model)
        r.summary("ファイル", str(path))
        if metrics:
            r.summary("RMSE（全点）", rnd(metrics["RMSE"]))
        r.table("保存した手順", ["順番", "処理"],
                [[i + 1, k] for i, (k, _) in enumerate(frame.meta.get("replay", []))] +
                [[len(frame.meta.get("replay", [])) + i + 1, t.name] for i, t in enumerate(frame.transforms)])
        r.info("画面上部の「モデル・予測」で、このモデルを使って新しい形状を予測できます")
        return frame
