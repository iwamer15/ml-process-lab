"""行の絞り込み（条件に合う点だけを残す）。"""

import numpy as np

from mlab import P, Plugin, SPLIT_NAMES

OPS = [["between", "範囲内（下限〜上限）"], ["ge", "下限以上"], ["le", "上限以下"],
       ["top", "大きい方から 〇%"], ["bottom", "小さい方から 〇%"]]


class Rows(Plugin):
    name = "行の絞り込み"
    category = "select"
    replay = False    # 書き出す「処理の手順」には入れない（新しいデータは全点に処理をかけるため）
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "絞り込み前後の行数",
        "サンプル別の残った行数",
        "条件に使った列の分布（絞り込み前 / 後）",
    ]
    summary = "条件に合う点（行）だけを残す。列の値の範囲・上位〇%・サンプル・区分で絞れる。"
    how = ("条件を 1 つ決めて、合う行だけを残す（「除外する」にすると、合う行を取り除く）。\n"
           "複数の条件で絞るときは、このステップを続けて並べる。\n"
           "例: z ≦ 10mm だけ（底面付近）、凝固時間の大きい方から 10%（最終凝固部）、特定のサンプルだけ")
    when = "一部の領域だけを分析・学習したいとき。外れたサンプルを外したいとき。最終凝固部など、気になる部分を詳しく見たいとき。"
    caution = "学習の前に絞ると、絞った範囲のデータしか学習しない。保存したモデルでの予測では絞り込みはかけない（全点を予測する）。"
    params = [
        P("column", "条件に使う列（空欄で列の条件なし）", "anycolumn", ""),
        P("op", "条件", "select", "between", options=OPS),
        P("lo", "下限 / 割合 %", "number", 0.0, "「〇%」の条件では割合として使う"),
        P("hi", "上限", "number", 0.0),
        P("samples", "サンプル（名前の一部、カンマ区切り。空欄で全部）", "text", ""),
        P("splits", "区分（分割の後だけ。空で全部）", "multiselect", [], options=[["train", "学習"], ["val", "検証"], ["test", "テスト"]]),
        P("invert", "条件に合う行を除外する", "bool", False),
    ]

    def _values(self, f, col):
        if col in ("x", "y", "z"):
            return f.xyz[:, "xyz".index(col)].astype(np.float64)
        if col == f.target_name and f.target is not None:
            return f.target.astype(np.float64)
        if col in f.cols:
            return f.cols[col].astype(np.float64)
        if col in f.extra:
            return f.extra[col].astype(np.float64)
        raise ValueError(f"列 '{col}' がありません")

    def run(self, frame, p, ctx):
        keep = np.ones(frame.n, bool)
        col = (p.get("column") or "").strip()
        v = None
        if col:
            v = self._values(frame, col)
            op, lo, hi = p["op"], float(p["lo"]), float(p["hi"])
            if op == "between":
                keep &= (v >= lo) & (v <= hi)
            elif op == "ge":
                keep &= v >= lo
            elif op == "le":
                keep &= v <= hi
            elif op in ("top", "bottom"):
                q = np.percentile(v, 100 - lo if op == "top" else lo)
                keep &= (v >= q) if op == "top" else (v <= q)
        names = [x.strip() for x in (p.get("samples") or "").split(",") if x.strip()]
        if names:
            hit = np.array([any(n in s for n in names) for s in frame.sample_names()])
            keep &= hit[frame.sid]
        if p.get("splits"):
            if frame.split is None:
                raise ValueError("区分で絞るには、この前に「分割」が必要です")
            want = [k for k, n in {"train": 0, "val": 1, "test": 2}.items() if k in p["splits"]]
            keep &= np.isin(frame.split, [{"train": 0, "val": 1, "test": 2}[k] for k in want])
        if p.get("invert"):
            keep = ~keep
        if not keep.any():
            raise ValueError("条件に合う行がありません（条件を見直してください）")
        f = frame.take(keep)
        r = ctx.report
        r.summary("絞り込み前", f"{frame.n:,} 行")
        r.summary("絞り込み後", f"{f.n:,} 行（{f.n / frame.n * 100:.1f} %）")
        rows = []
        for i, nm in enumerate(frame.sample_names()):
            a = int((frame.sid == i).sum()); b = int((f.sid == i).sum())
            rows.append([nm, a, b])
        r.table("サンプル別の行数", ["サンプル", "前", "後"], rows)
        if v is not None:
            r.hist_pair(f"{col} の分布", v, v[keep])
            r.summary("条件", f"{col}: {dict(OPS)[p['op']]}" + ("（除外）" if p.get("invert") else ""))
        if f.split is not None:
            r.bar("区分ごとの行数（後）", {SPLIT_NAMES[k]: int((f.split == k).sum()) for k in SPLIT_NAMES}, sort=False)
        return f
