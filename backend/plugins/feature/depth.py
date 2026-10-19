from mlab import Plugin
from mlab.featutil import feature_report
from mlab.geometry import edt


class Depth(Plugin):
    name = "内部深さ（距離変換）"
    category = "feature"
    summary = "ボクセル形状の外側から各点までの距離 [mm]。STL が無くても使える。"
    how = "ボクセルを 3 次元の格子に並べ、「金属でないマス」までの最短距離をユークリッド距離変換で一度に求める。"
    formula = r"D(\mathbf{p})=\min_{\mathbf{q}\notin\text{金属}}\lVert\mathbf{p}-\mathbf{q}\rVert"
    when = "表面距離と同じ目的。STL が無い・STL とずれている場合の代わりにも。"
    caution = "ボクセルの階段状の形の影響で、表面付近は誤差がピッチ程度ある。"
    params = []

    def run(self, frame, p, ctx):
        f = frame.copy()
        f.set_col("depth", f.gather_volume("edt", edt))
        feature_report(f, ctx, ["depth"])
        return f
