"""列の役割を決める（目的変数の切り替え・特徴量の出し入れ）。"""

import numpy as np

from mlab import P, Plugin, rnd


class Columns(Plugin):
    name = "列の役割"
    category = "select"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "列ごとの役割（目的変数・特徴量・使わない）と統計の表",
        "変更した内容のまとめ",
    ]
    summary = "どの列を目的変数（予測したい値）にし、どの列を特徴量（手がかり）に使うかを切り替える。"
    how = ("・目的変数: CSV の他の列や特徴量の中から選び直せる（元の目的変数は「使わない列」に移る）\n"
           "・特徴量に加える: 「使わない列」（CSV の他の列など）を特徴量として使う\n"
           "・特徴量から外す: 作った特徴量のうち、学習に使わないものを外す")
    when = "冷却速度など別の列を予測したいとき。特徴量を減らして効き方を確かめたいとき（特徴量の重要度と合わせて）。"
    caution = "目的変数と一緒に計算された値（冷却速度と凝固時間など）を特徴量に入れると、答えを見ながら学習することになる（リーク）。"
    params = [
        P("target", "目的変数", "anycolumn", "", "空欄ならそのまま"),
        P("add_features", "特徴量に加える列", "anycolumns", [], "使わない列から選ぶ"),
        P("drop_features", "特徴量から外す列", "columns", [], "学習に使わない特徴量"),
    ]

    def run(self, frame, p, ctx):
        f = frame.copy()
        changes = []
        t = (p.get("target") or "").strip()
        if t and t != f.target_name:
            src = f.extra.pop(t, None)
            if src is None and t in f.cols:
                src = f.cols.pop(t)
            if src is None:
                raise ValueError(f"列 '{t}' がありません（使える列: {', '.join([*f.extra, *f.cols]) or 'なし'}）")
            if f.target is not None:
                f.extra[f.target_name] = f.target
            changes.append(f"目的変数: {f.target_name} → {t}")
            f.target, f.target_name = np.asarray(src, np.float32), t
        for c in p.get("add_features") or []:
            if c == f.target_name:
                raise ValueError(f"'{c}' は目的変数なので、特徴量には加えられません")
            if c in f.extra:
                f.set_col(c, f.extra.pop(c))
                changes.append(f"特徴量に加えた: {c}")
        for c in p.get("drop_features") or []:
            if c in f.cols:
                f.extra[c] = f.cols.pop(c)
                changes.append(f"特徴量から外した: {c}")
        r = ctx.report
        r.summary("目的変数", f.target_name if f.target is not None else "なし")
        r.summary("特徴量", f"{len(f.cols)} 列")
        r.summary("使わない列", f"{len(f.extra)} 列")
        rows = []
        sub = np.random.default_rng(0).choice(f.n, min(20000, f.n), replace=False)
        cols = ([(f.target_name, "目的変数", f.target)] if f.target is not None else []) + \
               [(c, "特徴量", v) for c, v in f.cols.items()] + [(c, "使わない", v) for c, v in f.extra.items()]
        for c, role, v in cols:
            v = np.asarray(v, np.float64)[sub]
            rows.append([c, role, rnd(v.min()), rnd(v.mean()), rnd(v.max())])
        r.table("列の役割", ["列", "役割", "最小", "平均", "最大"], rows)
        if changes:
            r.info("変更: " + " ／ ".join(changes))
        else:
            r.info("変更はありません（設定タブで目的変数や特徴量を選んでください）")
        if f.models or f.transforms:
            r.note("学習や標準化の後で列の役割を変えています。その後のステップで使われるのは変更後の列です")
        return f
