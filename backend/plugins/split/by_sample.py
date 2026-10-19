import numpy as np

from mlab import P, Plugin, SPLIT_NAMES


class Split(Plugin):
    name = "学習・検証・テストに分割"
    category = "split"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "学習・検証・テストの点数",
        "サンプルの割り当て表",
        "3D タブで区分を色分け表示",
    ]
    single = True
    summary = "データを 学習（モデルを作る）・検証（設定を選ぶ）・テスト（最後の確認）に分ける。"
    how = ("・サンプル単位: サンプル（形状・条件）ごとにまとめて振り分ける。未知の形状・条件への当たり具合が分かる\n"
           "・点単位: 点をばらばらに振り分ける。同じ形状の隣の点が学習とテストの両方に入るので、精度が良く見えすぎる（比較用）")
    when = "標準化・正規化・学習より前に置く（変換のパラメータを学習データだけで決めるため）。"
    caution = "サンプル数が少ないとテストの結果がサンプルの選び方で大きく変わる。乱数シードを変えて何回か確かめる。"
    params = [P("mode", "分け方", "select", "sample", options=[["sample", "サンプル単位（推奨）"], ["point", "点単位（精度が甘くなる例）"]]),
              P("val", "検証の割合", "number", 0.15, min=0, max=0.8, step=0.05),
              P("test", "テストの割合", "number", 0.15, min=0, max=0.8, step=0.05),
              P("seed", "乱数シード", "int", 0),
              P("test_names", "テストにするサンプル名（指定するとこちら優先）", "text", "")]

    def run(self, frame, p, ctx):
        rng = np.random.default_rng(int(p["seed"]))
        f = frame.copy()
        names = f.sample_names()
        if p["mode"] == "point":
            u = rng.random(f.n)
            f.split = np.where(u < p["test"], 2, np.where(u < p["test"] + p["val"], 1, 0)).astype(np.int8)
            ctx.report.note("点単位の分割です。隣り合う点は値がほぼ同じなので、テストの精度が実際より良く見えます（サンプル単位と比べてみてください）")
        else:
            fixed = [s.strip() for s in p["test_names"].split(",") if s.strip()]
            n = len(names)
            order = rng.permutation(n)
            nt = int(round(n * p["test"])); nv = int(round(n * p["val"]))
            if n >= 3:
                nt = max(nt, 1 if p["test"] > 0 else 0); nv = max(nv, 1 if p["val"] > 0 else 0)
            while nt + nv >= n and (nt or nv):
                if nt >= nv and nt: nt -= 1
                else: nv -= 1
            lab = np.zeros(n, np.int8)
            if fixed:
                rest = [i for i in order if names[i] not in fixed]
                for i, nm in enumerate(names):
                    if nm in fixed: lab[i] = 2
                for k, i in enumerate(rest[:nv]): lab[i] = 1
            else:
                for rank, i in enumerate(order):
                    lab[i] = 2 if rank < nt else 1 if rank < nt + nv else 0
            f.split = lab[f.sid]
        r = ctx.report
        cnt = {k: int((f.split == k).sum()) for k in SPLIT_NAMES}
        for k, v in SPLIT_NAMES.items():
            r.summary(f"{v}の点", f"{cnt[k]:,}")
        r.bar("点数", {SPLIT_NAMES[k]: cnt[k] for k in SPLIT_NAMES}, sort=False)
        if p["mode"] == "sample":
            r.table("サンプルの割り当て", ["サンプル", "区分", "点数"],
                    [[nm, SPLIT_NAMES[int(f.split[f.sid == i][0])] if (f.sid == i).any() else "—", int((f.sid == i).sum())]
                     for i, nm in enumerate(names)])
        if cnt[0] == 0:
            raise ValueError("学習データが 0 です")
        r.info("3D 表示で「区分」を選ぶと、どの点がどこに入ったか色で見られます")
        return f
