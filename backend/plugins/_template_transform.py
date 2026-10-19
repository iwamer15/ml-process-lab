"""【ひな形】列ごとの変換（標準化・正規化など）を作るとき。

このファイルをコピーして plugins/normalize/（または standardize/）に置き、名前を変えて編集する。
保存すると画面の「手法ライブラリ」に自動で出る（サーバの再起動は不要）。

書くのは 3 つ（＋任意で 1 つ）だけ:
  fit(x, p)          … 学習データの 1 列 x（numpy 配列）から、変換に必要な値を計算して dict で返す
  transform(x, s, p) … 値 x を変換して返す（s は fit が返した dict、p は画面のパラメータ）
  inverse(z, s, p)   … 逆変換（目的変数に使うときに必要。無ければ書かなくてよい）
  state_info(s)      … fit で求めた値のうち画面の表に出すもの（省略時は数値をそのまま）

処理前後の統計・箱ひげ図・ヒストグラム・変換カーブ・散布図は自動で作られる。
"""

import numpy as np

from mlab import ColumnTransform, P


class MyTransform(ColumnTransform):
    name = "（表示名）例: 平方根変換"
    category = "normalize"           # standardize / normalize
    summary = "一言で何をするか"
    how = "何をしているか（手順）"
    formula = r"x'=\sqrt{x}"          # LaTeX（画面で数式として表示）
    when = "いつ使うか"
    caution = "注意点"
    extra_params = [P("c", "加える定数", "number", 0.0)]   # 画面に出す設定（不要なら []）

    def fit(self, x, p):
        return {"最小": float(x.min())}

    def transform(self, x, s, p):
        return np.sqrt(np.maximum(x - s["最小"] + p["c"], 0))

    def inverse(self, z, s, p):
        return z ** 2 + s["最小"] - p["c"]
