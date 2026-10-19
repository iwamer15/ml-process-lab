"""最初に画面に出すパイプライン（既定のレシピ）。"""

DEFAULT = [
    ("load/cae_voxel", {}),
    ("preprocess/missing", {}),
    ("preprocess/outlier", {}),
    ("feature/coords", {}),
    ("feature/surface_distance", {}),
    ("feature/thickness", {}),
    ("feature/fill_ratio", {}),
    ("feature/conditions", {}),
    ("analysis/overview", {}),
    ("split/by_sample", {}),
    ("split/point_sample", {}),
    ("standardize/zscore", {}),
    ("model/ridge", {}),
    ("model/hist_gb", {}),
    ("model/mlp", {}),
    ("evaluate/metrics", {}),
    ("evaluate/full_points", {}),
    ("evaluate/save_model", {}),
]


def default_recipe(catalog: dict) -> list[dict]:
    known = {p["key"]: p for p in catalog["plugins"]}
    out = []
    for i, (k, over) in enumerate(DEFAULT):
        if k in known:
            d = {pp["name"]: pp["default"] for pp in known[k]["params"]}
            out.append({"uid": f"s{i + 1}", "key": k, "enabled": True, "params": {**d, **over}})
    return out
