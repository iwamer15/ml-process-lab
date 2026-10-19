"""形状系の特徴量で共通に使う計算。"""

import numpy as np
from scipy import ndimage


def edt(sample) -> np.ndarray:
    """ボクセル格子の距離変換（各マスから金属の外までの距離 [mm]）。"""
    g = sample.grid()
    return ndimage.distance_transform_edt(g.occupancy(), sampling=g.pitch).astype(np.float32)
