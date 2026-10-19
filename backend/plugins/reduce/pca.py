import numpy as np

from mlab import P, Plugin


class _AppliedPCA:
    on_target = False
    name = "PCA"

    def __init__(self, names, mean, comps, out_names):
        self.names, self.mean, self.comps, self.out_names = names, mean, comps, out_names

    def apply(self, frame):
        f = frame.copy()
        Z = (f.X(self.names) - self.mean) @ self.comps.T
        for n in self.names:
            f.cols.pop(n, None)
        for i, n in enumerate(self.out_names):
            f.set_col(n, Z[:, i])
        return f


class PCA(Plugin):
    name = "主成分分析（PCA）"
    category = "reduce"
    summary = "たくさんの特徴量を、ばらつきの大きい方向（主成分）の順に並べ直し、少ない列にまとめる。"
    how = ("1. 学習データの共分散行列を作り、固有ベクトル（主成分の向き）と固有値（その向きのばらつき）を求める\n"
           "2. ばらつきの大きい順に k 個の向きを選び、各点をその向きに射影した値を新しい列にする\n"
           "「寄与率」= その主成分が全体のばらつきの何 % を説明するか")
    formula = r"\Sigma=\frac{1}{n}X_c^\top X_c,\quad \Sigma\mathbf{v}_j=\lambda_j\mathbf{v}_j,\quad z_j=X_c\mathbf{v}_j"
    when = "特徴量が多く似た列が多いとき（相関行列で確認）。観察のみで使うと、データの構造（どの列が一緒に動くか）を見られる。"
    caution = "単位の違う列をそのまま入れると、数値の大きい列が主成分を独占する → 先に標準化する。主成分は人間に意味が分かりにくい。"
    params = [P("mode", "使い方", "select", "observe", options=[["observe", "観察のみ（データは変えない）"], ["replace", "特徴量を主成分に置き換える"]]),
              P("k", "残す主成分の数", "int", 3, min=1),
              P("n", "計算に使う点数", "int", 50000, min=1000)]

    def run(self, frame, p, ctx):
        names = frame.names
        rows, _ = frame.fit_rows()
        rng = np.random.default_rng(0)
        rows = rows[rng.choice(len(rows), min(int(p["n"]), len(rows)), replace=False)]
        X = frame.X(names, rows).astype(np.float64)
        mean = X.mean(0)
        Xc = X - mean
        C = Xc.T @ Xc / len(Xc)
        lam, V = np.linalg.eigh(C)
        order = np.argsort(lam)[::-1]
        lam, V = np.clip(lam[order], 0, None), V[:, order]
        ratio = lam / (lam.sum() or 1)
        k = min(int(p["k"]), len(names))
        r = ctx.report
        pcs = [f"PC{i + 1}" for i in range(len(names))]
        r.bar("寄与率（各主成分が説明するばらつきの割合）", {pcs[i]: ratio[i] for i in range(len(names))}, sort=False)
        r.line("累積寄与率", list(range(1, len(names) + 1)), {"累積寄与率": np.cumsum(ratio).tolist()}, "主成分の数", "割合")
        r.heatmap("主成分の中身（各列の重み・負荷量）", V[:, :min(len(names), 8)].T, names, pcs[:8], diverging=True)
        Z = Xc @ V[:, :max(2, k)]
        pts = {pcs[i]: Z[:, i] for i in range(min(Z.shape[1], 4))}
        if frame.target is not None:
            pts[frame.target_name] = frame.target[rows]
        r.points("主成分の散布図（色 = 目的変数）", pts, color=frame.target_name if frame.target is not None else None)
        r.summary(f"PC1〜PC{k} の累積寄与率", f"{np.cumsum(ratio)[k - 1] * 100:.1f} %")
        r.summary("元の特徴量", f"{len(names)} 列")
        stds = X.std(0)
        if stds.max() > 50 * max(stds.min(), 1e-12):
            r.note("列ごとのばらつきの大きさが大きく違います。PCA の前に「標準化」を置かないと、値の大きい列が主成分を独占します")
        if p["mode"] == "observe":
            r.info("観察のみ: データは変えていません")
            return frame
        f = frame.copy()
        tf = _AppliedPCA(names, mean.astype(np.float32), V[:, :k].T.astype(np.float32), pcs[:k])
        f = tf.apply(f)
        f.transforms.append(tf)
        r.summary("置き換え後の特徴量", ", ".join(pcs[:k]))
        return f
