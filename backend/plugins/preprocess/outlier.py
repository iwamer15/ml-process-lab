"""外れ値の処理。"""

import numpy as np

from mlab import P, Plugin, rnd


class Outlier(Plugin):
    name = "外れ値の処理"
    category = "preprocess"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "処理した点の数と割合",
        "閾値の表（サンプルごと / 全体）",
        "目的変数の分布（処理前 / 処理後）",
        "箱ひげ図（処理前 / 処理後）",
    ]
    needs_target = True   # 予測・全点評価のときは飛ばす（正解の値をいじらないため）
    summary = "目的変数の極端な値を、除外するかクリップ（上限・下限に丸める）する。"
    how = ("閾値（下限・上限）を決め、その外側の値を処理する。\n"
           "・パーセンタイル: 下から 0.1% / 上から 0.1% などを閾値にする\n"
           "・IQR: 四分位範囲 IQR = Q3 − Q1 として、Q1 − k·IQR 〜 Q3 + k·IQR の外を外れ値とする\n"
           "・範囲指定: 物理的にありえない値を直接指定する")
    formula = r"\text{IQR}=Q_3-Q_1,\quad [\,Q_1-k\cdot\text{IQR},\ Q_3+k\cdot\text{IQR}\,]"
    when = "解析のエラーや境界の特異点で、ありえない値が混ざっているとき。外れ値は二乗誤差を大きく引っ張る。"
    caution = "本当に重要な極端値（最終凝固部の長い凝固時間など）まで消さないよう、分布を見てから決める。"
    params = [
        P("method", "判定方法", "select", "percentile",
          options=[["percentile", "パーセンタイル"], ["iqr", "IQR（四分位範囲）"], ["range", "範囲指定"]]),
        P("lo", "下限（% または 値）", "number", 0.1),
        P("hi", "上限（% または 値）", "number", 99.9),
        P("k", "IQR の倍率 k", "number", 3.0),
        P("action", "処理", "select", "clip", options=[["clip", "クリップ（丸める）"], ["remove", "除外"]]),
        P("per_sample", "サンプルごとに閾値を決める", "bool", False),
    ]

    def _thr(self, y, p):
        if p["method"] == "percentile":
            return np.percentile(y, [p["lo"], p["hi"]])
        if p["method"] == "iqr":
            q1, q3 = np.percentile(y, [25, 75])
            return q1 - p["k"] * (q3 - q1), q3 + p["k"] * (q3 - q1)
        return p["lo"], p["hi"]

    def run(self, frame, p, ctx):
        y = frame.target.astype(np.float64)
        lo = np.empty(frame.n); hi = np.empty(frame.n)
        rows = []
        groups = list(frame.per_sample()) if p["per_sample"] else [(None, np.arange(frame.n))]
        for s, idx in groups:
            a, b = self._thr(y[idx], p)
            lo[idx], hi[idx] = a, b
            nb = int(((y[idx] < a) | (y[idx] > b)).sum())
            rows.append([s.name if s else "全体", rnd(a), rnd(b), nb])
        bad = (y < lo) | (y > hi)
        if p["action"] == "clip":
            f = frame.copy(); f.target = np.clip(y, lo, hi).astype(np.float32)
        else:
            f = frame.take(~bad)
        r = ctx.report
        r.summary("処理した点", f"{int(bad.sum()):,}（{bad.mean() * 100:.3f} %）")
        r.summary("処理", "クリップ" if p["action"] == "clip" else "除外")
        r.table("閾値", ["対象", "下限", "上限", "外れ値の数"], rows)
        r.hist_pair(f"{frame.target_name} の分布", frame.target, f.target)
        r.box("箱ひげ図（処理前 / 後）", {"処理前": frame.target, "処理後": f.target})
        return f
