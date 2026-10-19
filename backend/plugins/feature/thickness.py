import numpy as np
from scipy import ndimage

from mlab import P, Plugin
from mlab.featutil import feature_report

from mlab.geometry import edt


class Thickness(Plugin):
    name = "局所肉厚"
    category = "feature"
    summary = "周囲（半径 r）で最も深い点の深さ ×2 ≒ その部位の肉厚。厚い部分ほど遅く固まる。"
    how = "内部深さ D の格子に「最大値フィルタ」（半径 r の範囲の最大）をかけて 2 倍する。平均にすると周囲をぼかした深さになる。"
    formula = r"T_r(\mathbf{p})=2\max_{\lVert\mathbf{q}-\mathbf{p}\rVert\le r}D(\mathbf{q})"
    when = "肉厚の違いで固まり方が変わる量（凝固時間・引け巣など）を予測するとき。"
    caution = "r が小さすぎると内部深さとほぼ同じ、大きすぎると隣の厚肉部の影響を受ける。複数の r を並べて相関を見比べるとよい。"
    params = [P("radii", "半径 r [mm]（カンマ区切り）", "text", "10, 25"),
              P("kind", "集計", "select", "max", options=[["max", "最大（肉厚）"], ["mean", "平均（ぼかし）"]])]

    def run(self, frame, p, ctx):
        f = frame.copy(); names = []
        for r_ in [float(v) for v in p["radii"].replace("、", ",").split(",") if v.strip()]:
            def fn(s, r_=r_):
                g = s.grid(); e = s.volume("edt", edt)
                if p["kind"] == "max":
                    size = [2 * max(1, int(round(r_ / q))) + 1 for q in g.pitch]
                    return ndimage.maximum_filter(e, size=size) * 2
                sig = [r_ / q / 2 for q in g.pitch]
                occ = g.occupancy().astype(np.float32)
                return ndimage.gaussian_filter(e, sig) / np.maximum(ndimage.gaussian_filter(occ, sig), 1e-6)
            name = f"thick_r{r_:g}" if p["kind"] == "max" else f"depth_mean_r{r_:g}"
            f.set_col(name, f.gather_volume(f"{name}", fn)); names.append(name)
        feature_report(f, ctx, names)
        return f
