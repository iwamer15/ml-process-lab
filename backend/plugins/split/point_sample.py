"""学習点の抽出（surrogate-manager の学習パイプラインから移植）。"""

import numpy as np

from mlab import P, Plugin, SPLIT_NAMES


def choose(y, k, strategy, rng, hi_weight):
    n = len(y)
    if k >= n:
        return np.arange(n)
    if strategy == "stratified":
        # 目的変数の 10 分位ごとに同じ数ずつ（まれな高値・低値も拾う）
        edges = np.quantile(y, np.linspace(0, 1, 11))
        b = np.clip(np.searchsorted(edges, y, side="right") - 1, 0, 9)
        out = [rng.choice(np.flatnonzero(b == i), min(k // 10, int((b == i).sum())), replace=False) for i in range(10) if (b == i).any()]
        out = np.concatenate(out)
        if len(out) < k:
            rest = np.setdiff1d(np.arange(n), out)
            out = np.concatenate([out, rng.choice(rest, min(k - len(out), len(rest)), replace=False)])
        return np.sort(out)
    if strategy == "high":
        w = np.where(y >= np.quantile(y, 0.8), hi_weight, 1.0)
        return np.sort(rng.choice(n, k, replace=False, p=w / w.sum()))
    return np.sort(rng.choice(n, k, replace=False))


class PointSample(Plugin):
    name = "学習点の抽出"
    category = "split"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "区分ごとの使う点数 / 全点数",
        "目的変数の分布（全点 / 選んだ点）",
    ]
    single = True
    summary = "学習に使う点をサンプルごとに一部だけ選ぶ。精度評価は選ばなかった点も含めて全点で行う。"
    how = ("「分割」のあとに置く。学習サンプルからは学習点数、検証サンプルからは検証点数だけ選び、\n"
           "標準化・正規化の fit とモデルの学習は選んだ点だけで行う。\n"
           "・ランダム: そのまま無作為に選ぶ\n"
           "・層化: 目的変数を 10 段階に分け、各段階から同じ数ずつ選ぶ（まれな値も学習に入る）\n"
           "・高値重視: 上位 20% の点を選ばれやすくする（最終凝固部など、外したくない所を重視）")
    when = "100 万点 × 多数のサンプルで学習が重いとき。値の分布が偏っていて、まれな値を外したくないとき。"
    caution = "層化・高値重視は学習データの分布を実際と変えるので、平均的な誤差は少し悪くなることがある。評価は全点で行うので、それで判断する。"
    params = [P("n_train", "学習点数 / サンプル", "int", 20000, min=100),
              P("n_val", "検証点数 / サンプル", "int", 5000, min=0),
              P("strategy", "選び方", "select", "stratified",
                options=[["random", "ランダム"], ["stratified", "目的変数で層化"], ["high", "高い値を重視"]]),
              P("hi_weight", "上位20%の重み（高値重視のとき）", "number", 3.0, min=1),
              P("seed", "乱数シード", "int", 0)]

    def run(self, frame, p, ctx):
        if frame.split is None:
            raise ValueError("先に「学習・検証・テストに分割」を置いてください")
        rng = np.random.default_rng(int(p["seed"]))
        f = frame.copy()
        use = np.zeros(f.n, bool)
        y = f.target
        for s, idx in f.per_sample():
            k = int(f.split[idx[0]])
            if k == 2:
                continue
            n = int(p["n_train"] if k == 0 else p["n_val"])
            if n <= 0:
                continue
            pick = choose(y[idx], n, p["strategy"] if k == 0 else "random", rng, p["hi_weight"])
            use[idx[pick]] = True
        f.use = use
        r = ctx.report
        for k, name in SPLIT_NAMES.items():
            all_ = int((f.split == k).sum()); used = int((use & (f.split == k)).sum())
            r.summary(f"{name}の点", f"{used:,} / {all_:,}" if k != 2 else f"{all_:,}（評価のみ）")
        tr_all = f.rows_of(0, False)
        sub = rng.choice(tr_all, min(30000, len(tr_all)), replace=False)
        r.hist(f"目的変数 {f.target_name} の分布（学習サンプルの全点 / 選んだ点）",
               {"全点": y[sub], "選んだ点": y[f.rows_of(0)]}, f.target_name)
        r.info("このあとの標準化・正規化の fit と学習は選んだ点だけで行い、「精度評価」は全点で行います")
        return f
