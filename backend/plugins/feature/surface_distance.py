import numpy as np
from scipy.spatial import cKDTree

from mlab import P, Plugin
from mlab.featutil import feature_report


def surface_points(tris, spacing, cap=3_000_000):
    a, b, c = (tris[:, i].astype(np.float64) for i in range(3))
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    k = np.ceil(area / spacing ** 2).astype(np.int64)
    if k.sum() > cap:
        k = np.ceil(k * cap / k.sum()).astype(np.int64)
    k = np.maximum(k, 1)
    rep = np.repeat(np.arange(len(tris)), k)
    rng = np.random.default_rng(0)
    u, v = rng.random(len(rep)), rng.random(len(rep))
    fl = u + v > 1
    u[fl], v[fl] = 1 - u[fl], 1 - v[fl]
    return np.concatenate([a[rep] + u[:, None] * (b - a)[rep] + v[:, None] * (c - a)[rep], a, b, c])


class SurfaceDistance(Plugin):
    name = "表面距離（STL）"
    category = "feature"
    summary = "STL の表面から各ボクセルまでの最短距離 [mm]。表面に近いほど早く冷える。"
    how = "STL の三角形の上に細かく点をばらまき、各ボクセルから一番近い点までの距離を k-d 木で求める。"
    formula = r"d(\mathbf{p})=\min_{\mathbf{s}\in\text{表面}}\lVert\mathbf{p}-\mathbf{s}\rVert"
    when = "凝固時間・温度など、表面からの熱の逃げ方に関係する量を予測するとき（Chvorinov 則の基本量）。"
    caution = "STL とボクセルの位置がずれていると意味がなくなる（「STL の位置合わせ確認」を先に）。"
    params = [P("spacing", "表面の点の間隔 [mm]", "number", 0, "0 でボクセルピッチの半分", min=0)]

    def run(self, frame, p, ctx):
        f = frame.copy(); v = np.zeros(f.n, np.float32)
        groups = list(f.per_sample())
        for i, (s, idx) in enumerate(groups):
            ctx.check()
            if s.stl is None:
                raise ValueError(f"{s.name}: STL がありません")
            sp = p["spacing"] or float(s.pitch.min()) / 2
            d, _ = cKDTree(surface_points(s.stl, sp)).query(s.xyz[f.rid[idx]], workers=-1)
            v[idx] = d
            ctx.progress((i + 1) / len(groups), s.name)
        f.set_col("surf_dist", v)
        feature_report(f, ctx, ["surf_dist"])
        return f
