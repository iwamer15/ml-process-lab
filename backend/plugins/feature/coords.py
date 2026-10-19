import numpy as np

from mlab import P, Plugin
from mlab.featutil import feature_report


class Coords(Plugin):
    name = "座標"
    category = "feature"
    summary = "ボクセルの位置そのものを特徴量にする（絶対座標・形状の外形内での相対位置・中心からの距離）。"
    how = "相対座標は (x − 外形の最小) ÷ 外形の幅 で 0〜1 にしたもの。形状の大きさが違っても「どのあたりか」をそろえて表せる。"
    formula = r"x_{\mathrm{rel}}=\frac{x-x_{\min}}{x_{\max}-x_{\min}}"
    when = "同じような形状（同じ部品の条件違い）を学習するとき。底からの高さなどが効く場合。"
    caution = "形状が大きく違うサンプル同士では、同じ座標でも意味が違う。座標だけに頼ると、学習した形状しか当てられない。"
    params = [P("kinds", "使う座標", "multiselect", ["rel"],
                options=[["abs", "絶対座標 x,y,z"], ["rel", "相対座標（0〜1）"], ["center", "外形中心からの距離"]])]

    def run(self, frame, p, ctx):
        f = frame.copy(); names = []
        for s, idx in f.per_sample():
            lo, hi = s.xyz.min(0), s.xyz.max(0)
            pts = s.xyz[f.rid[idx]]
            for k in p["kinds"]:
                if k == "abs":
                    for i, a in enumerate("xyz"):
                        f.cols.setdefault(a, np.zeros(f.n, np.float32))[idx] = pts[:, i]
                elif k == "rel":
                    for i, a in enumerate("xyz"):
                        f.cols.setdefault(f"rel_{a}", np.zeros(f.n, np.float32))[idx] = (pts[:, i] - lo[i]) / max(hi[i] - lo[i], 1e-9)
                else:
                    f.cols.setdefault("dist_center", np.zeros(f.n, np.float32))[idx] = np.linalg.norm(pts - (lo + hi) / 2, axis=1)
        for k in p["kinds"]:
            names += {"abs": ["x", "y", "z"], "rel": ["rel_x", "rel_y", "rel_z"], "center": ["dist_center"]}[k]
        feature_report(f, ctx, names)
        return f
