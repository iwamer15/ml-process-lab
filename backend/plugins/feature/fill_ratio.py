import numpy as np
from scipy import ndimage

from mlab import P, Plugin
from mlab.featutil import feature_report


class FillRatio(Plugin):
    name = "周辺充填率"
    category = "feature"
    summary = "周囲の立方体（一辺 L）の中で金属が占める割合（0〜1）。角・リブ・薄肉の判別に効く。"
    how = "金属=1・空=0 の格子に、一辺 L の立方体で平均をとるフィルタ（移動平均）をかける。"
    formula = r"F_L(\mathbf{p})=\frac{1}{|C_L|}\sum_{\mathbf{q}\in C_L(\mathbf{p})}\mathbf{1}[\mathbf{q}\in\text{金属}]"
    when = "角（周りに金属が少ない＝早く冷える）や、厚肉の塊（周りが金属ばかり）を区別したいとき。"
    caution = "L はボクセルピッチの数倍以上にしないと値がほとんど変わらない。"
    params = [P("sizes", "立方体の一辺 L [mm]（カンマ区切り）", "text", "10, 30")]

    def run(self, frame, p, ctx):
        f = frame.copy(); names = []
        for L in [float(v) for v in p["sizes"].replace("、", ",").split(",") if v.strip()]:
            def fn(s, L=L):
                g = s.grid()
                size = [max(1, int(round(L / q))) | 1 for q in g.pitch]
                return ndimage.uniform_filter(g.occupancy().astype(np.float32), size=size)
            name = f"fill_{L:g}mm"
            f.set_col(name, f.gather_volume(name, fn)); names.append(name)
        feature_report(f, ctx, names)
        return f
