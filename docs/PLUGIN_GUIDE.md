# プラグインの作り方

新しい手法は `backend/plugins/<分類>/<ファイル名>.py` を 1 つ置くだけで追加できます。
保存すると次の操作のときに自動で読み直されます（サーバの再起動は不要。画面の「プラグイン再読込」でも可）。

画面の「手法ライブラリ」→「新しい手法を作る」で、ひな形からファイルを作れます。

## 分類（フォルダ名）

| フォルダ | 画面の表示 | 入れるもの |
|---|---|---|
| `preprocess` | 前処理 | 欠損・外れ値・ノイズ除去など、データの汚れを取る |
| `feature` | 特徴量 | 形状・条件から、学習に使う列を作る |
| `analysis` | 分析 | 観察だけ（データは変えない）。相関・分布など |
| `split` | 分割 | 学習・検証・テストの分け方 |
| `standardize` | 標準化 | 平均・ばらつきをそろえる |
| `normalize` | 正規化 | 範囲・分布の形を整える |
| `reduce` | 次元削減 | PCA など、特徴量をまとめる |
| `model` | 学習 | 回帰モデル |
| `evaluate` | 評価 | 精度指標・誤差の分析 |

`load`（読込）も同じ仕組みなので、別の形式のデータを読むプラグインも作れます。

## 1. 列ごとの変換（標準化・正規化など）— いちばん簡単

`ColumnTransform` を継承して、`fit` と `transform`（目的変数にも使うなら `inverse`）を書くだけです。
処理前後の統計表・箱ひげ図・ヒストグラム・変換カーブ・散布図・3D 表示は自動で作られます。

```python
import numpy as np
from mlab import ColumnTransform, P

class Sqrt(ColumnTransform):
    name = "平方根変換"
    category = "normalize"
    summary = "√ をとって、右に裾の長い分布を少し左右対称にする（対数より弱い効き目）"
    how = "最小値を 0 にずらしてから平方根をとる"
    formula = r"x' = \sqrt{x - x_{\min}}"
    when = "対数変換だと効きすぎるとき"
    caution = "負の値は 0 にずらしてから計算する"

    def fit(self, x, p):                # x: 学習データの 1 列（numpy 配列）
        return {"最小": float(x.min())}  # ここで返した値が「fit で求めた値」の表に出る

    def transform(self, x, s, p):       # s: fit が返した dict
        return np.sqrt(x - s["最小"])

    def inverse(self, z, s, p):         # 目的変数に使うときの逆変換
        return z ** 2 + s["最小"]
```

- 「対象（特徴量/目的変数/両方）」「対象の列」「パラメータを決めるデータ（学習のみ/全データ）」の設定は親クラスが自動で付けます
- 独自の設定は `extra_params = [P("名前", "表示名", "number", 既定値)]` で追加し、`p["名前"]` で読みます

## 2. 自由な処理

`Plugin` を継承して `run(frame, p, ctx)` を書きます。

```python
import numpy as np
from mlab import P, Plugin
from mlab.featutil import feature_report

class Height(Plugin):
    name = "底面からの高さ"
    category = "feature"
    summary = "各ボクセルの、そのサンプルの底面からの高さ [mm]"
    params = [P("scale", "倍率", "number", 1.0)]

    def run(self, frame, p, ctx):
        f = frame.copy()                         # 元の Frame は書き換えない
        h = np.zeros(f.n, np.float32)
        for sample, idx in f.per_sample():       # サンプルごと
            z = sample.xyz[f.rid[idx], 2]
            h[idx] = (z - sample.xyz[:, 2].min()) * p["scale"]
        f.set_col("height", h)                   # 特徴量として追加
        feature_report(f, ctx, ["height"])       # 統計・分布・相関を自動表示
        return f
```

### Frame（流れるデータ）

| 属性 | 中身 |
|---|---|
| `frame.cols[名前]` | 特徴量（float32 の 1 次元配列）。`frame.names` で列名一覧 |
| `frame.target` / `frame.target_name` | 目的変数 |
| `frame.extra[名前]` | CSV の他の列（まだ特徴量にしていないもの） |
| `frame.xyz` | 各行の座標 |
| `frame.split` | 0=学習 1=検証 2=テスト（分割前は None）。`frame.rows_of(0)` で学習行の番号 |
| `frame.samples` | 元のサンプル（全ボクセルの座標 `xyz`・`stl`・鋳造条件 `cond`・`pitch`） |
| `frame.per_sample()` | (サンプル, そのサンプルの行番号) を順に返す |
| `frame.gather_volume(名前, 関数)` | 格子上の計算（距離変換など）を各行の値に変換 |
| `frame.take(mask)` | 行を絞った Frame（点の除外） |
| `frame.models` | 学習済みモデル（学習プラグインが追加） |

### ctx（画面への出力）

| 呼び方 | 画面 |
|---|---|
| `ctx.report.summary("ラベル", 値)` | 上段の数値タイル |
| `ctx.report.note("文")` / `info("文")` | 注意（黄）/ 補足（青） |
| `ctx.report.table(タイトル, 列名, 行)` | 表 |
| `ctx.report.hist(タイトル, {名前: 配列})` | ヒストグラム |
| `ctx.report.hist_pair(タイトル, 前, 後)` | 処理前後を並べたヒストグラム |
| `ctx.report.box(タイトル, {列: 配列})` | 箱ひげ図 |
| `ctx.report.line(タイトル, x, {系列: y})` | 折れ線 |
| `ctx.report.bar(タイトル, {ラベル: 値})` | 横棒 |
| `ctx.report.heatmap(タイトル, 行列, x名, y名)` | ヒートマップ |
| `ctx.report.points(タイトル, {列: 配列})` | 散布図（画面で軸を選べる） |
| `with ctx.report.group("列名"):` | 列ごとの図をまとめて切り替え表示 |
| `ctx.progress(0〜1, "文")` / `ctx.log("文")` | 進捗バー / ログ |
| `ctx.live_line(key, タイトル, x, {系列: y})` | 学習曲線などをリアルタイム更新 |
| `ctx.live_field(名前, frame, 値, 行番号)` | 3D の途中経過をリアルタイム更新 |

学習プラグインは `mlab.modeling.Trainer` を使うと、学習曲線・3D の途中経過・元の単位での誤差計算を自動でやってくれます（`plugins/model/*.py` を参照）。

## 順番に関わる属性

パイプラインは好きな順番に組めるので、プラグインは「何が前に必要か」を宣言します（省略すると分類ごとの既定）。

| 属性 | 意味 |
|---|---|
| `requires` | 前段に必要なもの。`"features"`（特徴量）/ `"target"`（目的変数）/ `"split"`（分割）/ `"model"`（学習済みモデル）のリスト。足りない位置に置くと ⚠ |
| `single` | パイプラインに 1 回だけ置ける（読込・分割など） |
| `replay` | 保存モデルでの予測時に、この手順をかけ直すか（選択・前処理・特徴量は既定で True。行の絞り込みのように学習時だけの処理は False） |

## 説明の書き方（学習用に大事）

`outputs`（実行すると結果タブに何が出るか、のリスト）は、実行前の結果タブに案内として出ます。
省略すると分類ごとの既定（列ごとの変換なら処理前後の比較一式）が出ます。

`summary`（一言）・`how`（手順）・`formula`（LaTeX の数式）・`when`（いつ使う）・`caution`（注意点）は、
画面の「解説」タブと「手法ライブラリ」に出ます。調べたことをここに書いておくと、ツールそのものが自分用の教科書になります。
