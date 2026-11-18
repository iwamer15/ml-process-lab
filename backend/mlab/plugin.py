"""プラグインの仕組み。

plugins/<分類>/<名前>.py に Plugin（または ColumnTransform）を継承したクラスを書くと、
自動で読み込まれて画面に出る。ファイルを保存すると次の操作時に読み直す（サーバ再起動は不要）。

書き方は docs/PLUGIN_GUIDE.md と plugins/_template_*.py を参照。
"""

from __future__ import annotations

import importlib.util
import sys
import traceback
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .frame import Frame, SPLIT_NAMES
from .report import Report, rnd

PLUGIN_DIR = Path(__file__).resolve().parents[1] / "plugins"

# 分類。パイプラインは画面で並べた順に流れる（分類は色分けと手法の探しやすさのためで、順番は決めない）。
# 並べる順番の注意（分割より前の標準化など）は validate() が出す。
CATEGORIES = [
    ("load", "読込", "データを読み込む"),
    ("select", "選択", "使う列（目的変数・特徴量）や行を選ぶ"),
    ("preprocess", "前処理", "欠損・外れ値など、データの汚れを取る"),
    ("feature", "特徴量", "形状や条件から、学習に使う列（説明変数）を作る"),
    ("analysis", "分析", "データの関係を観察する（データは変えない）"),
    ("split", "分割", "学習・検証・テストに分ける"),
    ("standardize", "標準化", "平均とばらつきをそろえる"),
    ("normalize", "正規化", "値の範囲や分布の形を整える"),
    ("reduce", "次元削減", "特徴量をまとめて数を減らす"),
    ("model", "学習", "モデルを学習する"),
    ("evaluate", "評価", "精度を確かめる"),
]
CATEGORY_INDEX = {k: i for i, (k, _, _) in enumerate(CATEGORIES)}

# 実行すると「結果」タブに何が出るか（画面の実行前の案内）。手法ごとに outputs を書けば、そちらが優先
CATEGORY_OUTPUTS = {
    "load": ["サンプル一覧の表（点数・ピッチ・STL・鋳造条件）", "目的変数の分布", "読込時間"],
    "select": ["選択前後の行数・列数", "列ごとの役割（目的変数・特徴量・使わない）"],
    "preprocess": ["処理した点の数と割合", "サンプル別の内訳"],
    "feature": ["作った特徴量の統計表", "目的変数との相関（棒グラフ）", "列ごとの分布と、目的変数との関係の図",
                "3D タブで、作った特徴量を形状の上に色で表示"],
    "analysis": ["分析の表とグラフ（データは変えない）"],
    "split": ["区分ごとの点数"],
    "standardize": [],   # 列ごとの変換は COLUMN_OUTPUTS
    "normalize": [],
    "reduce": ["寄与率と累積寄与率", "主成分の中身（各列の重み）", "主成分の散布図"],
    "model": ["学習曲線（実行中もリアルタイムに更新）", "学習・検証データの RMSE と学習時間",
              "学習中の予測を 3D で途中経過表示", "過学習の注意（検証の誤差が離れたとき）"],
    "evaluate": ["評価の表とグラフ"],
}
# 分類ごとの「動くために必要なもの」（手法ごとに requires を書けばそちらが優先）
#   target … 目的変数 / features … 特徴量 / split … 学習・検証・テストの分割 / models … 学習済みモデル
CATEGORY_REQUIRES = {
    "split": ["target"],
    "standardize": ["features"],
    "normalize": ["features"],
    "reduce": ["features"],
    "model": ["features", "target"],
    "evaluate": ["models"],
}
REQUIRE_LABEL = {"target": "目的変数", "features": "特徴量", "split": "分割", "models": "学習済みのモデル"}
# 保存したモデルで予測するときに、同じ処理をかけ直す分類（行を減らす処理は手法ごとに replay=False にする）
REPLAY_CATEGORIES = ("select", "preprocess", "feature")

COLUMN_OUTPUTS = ["fit で求めた値（平均・標準偏差など）の表", "処理前 → 処理後の統計表", "箱ひげ図（処理前 / 処理後）",
                  "列ごとの前後ヒストグラムと変換カーブ", "散布図（処理前 / 処理後を切り替え）", "3D タブで処理前と処理後を左右に並べて比較"]


def P(name: str, label: str, type: str, default: Any, help: str = "", **kw) -> dict:
    """パラメータ定義。type: number / int / bool / select / multiselect / text / path / column / columns"""
    return {"name": name, "label": label, "type": type, "default": default, "help": help, **kw}


class Cancelled(Exception):
    pass


class Ctx:
    """実行中のプラグインに渡す窓口。"""

    def __init__(self, report: Report, emit=None, cancelled=lambda: False, uid: str = ""):
        self.report = report
        self._emit = emit or (lambda *a, **k: None)
        self._cancelled = cancelled
        self.uid = uid

    def progress(self, frac: float, msg: str = "") -> None:
        self._emit("progress", uid=self.uid, progress=float(max(0.0, min(1.0, frac))), message=msg)

    def log(self, msg: str) -> None:
        self._emit("log", uid=self.uid, message=str(msg))

    def check(self) -> None:
        if self._cancelled():
            raise Cancelled()

    def live_line(self, key: str, title: str, x: list, series: dict[str, list], xlabel: str = "",
                  ylabel: str = "") -> None:
        """学習曲線などを途中経過として画面に送る（同じ key の図を上書き）。"""
        r = Report()
        r.line(title, x, series, xlabel, ylabel, key=key)
        self._emit("live", uid=self.uid, item=r.d["items"][0])

    def live_field(self, name: str, frame: Frame, values: np.ndarray, rows: np.ndarray) -> None:
        """3D 表示用の途中経過（学習中の予測など）。values は rows の行に対応。"""
        self._emit("field", uid=self.uid, name=name, frame=frame, values=values, rows=rows)


class Plugin:
    """全プラグインの親クラス。"""

    needs_target: bool = False   # 目的変数が無いと動かない（予測時の再生では飛ばす）

    # ── 画面に出す説明（学習用に、できるだけ書く） ──
    name: str = ""             # 表示名
    category: str = ""         # CATEGORIES のキー
    summary: str = ""          # 一言説明
    how: str = ""              # 何をしているか（手順）
    formula: str = ""          # 数式（LaTeX）
    when: str = ""             # いつ使うか
    caution: str = ""          # 注意点
    params: list[dict] = []
    modifies: bool = True      # データを変えるか（分析系は False）
    outputs: list[str] = []    # 実行すると結果タブに何が出るか（空なら分類ごとの既定）
    single: bool = False       # パイプラインに 1 つまで
    requires: list[str] | None = None   # 動くために必要なもの（None なら分類ごとの既定 CATEGORY_REQUIRES）
    replay: bool | None = None          # 保存モデルでの予測時にかけ直すか（None なら分類で決める）

    key: str = ""              # 読み込み時に自動で付く（"分類/ファイル名"）
    version: int = 0           # ファイルの更新時刻（キャッシュの判定用）

    def all_params(self) -> list[dict]:
        return list(self.params)

    def defaults(self) -> dict:
        return {p["name"]: p["default"] for p in self.all_params()}

    def run(self, frame: Frame | None, p: dict, ctx: Ctx) -> Frame:
        raise NotImplementedError

    def needs(self) -> list[str]:
        return list(self.requires) if self.requires is not None else CATEGORY_REQUIRES.get(self.category, [])

    def replays(self) -> bool:
        return self.replay if self.replay is not None else (self.category in REPLAY_CATEGORIES and self.modifies)

    def describe(self) -> dict:
        return {"key": self.key, "name": self.name or self.key, "category": self.category,
                "summary": self.summary, "how": self.how, "formula": self.formula, "when": self.when,
                "caution": self.caution, "params": self.all_params(), "modifies": self.modifies,
                "single": self.single, "kind": "column" if isinstance(self, ColumnTransform) else "plain",
                "outputs": list(self.outputs) or (COLUMN_OUTPUTS if isinstance(self, ColumnTransform)
                                                  else CATEGORY_OUTPUTS.get(self.category, [])),
                "requires": self.needs()}


# ---------------------------------------------------------------------------
# 列ごとの変換（標準化・正規化など）の親クラス
# ---------------------------------------------------------------------------

APPLY_PARAMS = [
    P("apply", "対象", "select", "features",
      options=[["features", "特徴量"], ["target", "目的変数"], ["both", "両方"]]),
    P("columns", "対象の列（空欄で全部）", "columns", [], "特徴量のうち変換する列を選ぶ"),
    P("fit_on", "パラメータを決めるデータ", "select", "train",
      options=[["train", "学習データだけ（推奨）"], ["all", "全データ（データリークの例）"]],
      help="平均や最大値などを、どのデータから計算するか"),
]


class AppliedTransform:
    """予測時に同じ変換をかけ直すための記録。"""

    def __init__(self, plugin: "ColumnTransform", p: dict, states: dict, on_target: bool, target_state):
        self.plugin, self.p, self.states, self.on_target, self.target_state = plugin, p, states, on_target, target_state
        self.name = plugin.name

    def apply(self, frame: Frame) -> Frame:
        f = frame.copy()
        for c, st in self.states.items():
            if c in f.cols:
                f.set_col(c, self.plugin.transform(f.cols[c].astype(np.float64), st, self.p), self.name)
        if self.on_target and f.target is not None:
            f.target = self.plugin.transform(f.target.astype(np.float64), self.target_state, self.p).astype(np.float32)
        return f

    def inverse_target(self, y: np.ndarray) -> np.ndarray:
        return self.plugin.inverse(np.asarray(y, np.float64), self.target_state, self.p).astype(np.float32)

    def __reduce__(self):
        # モデルを保存するとき、プラグインのクラスではなく「名前」で記録する（読み込み時に plugins/ から引き直す）
        return (_rebuild_transform, (self.plugin.key, self.p, self.states, self.on_target, self.target_state))


def _rebuild_transform(key, p, states, on_target, target_state):
    return AppliedTransform(get(key), p, states, on_target, target_state)


class ColumnTransform(Plugin):
    """1 列ずつ fit → transform する変換。子クラスは fit / transform（/ inverse / state_info）を書くだけ。

    処理前後の統計・箱ひげ図・ヒストグラム・変換カーブ・散布図は親クラスが自動で作る。
    """

    extra_params: list[dict] = []

    def all_params(self) -> list[dict]:
        return APPLY_PARAMS + list(self.extra_params)

    # ── 子クラスで書く ──
    def fit(self, x: np.ndarray, p: dict) -> dict:
        """学習データの 1 列（1 次元配列）から、変換に必要な値（平均など）を求めて返す。"""
        return {}

    def transform(self, x: np.ndarray, state: dict, p: dict) -> np.ndarray:
        raise NotImplementedError

    def inverse(self, x: np.ndarray, state: dict, p: dict) -> np.ndarray:
        raise ValueError(f"「{self.name}」は逆変換できないので、目的変数には使えません")

    def state_info(self, state: dict) -> dict[str, float]:
        """fit で求めた値を表に出す（既定は state の数値をそのまま）。"""
        return {k: v for k, v in state.items() if isinstance(v, (int, float, np.floating))}

    # ── 共通処理 ──
    def run(self, frame: Frame, p: dict, ctx: Ctx) -> Frame:
        r = ctx.report
        f = frame.copy()
        names = list(p.get("columns") or []) or f.names
        names = [n for n in names if n in f.cols] if p["apply"] in ("features", "both") else []
        on_target = p["apply"] in ("target", "both") and f.target is not None
        if not names and not on_target:
            raise ValueError("変換する列がありません")

        if p.get("fit_on") == "all":
            rows, split_done = np.arange(f.n), f.split is not None
            r.note("全データでパラメータを決めています。検証・テストの情報が学習に混ざる（データリーク）ので、精度が実際より良く見えることがあります。比較用の設定です")
        else:
            rows, split_done = f.fit_rows()
            if not split_done:
                r.note("まだ分割していないので、全データでパラメータを決めています（「分割」を先に置くと学習データだけで決めます）")

        before_cols = {c: frame.cols[c] for c in names}
        states = {}
        info_rows = []
        for i, c in enumerate(names):
            ctx.check()
            x = before_cols[c].astype(np.float64)
            st = self.fit(x[rows], p)
            f.set_col(c, self.transform(x, st, p), self.name)
            states[c] = st
            info_rows.append([c] + [rnd(v) for v in self.state_info(st).values()])
            ctx.progress((i + 1) / (len(names) + on_target))
        tstate = None
        before_y = frame.target
        if on_target:
            y = f.target.astype(np.float64)
            tstate = self.fit(y[rows], p)
            ty = self.transform(y, tstate, p)
            back = self.inverse(ty, tstate, p)   # 逆変換できるか確認
            if not np.allclose(back[:1000], y[:1000], rtol=1e-4, atol=1e-6 * (np.ptp(y) or 1)):
                r.note("逆変換で元の値に戻りきっていません（予測値を元の単位に戻すときに誤差が出ます）")
            f.target = ty.astype(np.float32)
            info_rows.append([f"{f.target_name}（目的変数）"] + [rnd(v) for v in self.state_info(tstate).values()])
        f.transforms.append(AppliedTransform(self, p, states, on_target, tstate))

        # ── 可視化 ──
        r.summary("変換した列", f"{len(names)} 列" + ("＋目的変数" if on_target else ""))
        r.summary("パラメータを決めた行", f"{len(rows):,}（{'学習データ' if split_done and p.get('fit_on') != 'all' else '全データ'}）")
        sample_state = states[names[0]] if names else tstate
        heads = list(self.state_info(sample_state).keys())
        if heads:
            r.table("fit で求めた値（列ごと）", ["列"] + heads, info_rows)
        stat_rows = []
        pairs = [(c, before_cols[c], f.cols[c]) for c in names]
        if on_target:
            pairs.append((f"{f.target_name}（目的変数）", before_y, f.target))
        for c, b, a in pairs:
            b64, a64 = b.astype(np.float64), a.astype(np.float64)
            stat_rows.append([c, rnd(b64.mean()), rnd(b64.std()), rnd(b64.min()), rnd(b64.max()),
                              rnd(a64.mean()), rnd(a64.std()), rnd(a64.min()), rnd(a64.max())])
        r.table("処理前 → 処理後の統計", ["列", "前: 平均", "前: 標準偏差", "前: 最小", "前: 最大",
                                         "後: 平均", "後: 標準偏差", "後: 最小", "後: 最大"], stat_rows)
        sub = np.random.default_rng(0).choice(f.n, min(30000, f.n), replace=False)
        if len(pairs) > 1:
            r.box("処理前の各列（値の範囲がバラバラ）", {c: b[sub] for c, b, _ in pairs})
            r.box("処理後の各列", {c: a[sub] for c, _, a in pairs})
        for c, b, a in pairs:
            with r.group(c):
                r.hist_pair(f"{c} の分布", b[sub], a[sub])
                xs = np.sort(b[sub].astype(np.float64))
                qi = np.linspace(0, len(xs) - 1, 120).astype(int)
                xq = xs[qi]
                st = states.get(c, tstate)
                yq = self.transform(xq, st, p)
                r.line(f"{c} の変換カーブ（横: 処理前 → 縦: 処理後）", xq, {"変換後": yq},
                       xlabel="処理前の値", ylabel="処理後の値")
        if len(names) >= 2:
            r.points("散布図（列を選んで、処理前と処理後を切り替え）", {}, groups={
                "処理前": {c: before_cols[c][sub] for c in names},
                "処理後": {c: f.cols[c][sub] for c in names},
            })
        return f


# ---------------------------------------------------------------------------
# 読み込み（ホットリロード）
# ---------------------------------------------------------------------------

@dataclass
class Entry:
    key: str
    path: Path
    mtime: int
    plugin: Plugin | None
    error: str | None = None


_REG: dict[str, Entry] = {}
_FILES: dict[Path, int] = {}


def _load_file(path: Path) -> list[Entry]:
    cat = path.parent.name
    stem = path.stem
    modname = f"mlab_plugins.{cat}.{stem}"
    mtime = path.stat().st_mtime_ns
    try:
        spec = importlib.util.spec_from_file_location(modname, path)
        mod = importlib.util.module_from_spec(spec)
        sys.modules[modname] = mod
        spec.loader.exec_module(mod)
    except Exception:  # noqa: BLE001 — 書きかけのファイルでも全体は止めない
        return [Entry(f"{cat}/{stem}", path, mtime, None, traceback.format_exc(limit=4))]
    classes = [c for c in vars(mod).values()
               if isinstance(c, type) and issubclass(c, Plugin) and c.__module__ == modname
               and c not in (Plugin, ColumnTransform) and getattr(c, "category", "")]
    out = []
    for c in classes:
        key = f"{cat}/{stem}" if len(classes) == 1 else f"{cat}/{stem}.{c.__name__}"
        try:
            inst = c()
            inst.key, inst.version = key, mtime
            if inst.category not in CATEGORY_INDEX:
                raise ValueError(f"category '{inst.category}' は {list(CATEGORY_INDEX)} のどれかにしてください")
            out.append(Entry(key, path, mtime, inst))
        except Exception:  # noqa: BLE001
            out.append(Entry(key, path, mtime, None, traceback.format_exc(limit=4)))
    if not out:
        out.append(Entry(f"{cat}/{stem}", path, mtime, None, "Plugin を継承したクラス（category 付き）が見つかりません"))
    return out


def scan(force: bool = False) -> dict[str, Entry]:
    """plugins/ を見て、追加・変更・削除されたファイルだけ読み直す。"""
    files = {p: p.stat().st_mtime_ns for p in sorted(PLUGIN_DIR.glob("*/*.py")) if not p.name.startswith("_")}
    changed = [p for p, m in files.items() if force or _FILES.get(p) != m]
    removed = [p for p in _FILES if p not in files]
    for p in removed + changed:
        for k in [k for k, e in _REG.items() if e.path == p]:
            del _REG[k]
    for p in changed:
        for e in _load_file(p):
            _REG[e.key] = e
    _FILES.clear()
    _FILES.update(files)
    return _REG


def get(key: str) -> Plugin:
    scan()
    e = _REG.get(key)
    if e is None:
        raise ValueError(f"プラグイン '{key}' が見つかりません（ファイルを消しましたか？）")
    if e.plugin is None:
        raise ValueError(f"プラグイン '{key}' の読み込みに失敗しています:\n{e.error}")
    return e.plugin


def catalog() -> dict:
    reg = scan()
    plugins = sorted([e.plugin.describe() | {"file": str(e.path.relative_to(PLUGIN_DIR.parent))}
                      for e in reg.values() if e.plugin],
                     key=lambda d: (CATEGORY_INDEX[d["category"]], d["key"]))
    errors = [{"key": e.key, "file": str(e.path.relative_to(PLUGIN_DIR.parent)), "error": e.error}
              for e in reg.values() if e.plugin is None]
    return {"categories": [{"key": k, "label": l, "desc": d} for k, l, d in CATEGORIES],
            "plugins": plugins, "errors": errors, "split_names": SPLIT_NAMES}
