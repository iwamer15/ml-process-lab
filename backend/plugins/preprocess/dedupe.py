"""重複座標の統合（surrogate-manager の学習パイプラインから移植）。"""

import numpy as np

from mlab import P, Plugin


class Dedupe(Plugin):
    name = "重複座標の統合"
    category = "preprocess"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "統合した点の数",
        "統合後の点数",
    ]
    summary = "同じボクセルに複数の点がある場合に、1 点へまとめる（平均・最大・先頭）。"
    how = "各点の座標をボクセル格子の番号に直し、同じ番号の点をまとめて、値を平均（または最大・先頭）にする。"
    when = "CAE の出力形式によって、境界のボクセルが重複して出力される場合。重複があると、その場所の重みが不自然に大きくなる。"
    caution = "格子の判定はピッチ（自動判定 or 読込で指定）に依存する。ピッチの判定が違うと、別の点まで統合してしまう。"
    params = [P("mode", "まとめ方", "select", "mean", options=[["mean", "平均"], ["max", "最大"], ["first", "先頭"]])]

    def run(self, frame, p, ctx):
        key = np.empty(frame.n, np.int64)
        for s, idx in frame.per_sample():
            g = s.grid()
            ijk = g.ijk[frame.rid[idx]].astype(np.int64)
            key[idx] = np.ravel_multi_index(ijk.T, g.shape) + (int(frame.sid[idx[0]]) << 40)
        order = np.argsort(key, kind="stable")
        ks = key[order]
        start = np.flatnonzero(np.r_[True, ks[1:] != ks[:-1]])
        n0, n1 = frame.n, len(start)
        r = ctx.report
        r.summary("入力の点", f"{n0:,}")
        r.summary("統合した点", f"{n0 - n1:,}")
        if n1 == n0:
            r.info("重複はありませんでした")
            return frame
        cnt = np.diff(np.r_[start, len(ks)])

        def agg(a):
            a = a[order]
            if p["mode"] == "first":
                return a[start]
            if p["mode"] == "max":
                return np.maximum.reduceat(a, start)
            return (np.add.reduceat(a.astype(np.float64), start) / cnt).astype(a.dtype)

        keep = np.zeros(n0, bool); keep[order[start]] = True
        f = frame.take(keep)
        # take は元の並び順で残すので、代表点の並びに合わせて値を入れ直す
        pos = np.argsort(order[start])
        f.cols = {k: agg(v)[pos] for k, v in frame.cols.items()}
        if frame.target is not None:
            f.target = agg(frame.target)[pos]
        r.summary("統合後の点", f"{n1:,}")
        return f
