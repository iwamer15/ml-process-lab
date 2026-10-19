"""STL とボクセルの位置合わせ確認。"""

import numpy as np

from mlab import P, Plugin, rnd


class StlAlign(Plugin):
    name = "STL の位置合わせ確認"
    category = "preprocess"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "STL とボクセルのずれ [mm] の表（サンプルごと）",
        "単位の換算・移動をしたか",
        "ずれが大きいサンプルの注意",
    ]
    summary = "STL とボクセル点群の外形を比べて、単位違い（m・inch）や原点のずれを見つけ、必要なら補正する。"
    how = "両者の外形（最小・最大座標）を比べる。寸法の比が 1000 倍や 25.4 倍なら単位違い、外形がずれていれば原点ずれ。"
    when = "STL を使う特徴量（表面距離など）の前に置く。CAD と CAE で座標系が違うことはよくある。"
    caution = "回転のずれは検出できない（外形の比較だけ）。"
    params = [P("mode", "合わせ方", "select", "check",
                options=[["check", "確認のみ"], ["center", "中心を合わせる"], ["min", "最小点を合わせる"]]),
              P("unit", "単位違いを自動で直す", "bool", True)]

    def run(self, frame, p, ctx):
        rows = []
        for s in frame.samples:
            if s.stl is None:
                rows.append([s.name, None, None, None, "—", "STL なし"]); continue
            vmin, vmax = s.xyz.min(0) - s.pitch / 2, s.xyz.max(0) + s.pitch / 2
            fl = s.stl.reshape(-1, 3).astype(np.float64)
            smin, smax = fl.min(0), fl.max(0)
            scale, act = 1.0, []
            if p["unit"]:
                ratio = float(np.median((vmax - vmin) / np.maximum(smax - smin, 1e-12)))
                for c in (1000.0, 25.4, 0.001, 1 / 25.4):
                    if abs(ratio / c - 1) < 0.05:
                        scale = c
                if scale != 1:
                    s.stl = (s.stl * scale).astype(np.float32); smin, smax = smin * scale, smax * scale
                    act.append(f"×{scale:g}")
            d = (vmin + vmax) / 2 - (smin + smax) / 2 if p["mode"] == "center" else vmin - smin
            if p["mode"] != "check" and np.abs(d).max() > 1e-9:
                s.stl = (s.stl + d.astype(np.float32)).astype(np.float32); act.append("移動")
            s.cache.pop("surface", None)
            rows.append([s.name, rnd(d[0]), rnd(d[1]), rnd(d[2]), f"{scale:g}", " ".join(act) or "なし"])
        ctx.report.table("STL とボクセルのずれ [mm]", ["サンプル", "ΔX", "ΔY", "ΔZ", "単位換算", "対応"], rows)
        big = [r[0] for r in rows if r[1] is not None and max(abs(r[1]), abs(r[2]), abs(r[3])) > 2 * float(frame.samples[0].pitch.max())]
        ctx.report.summary("ずれが大きいサンプル", len(big))
        if big and p["mode"] == "check":
            ctx.report.note(f"ずれが大きい: {', '.join(big[:8])}（「合わせ方」を変えると補正します）")
        return frame
