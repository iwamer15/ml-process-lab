"""パイプラインの実行。

- 分類の順に並べて 1 ステップずつ実行し、出来事（開始・進捗・ログ・途中経過・完了）を events に積む
  → WebSocket でそのまま画面へ流す（リアルタイム表示）
- 各ステップの入力 Frame と出力 Frame を保持 → 処理前後の比較・3D 表示・別手法との比較に使う
- 「ここまでの設定（プラグインのファイル更新時刻を含む）」のハッシュで結果をキャッシュし、
  変更したステップ以降だけ再実行する
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
import traceback
import uuid
from collections import OrderedDict

import numpy as np

from . import plugin as PL
from .frame import Frame
from .report import Report


def _canon(o):
    if isinstance(o, float) and o.is_integer():
        return int(o)
    if isinstance(o, dict):
        return {k: _canon(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_canon(v) for v in o]
    return o


def _h(obj) -> str:
    return hashlib.sha1(json.dumps(_canon(obj), sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()[:16]


_CACHE: "OrderedDict[str, dict]" = OrderedDict()
CACHE_MAX = 30   # 途中結果（Frame）を覚えておく数。8GB の PC でも収まるよう控えめに


def normalize(steps: list[dict]) -> list[dict]:
    reg = PL.scan()
    out = []
    for i, s in enumerate(steps):
        e = reg.get(s.get("key", ""))
        cat = e.plugin.category if e and e.plugin else s.get("category", "evaluate")
        params = {**(e.plugin.defaults() if e and e.plugin else {}), **(s.get("params") or {})}
        out.append({"uid": s.get("uid") or f"s{i}", "key": s.get("key", ""), "enabled": s.get("enabled", True),
                    "params": params, "category": cat})
    out.sort(key=lambda s: PL.CATEGORY_INDEX.get(s["category"], 99))
    return out


def views_of(frame: Frame | None) -> dict | None:
    """3D 表示で選べるもの。"""
    if frame is None:
        return None
    return {"samples": frame.sample_names(), "cols": frame.names, "extra": list(frame.extra),
            "target": frame.target is not None, "target_name": frame.target_name,
            "preds": list(frame.meta.get("pred", {})), "rows": frame.n,
            "split": frame.split is not None}


class Run:
    def __init__(self, steps: list[dict]):
        self.id = uuid.uuid4().hex[:10]
        self.steps = normalize(steps)
        self.status = "running"
        self.error: str | None = None
        self.started = time.time()
        self.finished: float | None = None
        self.cancel = False
        self.events: list[dict] = []
        self.io: dict[str, tuple[Frame | None, Frame | None]] = {}
        self.fields: dict[str, tuple[Frame, np.ndarray, np.ndarray, int]] = {}
        self.state = {s["uid"]: {"status": "pending" if s["enabled"] else "skipped", "progress": 0.0,
                                 "message": "", "elapsed": 0.0, "report": None, "error": None, "trace": None,
                                 "cached": False, "live": {}, "views_in": None, "views_out": None}
                      for s in self.steps}
        self.logs: list[dict] = []
        self._lock = threading.Lock()
        self._ncmp = 0

    # ── 出来事 ───────────────────────────
    def emit(self, type: str, **kw) -> None:
        with self._lock:
            uid = kw.get("uid")
            st = self.state.get(uid) if uid else None
            if type == "progress" and st is not None:
                st["progress"], st["message"] = kw["progress"], kw.get("message", "")
            elif type == "log":
                self.logs.append({"t": time.time(), "uid": uid, "message": kw["message"]})
                self.logs = self.logs[-500:]
            elif type == "live" and st is not None:
                st["live"][kw["item"]["key"]] = kw["item"]
            elif type == "field":
                fid = f"live:{uid}"
                ver = self.fields.get(fid, (None, None, None, 0))[3] + 1
                self.fields[fid] = (kw["frame"], kw["values"], kw["rows"], ver)
                kw = {"uid": uid, "fid": fid, "name": kw["name"], "version": ver,
                      "sample": kw["frame"].sample_names()[int(kw["frame"].sid[kw["rows"][0]])] if len(kw["rows"]) else ""}
            ev = {"seq": len(self.events), "type": type, "t": time.time(), **kw}
            self.events.append(ev)

    def set(self, uid: str, **kw) -> None:
        with self._lock:
            self.state[uid].update(kw)

    def snapshot(self) -> dict:
        with self._lock:
            return {"id": self.id, "status": self.status, "error": self.error, "started": self.started,
                    "elapsed": (self.finished or time.time()) - self.started, "seq": len(self.events),
                    "steps": [{**s, **self.state[s["uid"]]} for s in self.steps], "logs": self.logs[-200:]}

    # ── 実行 ───────────────────────────
    def execute(self) -> None:
        self.emit("run", status="running")
        try:
            self._execute()
            self.status = "done"
        except PL.Cancelled:
            self.status = "cancelled"
            for uid, st in self.state.items():
                if st["status"] in ("running", "pending"):
                    st["status"] = "cancelled"
        except Exception as e:  # noqa: BLE001
            self.status, self.error = "error", str(e)
            for uid, st in self.state.items():
                if st["status"] == "pending":
                    st["status"] = "blocked"
        finally:
            self.finished = time.time()
            self.emit("run", status=self.status, error=self.error)

    def _execute(self) -> None:
        frame: Frame | None = None
        chain = "start"
        for s in self.steps:
            uid = s["uid"]
            if not s["enabled"]:
                self.io[uid] = (frame, frame)
                continue
            if self.cancel:
                raise PL.Cancelled()
            try:
                plug = PL.get(s["key"])
            except ValueError as e:
                self.set(uid, status="error", error=str(e))
                self.emit("step", uid=uid, status="error", error=str(e))
                raise
            token = plug.cache_token(s["params"]) if hasattr(plug, "cache_token") else None
            chain = _h({"prev": chain, "key": s["key"], "v": plug.version, "p": s["params"], "tok": token})
            hit = _CACHE.get(chain)
            if hit:
                _CACHE.move_to_end(chain)
                self.io[uid] = (frame, hit["frame"])
                self.set(uid, status="done", progress=1.0, report=hit["report"], elapsed=hit["elapsed"],
                         cached=True, live=dict(hit["live"]), views_in=views_of(frame), views_out=views_of(hit["frame"]))
                for fid, val in hit.get("fields", {}).items():
                    self.fields[fid] = val
                frame = hit["frame"]
                self.emit("step", uid=uid, status="done", cached=True)
                continue

            self.set(uid, status="running", progress=0.0, message="", views_in=views_of(frame))
            self.emit("step", uid=uid, status="running")
            rep = Report()
            ctx = PL.Ctx(rep, emit=self.emit, cancelled=lambda: self.cancel, uid=uid)
            t0 = time.perf_counter()
            try:
                if frame is None and plug.category != "load":
                    raise ValueError("先に「読込」のプラグインが必要です")
                out = plug.run(frame, dict(s["params"]), ctx)
                if out is None or not plug.modifies:
                    out = frame   # 分析系はデータを変えない
            except PL.Cancelled:
                raise
            except Exception as e:  # noqa: BLE001
                self.set(uid, status="error", error=str(e), trace=traceback.format_exc(limit=8),
                         elapsed=time.perf_counter() - t0)
                self.emit("step", uid=uid, status="error", error=str(e))
                raise
            el = time.perf_counter() - t0
            if plug.category in ("preprocess", "feature") and plug.modifies:
                # 予測・全点評価のときに同じ処理をかけ直すため、手順を記録しておく
                out.meta = {**out.meta, "replay": list(out.meta.get("replay", [])) + [(s["key"], dict(s["params"]))]}
            live = dict(self.state[uid]["live"])
            fields = {k: v for k, v in self.fields.items() if k == f"live:{uid}"}
            _CACHE[chain] = {"frame": out, "report": rep.to_dict(), "elapsed": el, "live": live, "fields": fields}
            while len(_CACHE) > CACHE_MAX:
                _CACHE.popitem(last=False)
            self.io[uid] = (frame, out)
            self.set(uid, status="done", progress=1.0, message="", report=rep.to_dict(), elapsed=el,
                     cached=False, views_out=views_of(out))
            self.emit("step", uid=uid, status="done", elapsed=el)
            frame = out

    # ── 比較（同じ入力に別の手法をかける） ──────────
    def compare(self, uid: str, key: str, params: dict) -> dict:
        if uid not in self.io:
            raise ValueError("このステップはまだ実行されていません")
        frame_in = self.io[uid][0]
        plug = PL.get(key)
        p = {**plug.defaults(), **(params or {})}
        rep = Report()
        ctx = PL.Ctx(rep)
        t0 = time.perf_counter()
        out = plug.run(frame_in, p, ctx) or frame_in
        with self._lock:
            self._ncmp += 1
            cid = f"cmp{self._ncmp}"
            self.io[cid] = (frame_in, out)
        return {"cid": cid, "key": key, "name": plug.name, "params": p, "report": rep.to_dict(),
                "elapsed": time.perf_counter() - t0, "views_out": views_of(out)}

    # ── 3D 表示用 ──────────────────────────
    def field(self, ref: str, which: str, sample: str, col: str) -> np.ndarray:
        """[x, y, z, 値] × 点数 の float32。ref はステップ uid / 比較 cid / live:<uid>。"""
        if ref.startswith("live:"):
            if ref not in self.fields:
                raise ValueError("途中経過がまだありません")
            fr, vals, rows, _ = self.fields[ref]
            return np.column_stack([fr.xyz[rows], vals]).astype("<f4")
        if ref not in self.io:
            raise ValueError("このステップの結果がありません")
        fr = self.io[ref][0 if which == "in" else 1]
        if fr is None:
            raise ValueError("このステップの入力データはありません（読込より前）")
        names = fr.sample_names()
        if sample not in names:
            raise ValueError(f"サンプル '{sample}' がありません")
        rows = np.flatnonzero(fr.sid == names.index(sample))
        if col == "__target__":
            if fr.target is None:
                raise ValueError("目的変数がありません")
            v = fr.target[rows]
        elif col == "__target_raw__":
            v = fr.inverse_target(fr.target[rows])
        elif col == "__split__":
            v = fr.split[rows] if fr.split is not None else np.zeros(len(rows))
        elif col.startswith("__pred__:") or col.startswith("__err__:"):
            m = col.split(":", 1)[1]
            pred = fr.meta.get("pred", {}).get(m)
            if pred is None:
                raise ValueError(f"モデル '{m}' の予測がありません（評価のステップで作られます）")
            v = pred[rows]
            if col.startswith("__err__"):
                v = v - fr.meta["y_true"][rows]
        elif col in fr.cols:
            v = fr.cols[col][rows]
        elif col in fr.extra:
            v = fr.extra[col][rows]
        else:
            raise ValueError(f"列 '{col}' がありません")
        return np.column_stack([fr.xyz[rows], np.asarray(v, np.float32)]).astype("<f4")


RUNS: "OrderedDict[str, Run]" = OrderedDict()
_active: Run | None = None
_glock = threading.Lock()


def start(steps: list[dict]) -> Run:
    global _active
    with _glock:
        if _active and _active.status == "running":
            raise RuntimeError("実行中のパイプラインがあります（中断してから実行してください）")
        run = Run(steps)
        RUNS[run.id] = run
        while len(RUNS) > 8:
            RUNS.popitem(last=False)
        _active = run
    threading.Thread(target=run.execute, daemon=True).start()
    return run


def clear_cache() -> None:
    _CACHE.clear()
