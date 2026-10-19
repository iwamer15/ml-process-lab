"""画面なしで使う。

  python -m mlab run [レシピ.json] [--root データのフォルダ]   … パイプラインを実行（省略時は既定のレシピ）
  python -m mlab models                                     … 保存したモデルの一覧
  python -m mlab predict モデル.joblib サンプルのフォルダ [--out 出力先]   … 新しい形状を予測して CSV 出力
"""

import argparse
import json
import sys
import threading
import time
from pathlib import Path

from . import plugin as PL
from . import replay as RP
from . import runner
from .recipes import default_recipe


def cmd_run(a):
    if a.recipe:
        obj = json.loads(Path(a.recipe).read_text("utf-8"))
        steps = obj["steps"] if isinstance(obj, dict) else obj
    else:
        steps = default_recipe(PL.catalog())
    if a.root:
        for s in steps:
            if s["key"].startswith("load/"):
                s["params"]["root"] = a.root
    run = runner.Run(steps)
    th = threading.Thread(target=run.execute)
    th.start()
    seen = 0
    while True:
        alive = th.is_alive()
        for ev in run.events[seen:]:
            if ev["type"] == "step" and ev.get("status") in ("done", "error"):
                st = run.state[ev["uid"]]
                name = PL._REG[next(s["key"] for s in run.steps if s["uid"] == ev["uid"])].plugin.name
                print(f"{'完了' if ev['status'] == 'done' else 'エラー'}  {name}  {st['elapsed']:.1f} 秒"
                      + ("（キャッシュ）" if st.get("cached") else "") + (f"  {st['error']}" if st.get("error") else ""), flush=True)
            elif ev["type"] == "log":
                print("   ", ev["message"], flush=True)
        seen = len(run.events)
        if not alive:
            break
        time.sleep(0.5)
    print(f"\n結果: {run.status}  {time.time() - run.started:.1f} 秒")
    if run.error:
        print("エラー:", run.error); sys.exit(1)


def cmd_models(a):
    for m in RP.list_models():
        print(m)


def cmd_predict(a):
    print(json.dumps(RP.predict(a.model, a.sample, a.out or ""), ensure_ascii=False, indent=1))


def main():
    ap = argparse.ArgumentParser(prog="python -m mlab", description="ML Process Lab（画面なし）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run"); r.add_argument("recipe", nargs="?"); r.add_argument("--root"); r.set_defaults(fn=cmd_run)
    m = sub.add_parser("models"); m.set_defaults(fn=cmd_models)
    p = sub.add_parser("predict"); p.add_argument("model"); p.add_argument("sample"); p.add_argument("--out"); p.set_defaults(fn=cmd_predict)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
