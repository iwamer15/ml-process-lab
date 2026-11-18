"""ml-process-lab のサーバ（FastAPI）。

  uv run uvicorn server:app --host 127.0.0.1 --port 8100
"""

import asyncio
import json
import re
import shutil
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from mlab import plugin as PL
from mlab import runner
from mlab.data import (CACHE_DIR, DATA_DIR, RECIPES_DIR, discover, find_datasets, peek_columns, read_conditions, read_stl,
                       read_table, resolve_root, xyz_columns)
from mlab import dataset_spec as DS
from mlab.demo import make_dataset
from mlab.recipes import default_recipe
from mlab import replay as RP

app = FastAPI(title="ML Process Lab", version="0.1.0")
FRONT = Path(__file__).resolve().parents[1] / "frontend" / "dist"


class StepIn(BaseModel):
    uid: str
    key: str
    enabled: bool = True
    params: dict = Field(default_factory=dict)
    # 入力元のステップ（None = 根）。送られてこない古い形式は「並び順の一本道」として扱う（exclude_unset で区別）
    parent: str | None = None
    x: float | None = None     # 図の上の位置（実行には使わない。レシピ保存で残すため）
    y: float | None = None


class RunIn(BaseModel):
    steps: list[StepIn]


class CompareIn(BaseModel):
    uid: str
    key: str
    params: dict = Field(default_factory=dict)


class NewPluginIn(BaseModel):
    category: str
    file: str
    kind: str = "column"   # column / plain


class DatasetIn(BaseModel):
    root: str
    spec_text: str | None = None          # 保存前の dataset.yml を試すとき


class OverridesIn(BaseModel):
    root: str
    stl: dict[str, str | None] = Field(default_factory=dict)   # サンプル名 → 相対パス（空で指定を外す）


class SpecIn(BaseModel):
    root: str
    text: str


class PredictIn(BaseModel):
    model_file: str
    sample_path: str = ""      # サンプルのフォルダか結果 CSV（root と name を使う場合は空）
    root: str = ""             # データのフォルダ（データセットの組み立てどおりに STL を使う）
    name: str = ""             # そのフォルダのサンプル名
    out_dir: str = ""


class RecipeIn(BaseModel):
    name: str
    steps: list[StepIn]


def bad(msg: str, code: int = 400):
    raise HTTPException(code, msg)


def get_run(rid: str) -> runner.Run:
    r = runner.RUNS.get(rid)
    if r is None:
        bad("実行結果が見つかりません（サーバを再起動すると消えます）", 404)
    return r


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ── プラグイン ─────────────────────────────
@app.get("/api/catalog")
def catalog():
    c = PL.catalog()
    return {**c, "default_recipe": default_recipe(c)}


@app.post("/api/plugins/reload")
def reload_plugins():
    PL.scan(force=True)
    return catalog()


@app.get("/api/plugins/source")
def plugin_source(key: str):
    PL.scan()
    e = PL._REG.get(key)
    if e is None:
        bad("プラグインがありません", 404)
    return {"key": key, "file": str(e.path), "source": e.path.read_text("utf-8")}


@app.post("/api/plugins/new")
def new_plugin(body: NewPluginIn):
    if body.category not in PL.CATEGORY_INDEX or body.category == "load":
        bad("分類が不正です")
    stem = re.sub(r"[^0-9A-Za-z_]", "_", body.file).strip("_").lower()
    if not stem or stem[0].isdigit():
        bad("ファイル名は英字で始まる半角英数字と _ にしてください（例: sqrt_transform）")
    dst = PL.PLUGIN_DIR / body.category / f"{stem}.py"
    if dst.exists():
        bad(f"{dst.name} は既にあります")
    tpl = PL.PLUGIN_DIR / ("_template_transform.py" if body.kind == "column" else "_template_plugin.py")
    src = tpl.read_text("utf-8").replace('category = "normalize"', f'category = "{body.category}"') \
                                .replace('category = "feature"', f'category = "{body.category}"')
    dst.write_text(src, "utf-8")
    PL.scan()
    return {"file": str(dst), "key": f"{body.category}/{stem}"}


# ── データ ────────────────────────────────
@app.get("/api/datasets")
def datasets():
    return {"data_dir": str(DATA_DIR), "datasets": find_datasets()}


@app.post("/api/scan")
def scan(body: dict):
    try:
        root = resolve_root(body.get("root", ""))
        files = discover(root)
    except (ValueError, OSError) as e:
        bad(str(e))
    return {"root": str(root), "samples": [f.name for f in files],
            "columns": peek_columns(files[0]) if files else [],
            "conditions": sorted({k for f in files[:20] for k in read_conditions(f.conditions)})}


# ── データセットの組み立て（CSV と STL の対応付け。dataset_spec.py） ──────
@app.post("/api/dataset/preview")
def dataset_preview(body: DatasetIn):
    try:
        return DS.preview(resolve_root(body.root), body.spec_text)
    except (ValueError, OSError) as e:
        bad(str(e))


@app.post("/api/dataset/overrides")
def dataset_overrides(body: OverridesIn):
    """画面で選んだ STL を dataset_overrides.yml に保存して、最新の一覧を返す。"""
    try:
        root = resolve_root(body.root)
        DS.save_overrides(root, body.stl)
        return DS.preview(root)
    except (ValueError, OSError) as e:
        bad(str(e))


@app.get("/api/dataset/spec")
def dataset_spec_get(root: str):
    try:
        return DS.read_spec_text(resolve_root(root))
    except (ValueError, OSError) as e:
        bad(str(e))


@app.put("/api/dataset/spec")
def dataset_spec_put(body: SpecIn):
    """dataset.yml を保存（書き方に誤りがあれば保存せずにエラー）して、最新の一覧を返す。"""
    try:
        root = resolve_root(body.root)
        DS.save_spec_text(root, body.text)
        return DS.preview(root)
    except (ValueError, OSError) as e:
        bad(str(e))


# ── 読み込み前のデータを 3D で確認（実行しなくても見られる） ─────────────
PREVIEW_MAX_POINTS = 400_000      # ブラウザが重くならないよう、これより多い点は間引いて送る
PREVIEW_MAX_TRIS = 600_000        # STL の三角形の上限（超えたら間引く。形の確認には十分）


def _dataset_sample(root: str, name: str):
    res = DS.resolve(resolve_root(root))
    for s in res.samples:
        if s.name == name:
            return s
    bad(f"サンプル '{name}' が見つかりません", 404)


@app.get("/api/dataset/sample")
def dataset_sample_info(root: str, name: str):
    """サンプルの列・点数・STL の有無（3D 表示の選択肢用）。"""
    try:
        s = _dataset_sample(root, name)
        cols, data = read_table(s.csv)
    except (ValueError, OSError) as e:
        bad(str(e))
    ix = xyz_columns(cols)
    return {"name": s.name, "columns": [c for i, c in enumerate(cols) if i not in ix], "points": int(len(data)),
            "shown": int(min(len(data), PREVIEW_MAX_POINTS)), "has_stl": s.stl is not None}


@app.get("/api/dataset/field")
def dataset_field(root: str, name: str, col: str = ""):
    """[x, y, z, 値] × 点数 の float32。col が空なら x, y, z 以外の最初の列。"""
    try:
        s = _dataset_sample(root, name)
        cols, data = read_table(s.csv)
    except (ValueError, OSError) as e:
        bad(str(e))
    ix = xyz_columns(cols)
    vcols = [c for i, c in enumerate(cols) if i not in ix]
    col = col or (vcols[0] if vcols else "")
    v = data[:, cols.index(col)] if col in cols else np.zeros(len(data), np.float32)
    out = np.column_stack([data[:, ix], v]).astype("<f4")
    if len(out) > PREVIEW_MAX_POINTS:
        out = out[np.random.default_rng(0).choice(len(out), PREVIEW_MAX_POINTS, replace=False)]
    return Response(np.ascontiguousarray(out).tobytes(), media_type="application/octet-stream")


@app.get("/api/dataset/stl")
def dataset_stl(root: str, name: str):
    """STL の三角形の頂点 [x, y, z] × 3 × 三角形数 の float32（対応付けた STL）。"""
    s = _dataset_sample(root, name)
    if s.stl is None:
        bad("このサンプルには STL が対応付けられていません", 404)
    try:
        tris = read_stl(s.stl)
    except (ValueError, OSError) as e:
        bad(str(e))
    if len(tris) > PREVIEW_MAX_TRIS:
        tris = tris[:: int(np.ceil(len(tris) / PREVIEW_MAX_TRIS))]
    return Response(np.ascontiguousarray(tris, dtype="<f4").tobytes(), media_type="application/octet-stream")


@app.post("/api/demo")
def demo(body: dict):
    n, pts = int(body.get("samples", 12)), int(body.get("points", 100000))
    made = make_dataset(DATA_DIR / "demo", max(2, min(n, 200)), max(5000, min(pts, 2_000_000)))
    return {"root": "demo", "samples": made}


# ── 実行 ─────────────────────────────────
@app.post("/api/runs")
def start(body: RunIn):
    try:
        r = runner.start([s.model_dump(exclude_unset=True) for s in body.steps])
    except RuntimeError as e:
        bad(str(e), 409)
    return r.snapshot()


@app.post("/api/validate")
def validate(body: RunIn):
    """実行前の順番の点検。{uid: [{level, message}]}（画面のノードに注意として出す）"""
    return runner.validate([s.model_dump(exclude_unset=True) for s in body.steps])


@app.get("/api/runs/{rid}")
def snapshot(rid: str):
    return get_run(rid).snapshot()


@app.post("/api/runs/{rid}/cancel")
def cancel(rid: str):
    get_run(rid).cancel = True
    return {"ok": True}


@app.websocket("/ws/runs/{rid}")
async def ws_run(ws: WebSocket, rid: str, since: int = 0):
    """出来事を順に流す。実行が終わって全部送ったら閉じる。"""
    await ws.accept()
    run = runner.RUNS.get(rid)
    if run is None:
        await ws.close(code=4404)
        return
    seq = since
    try:
        while True:
            evs = run.events[seq:]
            if evs:
                seq += len(evs)
                await ws.send_text(json.dumps({"events": evs}, ensure_ascii=False, default=str))
            if run.status != "running" and seq >= len(run.events):
                await ws.send_text(json.dumps({"snapshot": run.snapshot()}, ensure_ascii=False, default=str))
                break
            await asyncio.sleep(0.15)
    except WebSocketDisconnect:
        return
    await ws.close()


@app.get("/api/runs/{rid}/field")
def field(rid: str, ref: str, which: str = "out", sample: str = "", col: str = "__target__"):
    try:
        buf = get_run(rid).field(ref, which, sample, col)
    except ValueError as e:
        bad(str(e))
    return Response(np.ascontiguousarray(buf).tobytes(), media_type="application/octet-stream")


@app.get("/api/runs/{rid}/table")
def table(rid: str, ref: str, which: str = "out", offset: int = 0, limit: int = 100,
          sample: str = "", sort: str = "", desc: bool = False):
    """「データ」タブ用: ステップの入力（in）／出力（out）の表を 1 ページ分。"""
    try:
        return get_run(rid).table(ref, which, offset=max(0, offset), limit=min(max(1, limit), 500),
                                  sample=sample, sort=sort, desc=desc)
    except ValueError as e:
        bad(str(e))


@app.post("/api/runs/{rid}/compare")
def compare(rid: str, body: CompareIn):
    try:
        return get_run(rid).compare(body.uid, body.key, body.params)
    except (ValueError, RuntimeError) as e:
        bad(str(e))


@app.delete("/api/cache")
def clear_cache():
    runner.clear_cache()
    freed = 0
    if CACHE_DIR.exists():
        freed = sum(p.stat().st_size for p in CACHE_DIR.rglob("*") if p.is_file())
        shutil.rmtree(CACHE_DIR, ignore_errors=True)
    return {"freed_mb": round(freed / 1e6, 1)}


# ── 保存したモデル・予測 ─────────────────────
SM_RESULTS = Path.home() / "surrogate-manager" / "data" / "results"


@app.get("/api/models")
def models():
    return RP.list_models()


@app.get("/api/output_dirs")
def output_dirs():
    """予測 CSV の出力先の候補。surrogate-manager があれば、その「フィールド可視化」で開ける場所を出す。"""
    out = [{"path": str(RP.RESULTS_DIR), "label": "ml-process-lab の data/results"}]
    if SM_RESULTS.parent.exists():
        out.insert(0, {"path": str(SM_RESULTS), "label": "surrogate-manager の data/results（フィールド可視化で開ける）"})
    return out


@app.post("/api/predict")
def predict(body: PredictIn):
    try:
        return RP.predict(body.model_file, body.sample_path, body.out_dir, body.root, body.name)
    except (ValueError, OSError, KeyError) as e:
        bad(str(e))


# ── レシピ ────────────────────────────────
@app.get("/api/recipes")
def recipes():
    if not RECIPES_DIR.exists():
        return []
    out = []
    for p in sorted(RECIPES_DIR.glob("*.json"), key=lambda p: -p.stat().st_mtime):
        try:
            out.append({"name": p.stem, "steps": json.loads(p.read_text("utf-8"))["steps"]})
        except (ValueError, KeyError):
            pass
    return out


@app.post("/api/recipes")
def save_recipe(body: RecipeIn):
    name = re.sub(r"[\\/:*?\"<>|]+", "_", body.name).strip()
    if not name:
        bad("名前を入れてください")
    RECIPES_DIR.mkdir(parents=True, exist_ok=True)
    (RECIPES_DIR / f"{name}.json").write_text(json.dumps({"name": name, "steps": [s.model_dump(exclude_unset=True) for s in body.steps]},
                                                         ensure_ascii=False, indent=1), "utf-8")
    return {"name": name}


# ── 画面（ビルド済みなら同じサーバで配信） ─────────
if FRONT.exists():
    app.mount("/assets", StaticFiles(directory=FRONT / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = FRONT / path
        return FileResponse(f if path and f.is_file() else FRONT / "index.html")
