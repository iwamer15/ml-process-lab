"""パイプラインの実行。

- パイプラインは「木」: 各ステップは parent（入力をもらうステップの uid）を持ち、読込が根になる。
  1 つのステップから複数の子をつなぐと枝分かれ（例: 分割の後を Zスコア→Ridge と 分位変換→MLP の 2 本に）。
  parent を 1 つも持たない古い形式は、並び順に一本道でつないだものとして扱う。
- 根から順に 1 ステップずつ実行し、出来事（開始・進捗・ログ・途中経過・完了）を events に積む
  → WebSocket でそのまま画面へ流す（リアルタイム表示）
- 各ステップの入力 Frame と出力 Frame を保持 → 処理前後の比較・3D 表示・別手法との比較に使う
- 「ここまでの設定（プラグインのファイル更新時刻を含む）」のハッシュで結果をキャッシュし、
  変更したステップ以降だけ再実行する（枝ごとに別のハッシュになるので、枝を足しても他の枝は計算し直さない）
- ある枝で失敗しても、ほかの枝は最後まで実行する（失敗した枝の下流は「前段の失敗で中止」）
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
    """画面から来たステップに既定値を補い、parent（入力元）をそろえる。並びは画面のまま。"""
    reg = PL.scan()
    linear = not any("parent" in s for s in steps)   # 古い形式（一本道）
    out = []
    prev: str | None = None
    for i, s in enumerate(steps):
        e = reg.get(s.get("key", ""))
        cat = e.plugin.category if e and e.plugin else s.get("category", "evaluate")
        params = {**(e.plugin.defaults() if e and e.plugin else {}), **(s.get("params") or {})}
        uid = s.get("uid") or f"s{i}"
        parent = (prev if cat != "load" else None) if linear else s.get("parent")
        out.append({"uid": uid, "key": s.get("key", ""), "enabled": s.get("enabled", True),
                    "params": params, "category": cat, "parent": parent})
        prev = uid
    return out


def tree_order(steps: list[dict]) -> tuple[list[dict], list[dict]]:
    """根（読込）から子へたどる順（親が必ず先）と、根につながっていないステップを返す。

    子の順番は画面の並び順。深さ優先なので、1 本の枝を最後まで流してから次の枝へ進む。
    つながりが輪になっているもの・入力元が存在しないものは「つながっていない」側に入る。
    """
    by_uid = {s["uid"]: s for s in steps}
    children: dict[str | None, list[dict]] = {}
    for s in steps:
        p = s.get("parent")
        children.setdefault(p if p in by_uid else None, []).append(s)
    order: list[dict] = []
    seen: set[str] = set()

    def walk(s: dict) -> None:
        if s["uid"] in seen:
            return
        seen.add(s["uid"])
        order.append(s)
        for c in children.get(s["uid"], []):
            walk(c)

    for s in children.get(None, []):
        if s["category"] == "load":
            walk(s)
    orphans = [s for s in steps if s["uid"] not in seen]
    return order, orphans


def validate(steps: list[dict]) -> dict[str, list[dict]]:
    """実行前のつながりの点検。{uid: [{"level": "error"|"warn", "message": …}]}

    根（読込）から枝ごとにたどり、各手法の「必要なもの」（plugin.needs()）が上流でそろっているかを調べる。
    止めはしない（error のステップは実行すると失敗する見込み、warn は動くが注意が要る）。
    """
    reg = PL.scan()
    steps = normalize(steps)
    order, orphans = tree_order(steps)
    out: dict[str, list[dict]] = {}
    # 上流でそろったもの（ステップごとに、そのステップの「後」の状態を持つ。子は親の状態から始める）
    after: dict[str, dict] = {}
    for s in order:
        e = reg.get(s["key"])
        base = after.get(s["parent"]) if s["parent"] else None
        have = dict(base["have"]) if base else {"target": False, "features": False, "split": False}
        seen_keys = dict(base["seen"]) if base else {}
        after[s["uid"]] = {"have": have, "seen": seen_keys}
        if not s["enabled"]:
            continue
        msgs: list[dict] = []
        if e is None or e.plugin is None:
            out[s["uid"]] = [{"level": "error", "message": "プラグインが見つからないか、読み込みに失敗しています"}]
            continue
        plug = e.plugin
        cat = plug.category
        seen_keys[plug.key] = seen_keys.get(plug.key, 0) + 1
        if plug.single and seen_keys[plug.key] > 1:
            msgs.append({"level": "warn", "message": f"「{plug.name}」はこの枝の上流にもあります（後のものが前の結果を上書きします）"})
        if cat == "load":
            have["target"] = True
        for need in plug.needs():
            if not have.get(need, True):
                level = "error" if need == "features" else "warn"
                msgs.append({"level": level, "message": f"上流に{PL.REQUIRE_LABEL[need]}がありません"})
        # 変換のパラメータは学習データだけで決めるのが原則（分割より前だと全データで決まる＝データリーク）
        if cat in ("standardize", "normalize", "reduce") and not have["split"]:
            msgs.append({"level": "warn", "message": "分割より前にあるため、検証・テストのデータもパラメータの計算に入ります（データリーク）"})
        if cat == "export" and not have["split"]:
            msgs.append({"level": "warn", "message": "分割が無いので、学習・検証・テストの区分なしで書き出します"})
        # このステップの後にそろうもの
        if cat == "feature" or (cat == "select" and (s.get("params") or {}).get("add_features")):
            have["features"] = True
        if cat == "split":
            have["split"] = True
        if msgs:
            out[s["uid"]] = msgs
    # 書き出しの出力先が重なっていないか（後で実行した方で上書きされる）
    dest: dict[str, list[str]] = {}
    for s in order:
        if s["enabled"] and s["category"] == "export":
            pp = s["params"]
            dest.setdefault(f'{pp.get("out_dir") or ""}|{pp.get("name") or ""}', []).append(s["uid"])
    for uids in dest.values():
        if len(uids) > 1:
            for u in uids:
                out.setdefault(u, []).append({"level": "warn", "message": "同じ名前・出力先の書き出しがほかにもあります（後で実行した方で上書きされます。名前を変えてください）"})
    for s in orphans:
        msg = ("読込につながっていません（左の点から線を引いて、入力元のステップにつないでください）"
               if s["category"] != "load" else "読込がつながりの輪の中にあります")
        out.setdefault(s["uid"], []).insert(0, {"level": "error", "message": msg})
    if steps and not any(s["category"] == "load" for s in steps):
        out.setdefault(steps[0]["uid"], []).insert(0, {"level": "error", "message": "「読込」が必要です"})
    return out


def views_of(frame: Frame | None) -> dict | None:
    """3D 表示で選べるもの。"""
    if frame is None:
        return None
    return {"samples": frame.sample_names(), "cols": frame.names, "extra": list(frame.extra),
            "target": frame.target is not None, "target_name": frame.target_name,
            "rows": frame.n,
            "split": frame.split is not None}


def table_of(frame: Frame, offset: int = 0, limit: int = 100, sample: str = "", sort: str = "", desc: bool = False) -> dict:
    """「データ」タブ用: その時点の表（行 × 列）を 1 ページ分。"""
    from .frame import SPLIT_NAMES
    rows = np.arange(frame.n)
    if sample:
        names = frame.sample_names()
        if sample in names:
            rows = np.flatnonzero(frame.sid == names.index(sample))
    cols: list[tuple[str, str, np.ndarray]] = [("x", "座標", frame.xyz[:, 0]), ("y", "座標", frame.xyz[:, 1]), ("z", "座標", frame.xyz[:, 2])]
    if frame.target is not None:
        cols.append((frame.target_name, "目的変数", frame.target))
    cols += [(c, "特徴量", v) for c, v in frame.cols.items()]
    cols += [(c, "使わない列", v) for c, v in frame.extra.items()]
    if sort:
        hit = next((v for n, _, v in cols if n == sort), None)
        if hit is not None:
            o = np.argsort(np.asarray(hit)[rows], kind="stable")
            rows = rows[o[::-1] if desc else o]
    page = rows[offset: offset + limit]
    names = frame.sample_names()
    data = []
    for i in page:
        r = [names[int(frame.sid[i])]]
        if frame.split is not None:
            r.append(SPLIT_NAMES[int(frame.split[i])])
        r += [float(v[i]) for _, _, v in cols]
        data.append(r)
    head = [{"name": "サンプル", "role": "情報"}] + ([{"name": "区分", "role": "情報"}] if frame.split is not None else [])
    head += [{"name": n, "role": role} for n, role, _ in cols]
    return {"total": int(len(rows)), "offset": offset, "columns": head, "rows": data}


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
            failed = self._execute()
            if failed:
                self.status, self.error = "error", failed
            else:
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

    def _execute(self) -> str | None:
        """木を根から順に実行する。失敗した枝の下流は止め、ほかの枝は続ける。最初の失敗の文を返す。"""
        order, orphans = tree_order(self.steps)
        for s in orphans:
            self.set(s["uid"], status="blocked", error="読込につながっていません")
        # 各ステップの出力: uid → (Frame, ここまでのハッシュ)。失敗・中止したステップは入れない
        outs: dict[str, tuple[Frame | None, str]] = {}
        first_error: str | None = None
        for s in order:
            uid = s["uid"]
            if self.cancel:
                raise PL.Cancelled()
            if s["parent"] is None:
                frame, chain = None, "start"
            elif s["parent"] in outs:
                frame, chain = outs[s["parent"]]
            else:   # 上流が失敗・中止
                self.set(uid, status="blocked")
                continue
            if not s["enabled"]:
                self.io[uid] = (frame, frame)
                outs[uid] = (frame, chain)
                continue
            try:
                out, chain = self._step(s, frame, chain)
                outs[uid] = (out, chain)
            except PL.Cancelled:
                raise
            except Exception as e:  # noqa: BLE001
                first_error = first_error or f"{s['key']}: {e}"
        return first_error

    def _step(self, s: dict, frame: Frame | None, chain: str) -> tuple[Frame | None, str]:
        """1 ステップを実行（またはキャッシュから取り出し）して、出力とハッシュを返す。失敗したら例外。"""
        uid = s["uid"]
        try:
            plug = PL.get(s["key"])
        except ValueError as e:
            self.set(uid, status="error", error=str(e))
            self.emit("step", uid=uid, status="error", error=str(e))
            raise
        token = plug.cache_token(s["params"]) if hasattr(plug, "cache_token") else None
        prev_chain = chain
        chain = _h({"prev": chain, "key": s["key"], "v": plug.version, "p": s["params"], "tok": token})
        hit = _CACHE.get(chain)
        if hit:
            _CACHE.move_to_end(chain)
            self.io[uid] = (frame, hit["frame"])
            self.set(uid, status="done", progress=1.0, report=hit["report"], elapsed=hit["elapsed"],
                     cached=True, live=dict(hit["live"]), views_in=views_of(frame), views_out=views_of(hit["frame"]))
            for fid, val in hit.get("fields", {}).items():
                self.fields[fid] = val
            self.emit("step", uid=uid, status="done", cached=True)
            return hit["frame"], chain

        self.set(uid, status="running", progress=0.0, message="", views_in=views_of(frame))
        self.emit("step", uid=uid, status="running")
        rep = Report()
        ctx = PL.Ctx(rep, emit=self.emit, cancelled=lambda: self.cancel, uid=uid)
        t0 = time.perf_counter()
        try:
            if frame is None and plug.category != "load":
                raise ValueError("入力がありません（読込から線でつないでください）")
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
        if plug.replays():
            # 予測・全点評価のときに同じ処理をかけ直すため、手順を記録しておく（行を減らす絞り込みなどは記録しない）
            out.meta = {**out.meta, "replay": list(out.meta.get("replay", [])) + [(s["key"], dict(s["params"]))]}
        live = dict(self.state[uid]["live"])
        fields = {k: v for k, v in self.fields.items() if k == f"live:{uid}"}
        if token is not None or hasattr(plug, "cache_token"):
            # 外のファイルに書くステップ（書き出しなど）は、書いたあとの状態でキャッシュの鍵を作り直す。
            # → 同じ設定で実行し直したら書き直さず、ファイルを消したり書き換えたりしたら書き出し直す
            after = plug.cache_token(s["params"])
            if after != token:
                chain = _h({"prev": prev_chain, "key": s["key"], "v": plug.version, "p": s["params"], "tok": after})
        _CACHE[chain] = {"frame": out, "report": rep.to_dict(), "elapsed": el, "live": live, "fields": fields}
        while len(_CACHE) > CACHE_MAX:
            _CACHE.popitem(last=False)
        self.io[uid] = (frame, out)
        self.set(uid, status="done", progress=1.0, message="", report=rep.to_dict(), elapsed=el,
                 cached=False, views_out=views_of(out))
        self.emit("step", uid=uid, status="done", elapsed=el)
        return out, chain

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

    # ── データタブ用 ───────────────────────
    def table(self, ref: str, which: str, **kw) -> dict:
        if ref not in self.io:
            raise ValueError("このステップの結果がありません")
        fr = self.io[ref][0 if which == "in" else 1]
        if fr is None:
            raise ValueError("このステップの入力データはありません（読込より前）")
        return table_of(fr, **kw)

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
