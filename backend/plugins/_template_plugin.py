"""【ひな形】自由な処理（前処理・特徴量・分析・学習・評価）を作るとき。

plugins/<分類>/ にコピーして編集する。分類: preprocess / feature / analysis / split /
standardize / normalize / reduce / model / evaluate

run(frame, p, ctx) で:
  frame       … 入力データ（Frame）。frame.cols[列名] が特徴量、frame.target が目的変数
  p           … 画面のパラメータ（params で定義したもの）
  ctx.report  … 結果の表示（summary / note / table / hist / box / line / bar / heatmap / points）
  ctx.progress(割合, 文) / ctx.log(文) / ctx.check()（中断の確認）
戻り値      … 新しい Frame（frame.copy() してから列を足す・変える）。データを変えないなら frame をそのまま返す
"""

import numpy as np

from mlab import P, Plugin
from mlab.featutil import feature_report


class MyFeature(Plugin):
    name = "（表示名）例: 底面からの高さ"
    category = "feature"
    summary = "一言で何をするか"
    how = "何をしているか"
    formula = r"h=z-z_{\min}"
    when = "いつ使うか"
    caution = "注意点"
    outputs = ["作った特徴量の統計表", "目的変数との相関"]   # 実行すると結果タブに出るもの（実行前の案内。省略で分類ごとの既定）
    params = [P("scale", "倍率", "number", 1.0)]

    def run(self, frame, p, ctx):
        f = frame.copy()
        h = np.zeros(f.n, np.float32)
        for sample, idx in f.per_sample():          # サンプルごとに計算
            z = sample.xyz[f.rid[idx], 2]
            h[idx] = (z - sample.xyz[:, 2].min()) * p["scale"]
        f.set_col("height", h)
        feature_report(f, ctx, ["height"])         # 統計・分布・目的変数との相関を自動表示
        return f
