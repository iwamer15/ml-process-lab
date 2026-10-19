import numpy as np

from mlab import P, Plugin
from mlab.data import stl_stats
from mlab.featutil import feature_report

OPTS = [["volume", "体積"], ["area", "表面積"], ["modulus", "モジュラス（体積÷表面積）"], ["dims", "外寸 X,Y,Z"]]


class Geometry(Plugin):
    name = "形状量（サンプル全体）"
    category = "feature"
    summary = "体積・表面積・モジュラスなど、サンプルごとに 1 つの値。全点に同じ値を付ける。"
    how = "STL（無ければボクセル）から体積と表面積を計算する。モジュラス M = 体積 ÷ 表面積 は鋳物全体の冷えにくさの目安。"
    formula = r"M=\frac{V}{A},\qquad t_{\text{凝固}}\approx k\,M^2\ \ (\text{Chvorinov 則})"
    when = "形状の違うサンプルをまとめて学習するとき。サンプル間の「全体的な違い」をモデルに伝える。"
    caution = "サンプル数が少ないと、この列が「サンプルの名札」になってしまい過学習しやすい。"
    params = [P("kinds", "使う量", "multiselect", ["volume", "modulus"], options=OPTS)]

    def run(self, frame, p, ctx):
        f = frame.copy(); names = []
        for s, idx in f.per_sample():
            if s.stl is not None:
                st = stl_stats(s.stl); vol, area = st["volume"], st["area"]
                dims = np.array(st["bbox_max"]) - np.array(st["bbox_min"])
            else:
                occ = s.grid().occupancy(); pv = s.pitch
                vol = float(occ.sum() * pv.prod())
                fa = [pv[1] * pv[2], pv[0] * pv[2], pv[0] * pv[1]]
                area = float(sum(np.count_nonzero(np.diff(occ, axis=a)) * fa[a] for a in range(3)))
                dims = s.xyz.max(0) - s.xyz.min(0) + pv
            vals = {"volume": {"geo_volume": vol}, "area": {"geo_area": area},
                    "modulus": {"geo_modulus": vol / max(area, 1e-9)},
                    "dims": {"geo_dx": dims[0], "geo_dy": dims[1], "geo_dz": dims[2]}}
            for k in p["kinds"]:
                for n, v in vals[k].items():
                    f.cols.setdefault(n, np.zeros(f.n, np.float32))[idx] = v
        for k in p["kinds"]:
            names += {"volume": ["geo_volume"], "area": ["geo_area"], "modulus": ["geo_modulus"],
                      "dims": ["geo_dx", "geo_dy", "geo_dz"]}[k]
        feature_report(f, ctx, names)
        return f
