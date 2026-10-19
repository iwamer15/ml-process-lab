import numpy as np

from mlab import P, Plugin
from mlab.featutil import feature_report


class Conditions(Plugin):
    name = "鋳造条件"
    category = "feature"
    summary = "conditions.csv の値（注湯温度・金型温度など）を、そのサンプルの全点に付ける。"
    how = "サンプルごとに 1 つの値を、全ボクセルに同じ値として並べる。"
    when = "条件を変えた複数の解析から、条件と結果の関係を学ばせたいとき（サロゲートの主目的）。"
    caution = "条件の組み合わせの数（サンプル数）が少ないと、条件の効果は学べない。学習した範囲の外は当たらない（外挿に弱い）。"
    params = [P("keys", "使う条件（カンマ区切り、空欄で全部）", "text", "")]

    def run(self, frame, p, ctx):
        keys = [k.strip() for k in p["keys"].split(",") if k.strip()] or sorted({k for s in frame.samples for k in s.cond})
        if not keys:
            raise ValueError("鋳造条件（conditions.csv）がありません")
        f = frame.copy()
        for k in keys:
            v = np.zeros(f.n, np.float32)
            for s, idx in f.per_sample():
                if k not in s.cond:
                    raise ValueError(f"{s.name}: 条件 '{k}' がありません")
                v[idx] = s.cond[k]
            f.set_col(f"cond_{k}", v)
        ctx.report.table("サンプルごとの条件", ["サンプル"] + keys, [[s.name] + [s.cond.get(k) for k in keys] for s in f.samples])
        feature_report(f, ctx, [f"cond_{k}" for k in keys])
        return f
