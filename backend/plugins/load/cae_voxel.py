"""STL ＋ CAE 結果 CSV（ボクセル点群）を読み込む。"""

import time

import numpy as np

from mlab import P, Plugin
from mlab.data import SampleFiles, detect_pitch, discover, sample_from_path, read_conditions, read_stl, read_table, resolve_root, xyz_columns
from mlab.frame import Frame, Sample


def _names(text):
    return [s.strip() for s in (text or "").replace("、", ",").split(",") if s.strip()]


class CaeVoxelLoader(Plugin):
    name = "STL＋CAE 結果（ボクセル CSV）"
    category = "load"
    outputs = [   # 実行すると結果タブに出るもの（実行前の案内に表示）
        "数値のまとめ（サンプル数・使う点数・元の点数・目的変数・読込時間）",
        "サンプル一覧の表（元の点数・使う点数・ピッチ・STL の三角形の数・鋳造条件）",
        "目的変数の分布（ヒストグラム）",
        "3D タブで CSV の値と STL を重ねて確認（実行前でも見られる）",
    ]
    single = True
    summary = "データのフォルダから、形状（STL）・CAE 結果（x, y, z, 値…）・鋳造条件を読み込む。"
    how = ("1. フォルダの下の結果 CSV を探し、STL と鋳造条件を対応付ける\n"
           "   （画面で個別に選んだもの → dataset.yml のルール → CSV と同じフォルダ の順。設定タブの「データセットの組み立て」）\n"
           "2. CSV を読み、x, y, z 列と目的変数の列を決める（初回に .npy へキャッシュして2回目以降は高速）\n"
           "3. 点が多い場合はサンプルごとにランダムに間引く（形状の計算は全ボクセルで行う）")
    when = "最初に必ず置く。まずは「点数上限」を小さめにして全体の流れを試し、最後に増やす。"
    caution = "目的変数の列名をサンプル間でそろえること。ピッチ（ボクセルの大きさ）は座標から自動判定する。"
    params = [
        P("root", "データのフォルダ", "path", "demo",
          "絶対パス、または data/ からの相対パス。結果 CSV はどの階層でもよく、STL の対応付けは下の「データセットの組み立て」で決める"),
        P("target", "目的変数の列", "column", "", "空欄なら x, y, z 以外の最初の列"),
        P("include", "対象サンプル（名前の一部、カンマ区切り）", "text", "", advanced=True),
        P("max_samples", "最大サンプル数", "int", 0, "0 で全部", min=0, advanced=True),
        P("max_points", "点数の上限 / サンプル", "int", 50000, "0 で全点（100万点×多数は重い）", min=0),
        P("pitch", "ボクセルピッチ [mm]", "number", 0, "0 で自動判定", min=0, advanced=True),
        P("seed", "間引きの乱数シード", "int", 0, advanced=True),
    ]

    def _files(self, p):
        root = resolve_root(p["root"])
        files = discover(root)
        inc = _names(p["include"])
        if inc:
            files = [f for f in files if any(s in f.name for s in inc)]
        if p["max_samples"]:
            files = files[: int(p["max_samples"])]
        if not files:
            raise ValueError(f"サンプルが見つかりません: {root}")
        return root, files

    def cache_token(self, p):
        """ファイルが変わったら読み直すための目印。"""
        try:
            _, files = self._files(p)
        except ValueError:
            return None
        return [[str(x), x.stat().st_mtime_ns] for f in files for x in (f.csv, f.stl, f.conditions) if x]

    def load_one(self, path, p, require_target=True):
        """保存したモデルでの予測・全点評価用: 1 サンプルを間引かずに読む。"""
        sf = path if isinstance(path, SampleFiles) else sample_from_path(path)
        q = {**p, "max_points": 0}
        return self._build([sf], q, None, require_target)

    def run(self, frame, p, ctx):
        root, files = self._files(p)
        f = self._build(files, p, ctx, True)
        f.meta["source"] = {"key": self.key, "params": dict(p),
                            "files": {x.name: x for x in files}}
        return f

    def _build(self, files, p, ctx, require_target):
        rng = np.random.default_rng(int(p["seed"]))
        samples, parts, rows = [], [], []
        tname = p["target"]
        extra_names = None
        t0 = time.perf_counter()
        for i, sf in enumerate(files):
            if ctx:
                ctx.check()
                ctx.progress(i / len(files), f"{sf.name} を読み込み中")
            cols, data = read_table(sf.csv)
            ix = xyz_columns(cols)
            vcols = [c for k, c in enumerate(cols) if k not in ix]
            t = tname or (vcols[0] if vcols else "")
            if t not in cols:
                if require_target:
                    raise ValueError(f"{sf.name}: 目的変数の列 '{t}' がありません（列: {', '.join(cols)}）")
                t = ""
            tname = t or tname
            xyz = data[:, ix].astype(np.float64)
            pitch = np.array([p["pitch"]] * 3) if p["pitch"] else detect_pitch(xyz)
            stl = read_stl(sf.stl) if sf.stl else None
            s = Sample(sf.name, xyz.astype(np.float32), stl, read_conditions(sf.conditions), pitch)
            n = len(xyz)
            keep = np.sort(rng.choice(n, int(p["max_points"]), replace=False)) if p["max_points"] and n > p["max_points"] else np.arange(n)
            others = [c for c in vcols if c != t]
            extra_names = extra_names or others
            yv = data[keep, cols.index(t)] if t else np.full(len(keep), np.nan, np.float32)
            parts.append((i, keep, xyz[keep], yv, {c: data[keep, cols.index(c)] for c in others if c in cols}))
            samples.append(s)
            rows.append([sf.name, n, len(keep), " × ".join(f"{v:g}" for v in pitch),
                         len(stl) if stl is not None else 0, ", ".join(f"{k}={v:g}" for k, v in s.cond.items()) or "—"])
            if ctx:
                ctx.log(f"{sf.name}: {n:,} 点（使用 {len(keep):,} 点）")
        sid = np.concatenate([np.full(len(k), i, np.int32) for i, k, *_ in parts])
        rid = np.concatenate([k for _, k, *_ in parts]).astype(np.int64)
        xyz = np.concatenate([c for _, _, c, _, _ in parts]).astype(np.float32)
        y = np.concatenate([d for _, _, _, d, _ in parts]).astype(np.float32)
        extra = {c: np.concatenate([e[c] for *_, e in parts]).astype(np.float32) for c in (extra_names or [])
                 if all(c in e for *_, e in parts)}
        f = Frame(samples, sid, rid, xyz, {}, y if np.isfinite(y).any() else None, tname or "target", extra)
        if ctx is None:
            return f

        r = ctx.report
        r.summary("サンプル数", len(samples))
        r.summary("使う点数（合計）", f"{f.n:,}")
        r.summary("元の点数（合計）", f"{sum(len(s.xyz) for s in samples):,}")
        r.summary("目的変数", tname)
        r.summary("読込時間", f"{time.perf_counter() - t0:.1f} 秒")
        r.table("サンプル一覧", ["サンプル", "元の点数", "使う点数", "ピッチ [mm]", "STL 三角形", "鋳造条件"], rows)
        r.hist(f"目的変数 {tname} の分布", {tname: y}, tname)
        if extra:
            r.info(f"CSV の他の列（{', '.join(extra)}）は「CSV の列を特徴量に」で使えます")
        r.info("まだ特徴量（説明変数）がありません。「特徴量」の分類からプラグインを追加してください")
        return f
