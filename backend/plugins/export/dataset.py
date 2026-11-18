"""書き出し: 処理後のデータと処理の手順を、学習の端末で使うファイルに書き出す。

出力（フォルダ data/exports/<名前>/。出力先は変えられる）:
  data.npz        … X（行 × 特徴量）・y（目的変数）・split（0 学習 / 1 検証 / 2 テスト）・sample・xyz など。numpy で読む
  data.csv        … 同じ内容の表（形式で「CSV」「両方」を選んだとき。大きいので注意）
  train.npz など   … 「区分ごとに分ける」を選んだとき
  pipeline.json   … 読込の設定・処理の手順・fit で求めた値（平均・標準偏差など）・列名。
                    新しいデータに同じ処理をかけたり、予測値を元の単位に戻したりするのに使う
  使い方.md        … 上のファイルの読み方（Python の例）
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

import numpy as np

from mlab import P, Plugin, SPLIT_NAMES
from mlab.data import EXPORTS_DIR
from mlab.report import rnd

SPLIT_KEYS = {0: "train", 1: "val", 2: "test"}


def _safe(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|\s]+', "_", name).strip("_") or "dataset"


def _jsonable(o):
    """fit で求めた値などを JSON にできる形へ（numpy の配列・数・入れ子の dict/list）。"""
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, (np.floating, np.integer, np.bool_)):
        return o.item()
    if isinstance(o, dict):
        return {str(k): _jsonable(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_jsonable(v) for v in o]
    if isinstance(o, (str, int, float, bool)) or o is None:
        return o
    return repr(o)


def _transform_record(t) -> dict:
    """適用済みの変換（標準化・正規化・PCA）の記録。"""
    if hasattr(t, "plugin"):   # 列ごとの変換（ColumnTransform）
        return {"kind": "column", "key": t.plugin.key, "name": t.name, "params": _jsonable(t.p),
                "columns": _jsonable(t.states), "on_target": bool(t.on_target), "target_state": _jsonable(t.target_state)}
    return {"kind": "other", "name": getattr(t, "name", type(t).__name__),
            "state": _jsonable({k: v for k, v in vars(t).items() if not k.startswith("_")})}


def _dir_size(files: list[Path]) -> str:
    n = sum(f.stat().st_size for f in files if f.exists())
    return f"{n / 1e6:,.1f} MB" if n >= 1e5 else f"{n / 1e3:,.1f} KB"


USAGE = """# 書き出したデータの使い方

`{name}` … ML Process Lab で {created} に書き出したデータ。

## ファイル
| ファイル | 中身 |
|---|---|
| data.npz | `X`（{n:,} 行 × {d} 列の特徴量）、`y`（目的変数 `{target}`）、`split`（0 学習 / 1 検証 / 2 テスト / -1 区分なし）、`sample`（サンプル番号）、`sample_names`、`xyz`（座標）、`feature_names`{use_note} |
| pipeline.json | 読込の設定・処理の手順・fit で求めた値（平均・標準偏差など）・列名 |
{extra_rows}
## Python での読み方

```python
import json, numpy as np
d = np.load("data.npz", allow_pickle=False)
X, y, split = d["X"], d["y"], d["split"]
names = list(d["feature_names"])
X_train, y_train = X[split == 0], y[split == 0]
X_val,   y_val   = X[split == 1], y[split == 1]
X_test,  y_test  = X[split == 2], y[split == 2]
pipe = json.load(open("pipeline.json", encoding="utf-8"))
```

## 目的変数を変換している場合
{target_note}

## 新しい形状を予測するとき
pipeline.json の `steps`（読込のあとにかけた処理と設定）と `transforms`（学習データで fit した値）を、
同じ順番で新しいデータにかけてからモデルに入れる。fit し直さず、ここに書かれた値をそのまま使うこと。
"""


class ExportDataset(Plugin):
    name = "学習用に書き出す"
    category = "export"
    modifies = False
    summary = "ここまで処理したデータ（特徴量・目的変数・区分）と、処理の手順・fit で求めた値を、学習の端末で読めるファイルに書き出す。"
    how = ("1. このステップに入ってきたデータを、X（特徴量）・y（目的変数）・split（区分）に分けて npz（と CSV）に保存\n"
           "2. 読込の設定・前処理と特徴量の手順・標準化/正規化で fit した値（平均・標準偏差など）を pipeline.json に保存\n"
           "3. 学習の端末での読み方を 使い方.md に書く\n"
           "枝ごとに置けば、処理の違うデータを別々の名前で書き出せる")
    when = "前処理・特徴量・分割・標準化/正規化まで確かめたあと、学習の端末にデータを渡すとき。"
    caution = ("行数 × 列数が多いと CSV は非常に大きくなる（100 万点 × 50 サンプル × 10 列で数 GB）。普段は npz を使う。\n"
               "「学習点の抽出」を使った場合、use 列（学習に使う点）も一緒に書き出す。全点が要らなければ「学習点だけ」を選ぶ。")
    params = [
        P("name", "名前（フォルダ名）", "text", "dataset", "data/exports/<名前>/ に書き出す。枝ごとに名前を変えると上書きしない"),
        P("format", "形式", "select", "npz", options=[["npz", "npz（numpy・小さく速い）"], ["csv", "CSV（表計算ソフトで開ける・大きい）"], ["both", "両方"]]),
        P("split_files", "区分ごとにファイルを分ける", "bool", False, "train / val / test を別のファイルにする"),
        P("rows", "書き出す行", "select", "all", options=[["all", "すべての点"], ["use", "「学習点の抽出」で選んだ点だけ（学習の区分）＋検証・テストは全点"]]),
        P("extra", "使わない列も入れる", "bool", False, "特徴量にしていない CSV の列も、参考として一緒に書き出す"),
        P("out_dir", "出力先（空欄で data/exports）", "path", "", "別の場所に出すときのフォルダ"),
    ]

    def cache_token(self, p: dict):
        # 出力のファイルを消したり書き換えたりしたら、キャッシュを使わずに書き出し直す
        d = self._dir(p)
        f = d / "pipeline.json"
        return f.stat().st_mtime if f.exists() else None

    def _dir(self, p: dict) -> Path:
        base = Path(p.get("out_dir") or EXPORTS_DIR).expanduser()
        return base / _safe(str(p.get("name") or "dataset"))

    def run(self, frame, p, ctx):
        r = ctx.report
        f = frame
        if f.target is None:
            raise ValueError("目的変数がありません（読込の「目的変数の列」か「列の役割」で決めてください）")
        names = f.names
        if not names:
            raise ValueError("特徴量が 1 列もありません（「特徴量」のステップを上流に置いてください）")

        # 書き出す行
        rows = np.arange(f.n)
        if p["rows"] == "use" and f.use is not None:
            keep = f.use.copy() if f.split is None else (f.use | (f.split != 0))
            rows = np.flatnonzero(keep)
        split = f.split[rows].astype(np.int8) if f.split is not None else np.full(len(rows), -1, np.int8)

        out = self._dir(p)
        out.mkdir(parents=True, exist_ok=True)
        ctx.progress(0.05, "データをまとめています")
        X = f.X(names, rows)
        y = f.target[rows].astype(np.float32)
        arrays = {
            "X": X, "y": y, "split": split, "sample": f.sid[rows].astype(np.int32),
            "sample_names": np.array(f.sample_names()), "xyz": f.xyz[rows].astype(np.float32),
            "feature_names": np.array(names), "target_name": np.array(f.target_name),
        }
        if f.use is not None:
            arrays["use"] = f.use[rows]
        extra = list(f.extra) if p["extra"] else []
        if extra:
            arrays["extra"] = np.column_stack([f.extra[c][rows] for c in extra]).astype(np.float32)
            arrays["extra_names"] = np.array(extra)

        files: list[Path] = []
        parts = [("data", np.ones(len(rows), bool))]
        if p["split_files"] and f.split is not None:
            parts = [(SPLIT_KEYS[k], split == k) for k in (0, 1, 2) if (split == k).any()]
        for i, (stem, m) in enumerate(parts):
            ctx.check()
            sub = {k: (v[m] if v.ndim and len(v) == len(rows) else v) for k, v in arrays.items()}
            if p["format"] in ("npz", "both"):
                path = out / f"{stem}.npz"
                np.savez_compressed(path, **sub)
                files.append(path)
            if p["format"] in ("csv", "both"):
                ctx.progress(0.1 + 0.8 * i / len(parts), f"{stem}.csv を書いています")
                files.append(self._csv(out / f"{stem}.csv", f, rows[m], names, extra))
            ctx.progress(0.1 + 0.8 * (i + 1) / len(parts))

        # 処理の手順と fit した値
        src = f.meta.get("source") or {}
        created = time.strftime("%Y-%m-%d %H:%M:%S")
        target_tf = [t for t in f.transforms if getattr(t, "on_target", False)]
        info = {
            "version": 1, "created": created, "tool": "ML Process Lab",
            "source": _jsonable({"key": src.get("key"), "params": src.get("params")}),
            "steps": [{"key": k, "params": _jsonable(pp)} for k, pp in f.meta.get("replay", [])],
            "transforms": [_transform_record(t) for t in f.transforms],
            "features": names, "target": f.target_name, "target_transformed": bool(target_tf),
            "extra": extra, "rows": int(len(rows)),
            "samples": f.sample_names(),
            "split_names": {str(k): v for k, v in SPLIT_NAMES.items()},
            "split_counts": {SPLIT_KEYS.get(int(k), "none"): int((split == k).sum()) for k in np.unique(split)},
            "split_samples": {SPLIT_KEYS[k]: sorted({f.sample_names()[int(i)] for i in np.unique(f.sid[rows][split == k])})
                              for k in (0, 1, 2) if (split == k).any()},
        }
        pj = out / "pipeline.json"
        pj.write_text(json.dumps(info, ensure_ascii=False, indent=1), "utf-8")
        files.append(pj)
        extra_rows = "".join(f"| {x.name} | {'区分ごとの npz' if x.suffix == '.npz' else '表（1 行目が列名）'} |\n"
                             for x in files if x.name not in ("data.npz", "pipeline.json"))
        target_note = ("目的変数に変換（" + "・".join(t.name for t in target_tf) + "）をかけています。"
                       "モデルの予測値は pipeline.json の transforms（on_target が true のもの）を逆順にかけ戻して元の単位にする。"
                       if target_tf else "目的変数は変換していません（元の単位のまま）。")
        (out / "使い方.md").write_text(USAGE.format(
            name=out.name, created=created, n=len(rows), d=len(names), target=f.target_name,
            use_note="、`use`（学習点の抽出で選んだ点）" if "use" in arrays else "",
            extra_rows=extra_rows, target_note=target_note), "utf-8")
        files.append(out / "使い方.md")

        # ── 結果の表示 ──
        r.summary("出力先", str(out))
        r.summary("行 × 列", f"{len(rows):,} × {len(names)}（＋目的変数）")
        r.summary("大きさ", _dir_size(files))
        r.table("書き出したファイル", ["ファイル", "大きさ"], [[x.name, _dir_size([x])] for x in files])
        r.table("区分ごとの行数", ["区分", "行数", "サンプル"],
                [[SPLIT_NAMES.get(int(k), "区分なし"), int((split == k).sum()),
                  len(np.unique(f.sid[rows][split == k]))] for k in np.unique(split)])
        r.table("列", ["列", "役割", "最小", "平均", "最大"],
                [[c, "特徴量", rnd(X[:, i].min()), rnd(X[:, i].mean()), rnd(X[:, i].max())] for i, c in enumerate(names)]
                + [[f.target_name, "目的変数" + ("（変換済み）" if target_tf else ""), rnd(y.min()), rnd(y.mean()), rnd(y.max())]])
        r.table("処理の手順（pipeline.json に記録）", ["#", "処理", "種類"],
                [[i + 1, k, "手順"] for i, (k, _) in enumerate(f.meta.get("replay", []))]
                + [[len(f.meta.get("replay", [])) + i + 1, t.name, "fit した変換"] for i, t in enumerate(f.transforms)])
        if f.split is None:
            r.note("分割していないので、split はすべて -1（区分なし）です。学習の端末で分けるか、上流に「分割」を置いてください")
        if target_tf:
            r.info("目的変数を変換しています。学習したモデルの予測値は pipeline.json の値で元の単位に戻してください（使い方.md に記載）")
        r.info("学習の端末へは、このフォルダごとコピーしてください。読み方は 使い方.md にあります")
        return None

    @staticmethod
    def _csv(path: Path, f, rows: np.ndarray, names: list[str], extra: list[str]) -> Path:
        """CSV に書く。行が多くてもメモリが足りるよう、20 万行ずつ追記する。"""
        import pandas as pd
        snames = np.array(f.sample_names())
        split_lbl = np.array(["train", "val", "test"])
        step = 200_000
        for a in range(0, len(rows), step):
            r = rows[a:a + step]
            df = pd.DataFrame({"sample": snames[f.sid[r]]})
            df["split"] = split_lbl[f.split[r]] if f.split is not None else ""
            if f.use is not None:
                df["use"] = f.use[r].astype(np.int8)
            for i, c in enumerate("xyz"):
                df[c] = f.xyz[r, i]
            for c in names:
                df[c] = f.cols[c][r]
            df[f.target_name] = f.target[r]
            for c in extra:
                df[f"extra:{c}"] = f.extra[c][r]
            df.to_csv(path, mode="w" if a == 0 else "a", header=a == 0, index=False, float_format="%.6g", encoding="utf-8")
        return path
