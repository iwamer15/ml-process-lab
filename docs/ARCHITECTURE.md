# ML Process Lab の構成（保守する人向け）

## フォルダ構成

```
backend/
├── server.py              # API サーバ（FastAPI）。画面からの呼び出し口はすべてここ
├── mlab/                  # コア（プラグインから import する部品）
│   ├── __init__.py        # プラグインが使う名前（Plugin, ColumnTransform, P, Frame …）
│   ├── frame.py           # Frame: パイプラインを流れるデータ（行＝ボクセル点 × 列＝特徴量）
│   ├── plugin.py          # プラグインの親クラス・分類・自動読み込み（ホットリロード）
│   ├── runner.py          # 実行エンジン（木を根から実行・つながりの点検・キャッシュ・リアルタイム通知・比較・3D・表）
│   ├── report.py          # 結果の表示データ（表・ヒストグラム・箱ひげ図…）を作る道具
│   ├── data.py            # STL・CSV の読み込み（CSV は .npy キャッシュ）、ボクセル格子
│   ├── dataset_spec.py    # 結果 CSV と STL の対応付け（surrogate-manager と共通のファイル）
│   ├── geometry.py        # 形状の計算（距離変換）
│   ├── featutil.py        # 特徴量プラグイン共通の結果表示
│   ├── recipes.py         # 既定のレシピ
│   ├── demo.py            # デモデータの生成
│   └── __main__.py        # CLI（python -m mlab run）
└── plugins/<分類>/*.py     # 手法（1 ファイル 1 手法）。_template_*.py はひな形

frontend/src/
├── App.tsx                # 画面の外枠（ヘッダー・ページ切り替え・進捗・ログ）
├── usePipeline.ts         # パイプラインの組み立て状態（木の編集・接続・複製・整列・元に戻す・つながりの点検・保存）
├── useRun.ts              # 実行の状態（WebSocket でリアルタイムに受け取る）
├── api.ts / types.ts      # API の呼び出しと型（server.py と対応）
├── constants.ts           # 表示用の定数（状態の記号と言葉・タブ・幅）
├── index.css              # 色・余白・文字の大きさ（明るい表示と暗い表示）
├── ui.module.css          # 画面で共通に使う部品（ボタン・入力欄・知らせ・折りたたみ・表）
├── pages/                 # PipelinePage（キャンバス＋右のドロワー）/ LibraryPage
└── components/            # Toast（下に出る知らせ・元に戻す）/ SaveRecipeDialog / Parts（設定の入力・解説・比較）/ Charts ほか
    ├── pipeline/          # PipelineCanvas（React Flow のキャンバス・追加メニュー）/ BranchCompare（枝の比較）/ StepDetail（ドロワーの中身）/ StepPreview / DemoBox
    ├── DataTable.tsx      # 「データ」タブ（処理前／後の表）
    ├── DatasetPanel.tsx   # データセットの組み立て（STL の個別指定・dataset.yml のルール）
    ├── Charts.tsx         # 結果のグラフ（report.py の種類ごとに描く）
    ├── FieldPanel.tsx / Cloud3D.tsx   # 3D 表示（処理前後の左右比較・カメラ連動）
    └── Parts.tsx          # 解説（数式）・設定フォーム・比較・コード表示
```

## データの流れ

```
データのフォルダ ──(dataset_spec.py)──▶ サンプル一覧（CSV・STL・条件）
      │
      ▼ 読込プラグイン
   Frame ─▶ 選択・前処理・特徴量・分析・分割 ─┬─▶ 標準化 A ─▶ 書き出し（dataset）     （線でつないだ木。枝ごとに実行）
                                              └─▶ 正規化 B ─▶ 書き出し（dataset_2）
             （各ステップは親の出力 Frame を入力にして新しい Frame を返す。runner.py が前後の Frame を持つので比較・3D・表ができる）
```

- パイプラインは木。各ステップの `parent` が入力元（読込は根で parent なし）。`runner.tree_order` が根から深さ優先でたどった順に実行する。
  `parent` を持たない古い形式（一本道の並び）は、並び順につないだものとして読む（`runner.normalize`・画面の `migrate`）。
  図の位置（`x`, `y`）は保存用で、実行には使わない。
- ある枝で失敗したら、その下流だけ止めてほかの枝は続ける（`Run._execute`）。
- つながりの点検は `runner.validate`（`/api/validate`）。枝ごとに上流をたどり、プラグインの `requires`（必要なもの: features / target / split / model）が
  上流で満たされるか、`single`（1 回だけ）の重複、分割より前の標準化・正規化・次元削減（リーク）、読込につながっていないノードを見る。
- 各ステップの結果は「上流の設定＋プラグインのファイル更新時刻」のハッシュでキャッシュする（runner.py）。
  設定を変えたステップの下流だけ計算し直す（枝を足しても、共通の上流やほかの枝は計算し直さない）。
- 選択・前処理・特徴量の手順は Frame に記録し（meta["replay"]。プラグインの `replay` で個別に外せる）、
  標準化・正規化・PCA の fit した値は Frame.transforms に記録する。書き出し（plugins/export/dataset.py）がこの 2 つを
  pipeline.json に書き、学習の端末で新しいデータに同じ処理をかけたり、予測値を元の単位に戻したりするのに使う。
- 外のファイルに書くステップは `cache_token`（出力ファイルの更新時刻）をキャッシュの鍵に入れ、書いたあとの状態で鍵を作り直す
  （同じ設定なら書き直さない・ファイルを消したら書き出し直す）。
- 学習・評価・予測の機能は外した（学習は別の端末で行う）。ローカルの `archive/training-2026-11-19/` と git の履歴に残っている。

## よくある変更と直す場所

| やりたいこと | 直す場所 |
|---|---|
| 手法を増やす | `backend/plugins/<分類>/` にファイルを追加（[PLUGIN_GUIDE.md](PLUGIN_GUIDE.md)） |
| 分類を増やす | `mlab/plugin.py` の `CATEGORIES`（＋ `CATEGORY_REQUIRES` / `CATEGORY_OUTPUTS`）、`frontend/src/index.css` の `--c-<分類>` の色 |
| つながりの点検のルール | `mlab/runner.py` の `validate` |
| キャンバスの操作・見た目 | `components/pipeline/PipelineCanvas.tsx`（React Flow）、自動整列は `usePipeline.ts` の `autoLayout` |
| 新しいグラフの種類 | `mlab/report.py` に作る関数、`components/Charts.tsx` の `Item` に描き方 |
| データの置き方・STL の探し方 | `mlab/dataset_spec.py`（**surrogate-manager の `backend/services/dataset_spec.py` にも同じ変更を入れる**） |
| 既定のパイプライン | `mlab/recipes.py` |
| API を増やす | `server.py` と `frontend/src/api.ts`・`types.ts` |

## 書き方の決まり

- 画面に出る文言・コメントは日本語。エラーは「何が起きたか・どうすればよいか」を書く。
- プラグインの `summary / how / formula / when / caution` は画面の解説になるので、学習用に丁寧に書く。
- データを書き換えるときは Frame を `copy()` してから新しい配列を代入する（元の Frame は前のステップの結果として残すため）。
- 大きな配列（形状の格子など）はメモリに残さない（8GB の PC で動かすため。`Sample.volume(keep=False)`）。
