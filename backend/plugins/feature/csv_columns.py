from mlab import P, Plugin
from mlab.featutil import feature_report


class CsvColumns(Plugin):
    name = "CSV の列を特徴量に"
    category = "feature"
    summary = "結果 CSV に入っている他の列（初期温度など）を、そのまま特徴量にする。"
    how = "読込時に「その他の列」として保持していた値を、特徴量の列にコピーする。"
    when = "解析の入力側の値が CSV に入っている場合。"
    caution = "目的変数と同時に計算される出力値（例: 凝固時間を予測するのに冷却速度を使う）を入れると、答えを見ながら学習することになる（リーク）。"
    params = [P("columns", "列名（カンマ区切り）", "text", "")]

    def run(self, frame, p, ctx):
        names = [c.strip() for c in p["columns"].split(",") if c.strip()]
        if not names:
            raise ValueError(f"列名を入れてください（使える列: {', '.join(frame.extra) or 'なし'}）")
        f = frame.copy()
        for c in names:
            if c not in f.extra:
                raise ValueError(f"列 '{c}' がありません（使える列: {', '.join(f.extra) or 'なし'}）")
            f.set_col(f"col_{c}", f.extra[c])
        feature_report(f, ctx, [f"col_{c}" for c in names])
        return f
