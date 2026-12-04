"""フロアマップ表示・編集機能。

- みんレポの「全台データ一覧（?kishu=all）」から取得した差枚を、台番号ごとに色分けして表示する。
- 台の配置（台番号と位置）は floor_layouts/<店舗名>.json に保存し、画面上でドラッグ等で調整できる。
"""
import os
import json
import math
import tkinter as tk
from tkinter import ttk, messagebox, simpledialog, filedialog

import pandas as pd

try:
    from PIL import Image, ImageTk
except Exception:  # PIL が無くても背景画像以外は動く
    Image = ImageTk = None


CSV_DIR = "csv_data"
LAYOUT_DIR = "floor_layouts"
ALL_MACHINES_SUFFIX = "_all_machines.csv"

CELL_W = 60        # 1台の大きさ（倍率100%のときの画面px）
CELL_H = 50
OLD_CELL_W = 46    # 以前のバージョンの大きさ（保存済み配置の背景画像の補正用）
MARGIN = 20

# 差枚の色分け（上から順に判定）
DIFF_LEVELS = [
    (3000, "#ff2a2a", "3000枚以上"),
    (1500, "#ff9a1f", "1500枚以上"),
    (750, "#ffef3a", "750枚以上"),
]
COLOR_NORMAL = "#cfe0f1"     # データあり・750枚未満
COLOR_NODATA = "#ffffff"     # その日のデータに台番号が無い
COLOR_SELECT = "#1a5fd0"
COLOR_HILITE = "#1a5fd0"     # 同じ機種を強調するときの枠
FONT = "Meiryo UI"
COLOR_DUP = "#d00000"


# ---------------------------------------------------------------- データ

def safe_name(store_name):
    return "".join(c for c in store_name if c not in r'\/:*?"<>|')


def to_int(val):
    if val is None:
        return None
    s = str(val).strip().replace(",", "").replace("+", "").replace("▲", "-").replace("▼", "-")
    s = s.translate(str.maketrans("０１２３４５６７８９－", "0123456789-"))
    try:
        return int(float(s))
    except ValueError:
        return None


def parse_all_machines(soup, date_label):
    """?kishu=all ページの表（機種, 台番, 差枚, G数, 出率）を読み取る。"""
    rows = []
    for table in soup.select(".table_wrap table"):
        for tr in table.find_all("tr"):
            tds = tr.find_all("td")
            if len(tds) < 4:
                continue
            num = to_int(tds[1].text)
            if num is None:
                continue
            rows.append({
                "日付": date_label,
                "台番号": num,
                "機種名": tds[0].text.strip(),
                "差枚数": to_int(tds[2].text),
                "G数": to_int(tds[3].text),
                "出率": tds[4].text.strip() if len(tds) > 4 else "",
            })
    return rows


def all_machines_csv_path(store_name):
    return os.path.join(os.getcwd(), CSV_DIR, safe_name(store_name) + ALL_MACHINES_SUFFIX)


def save_all_machines(store_name, date_label, rows):
    """全台データを店舗ごとのCSVに蓄積する（同じ日付は上書き）。"""
    if not rows:
        return
    os.makedirs(os.path.join(os.getcwd(), CSV_DIR), exist_ok=True)
    path = all_machines_csv_path(store_name)
    df = pd.DataFrame(rows).drop_duplicates(subset=["台番号"])
    if os.path.exists(path):
        try:
            old = pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
            old = old[old["日付"] != date_label]
            df = pd.concat([old, df], ignore_index=True)
        except Exception as e:
            print("全台CSVの読み込みに失敗したため上書きします:", e)
    df.to_csv(path, index=False, encoding="utf-8-sig")


def date_sort_key(lbl):
    import datetime
    try:
        m, d = map(int, str(lbl).split("/"))
        now = datetime.date.today()
        y = now.year - (1 if m > now.month + 2 else 0)
        return datetime.date(y, m, d)
    except Exception:
        return datetime.date(1900, 1, 1)


def short_name(name):
    """セルに表示する短い機種名。"""
    s = str(name)
    for p in ("Lスマスロ", "Lパチスロ", "スマスロ", "パチスロ", "スロット"):
        if s.startswith(p) and len(s) > len(p):
            s = s[len(p):]
            break
    if s.startswith("L") and len(s) > 2:
        s = s[1:]
    s = s.strip(" 　")
    return s[:4] + ("\n" + s[4:8] if len(s) > 4 else "")


# ---------------------------------------------------------------- 配置

def seq(a, b, skip49=True):
    """a〜b の台番号（4・9 を含む番号は飛ばす）。"""
    return [n for n in range(a, b + 1)
            if not (skip49 and ("4" in str(n) or "9" in str(n)))]


def make_island(x0, y0, nums, vertical=False, rows=2, uturn=True):
    """島（1列 or 背中合わせ2列）のセルを作る。2列のときは片側を進んで折り返す。"""
    cells = []
    if rows == 1:
        for i, n in enumerate(nums):
            cells.append({"num": n, "x": x0 + (0 if vertical else i), "y": y0 + (i if vertical else 0)})
        return cells
    half = math.ceil(len(nums) / 2)
    first, second = nums[:half], nums[half:]
    for i, n in enumerate(first):
        cells.append({"num": n, "x": x0 + (0 if vertical else i), "y": y0 + (i if vertical else 0)})
    for j, n in enumerate(second):
        k = (half - 1 - j) if uturn else j
        cells.append({"num": n, "x": x0 + (1 if vertical else k), "y": y0 + (k if vertical else 1)})
    return cells


def make_round(cx, cy, nums, radius_px=None, a0=None, a1=None):
    """円卓のセルを作る。cx, cy は中心（グリッド単位）。
    a0, a1（度。0=右, 90=下, 時計回り）を指定すると、その範囲の弧（円卓の一部）にだけ並べる。
    指定しないときは、下から時計回りに1周。
    radius_px（画面px）を指定したときは、その大きさのまま並べる。入りきらない分は内側にもう1周ずつ並べる
    （以前は円を大きくしていたため、台が地図の外まで広がってしまうことがあった）。"""
    n = max(len(nums), 1)
    if a0 is None or a1 is None:
        start, span, full = math.pi / 2, 2 * math.pi, True
    else:
        start = math.radians(a0)
        span = math.radians((a1 - a0) % 360 or 360)
        full = False
    if radius_px is None:
        r = max(n * CELL_W * 1.15 / span, CELL_W)
    else:
        r = max(radius_px, CELL_W * 0.8)     # 描いた大きさのまま（入りきらないときは間隔を詰める。通路には出さない）
    rings = [(r, n)]
    cells = []
    k = 0
    for r, cnt in rings:
        for i in range(cnt):
            a = start + span * (i / cnt if full else (i + 0.5) / cnt)
            cells.append({"num": nums[k],
                          "x": round(cx + r * math.cos(a) / CELL_W - 0.5, 3),
                          "y": round(cy + r * math.sin(a) / CELL_H - 0.5, 3)})
            k += 1
    return cells


# ---- キクヤ島店（フロアマップ画像 640x905px の座標で定義）
KIKUYA_MAP_IMAGE = os.path.join(LAYOUT_DIR, "キクヤ島店_floormap.webp")
KIKUYA_SCALE = 5.0 * CELL_W / 46          # 画像1px → 画面px
KIKUYA_ORIGIN = (60, 170)   # この画像座標を配置の左上(0,0)にする


KIKUYA_ROWS = [
    # ===== 左ブロック（ハナハナ・ジャグラー・沖ドキ）
    (248.0, [(71, 250, seq(1232, 1265), False)]),                        # ニューキングV（19）
    (283.0, [(71, 156, seq(1221, 1231), True)]),                         # ニューキングV（9）
    (303.0, [(71, 156, seq(1211, 1220), False)]),                        # ネオアイムEX
    (339.0, [(71, 118, seq(1205, 1210), True),                           # ゴーゴー3
             (118, 156, seq(1200, 1203), True)]),                        # ジャグラーガールズSS
    (359.0, [(71, 156, seq(1162, 1172), False)]),                        # ドラゴンハナハナ（9）
    (399.0, [(71, 101, seq(1158, 1161), True),                           # ドラゴンハナハナ（3）
             (101, 156, seq(1151, 1157), True),                          # キングハナハナ（6）
             (184, 250, seq(1132, 1150), True)]),                        # キングハナハナ（7）
    (418.0, [(71, 156, seq(1121, 1131), True),                           # 沖ドキGOR（9）
             (184, 259, seq(1111, 1120), True)]),                        # 沖ドキGOR（8）
    (458.0, [(71, 250, seq(1077, 1110), True)]),                         # 沖ドキGOR（19）
    (478.0, [(71, 147, seq(1053, 1062), False),                          # 沖ドキBLACK（8）
             (147, 250, seq(1063, 1076), False)]),                       # 沖ドキGOR（11）
    (518.0, [(71, 156, seq(1032, 1052), True),                           # 沖ドキBLACK（9）
             (156, 259, seq(1018, 1031), True)]),                        # 沖ドキGOR（11）
    # ===== 中央ブロック
    (248.0, [(280, 377, seq(586, 607), True),                            # モンハン
             (377, 467, seq(575, 585), True)]),                          # モンキーターンV
    (283.0, [(382, 430, seq(563, 568), False),                           # L北斗の拳
             (430, 467, seq(570, 573), False)]),                         # 北斗 転生の章2
    (302.0, [(382, 467, seq(553, 562), True)]),                          # バラエティ（8）
    (339.0, [(382, 467, seq(532, 552), False)]),                         # バラエティ（9）
    (359.0, [(382, 467, seq(521, 531), True)]),                          # L東京喰種（9）
    (399.0, [(290, 467, seq(371, 503), True)]),                          # L東京喰種（19）
    (418.0, [(280, 374, seq(336, 357), False),                           # カバネリ
             (374, 467, seq(358, 370), False)]),                         # 戦国乙女5
    (458.0, [(280, 467, seq(311, 335), False)]),                         # リコリス・リコイル
    # ===== 右ブロック
    (188.0, [(527, 607, seq(1565, 1575), False)]),                       # SAO II
    (228.0, [(536, 571, seq(1515, 1518), True),                          # 彼女、お借りします
             (571, 607, seq(1510, 1513), True)]),                        # からくりサーカス2
    (248.0, [(555, 607, seq(1520, 1526), False)]),                       # ヴァルヴレイヴ2
    (358.0, [(510, 607, seq(1527, 1550), True)]),                        # ゴジラ対エヴァ2
    (378.0, [(474, 510, seq(1381, 1385), False),                         # 喰霊
             (510, 554, seq(1386, 1501), False),                         # 獣王
             (554, 590, seq(1502, 1506), False),                         # 禁書目録2
             (590, 607, seq(1507, 1508), False)]),                       # Vivy
    (414.0, [(519, 571, seq(1373, 1380), True),                          # 真打 吉宗
             (571, 607, seq(1368, 1372), True)]),                        # バジリスク絆2 天膳
    (434.0, [(519, 607, seq(1356, 1367), False)]),                       # 青春ブタ野郎
    (474.0, [(536, 607, seq(1336, 1355), True)]),                        # 聖闘士星矢
    (493.0, [(536, 571, seq(1326, 1330), False),                         # SAO GGO
             (571, 607, seq(1331, 1335), False)]),                       # ラグナドール
]
KIKUYA_ROUNDS = [
    (215, 322, 26, seq(1173, 1188)),   # 円卓: キングハナハナ
    (322, 322, 26, seq(505, 520)),     # 円卓: カバネリ
    (570, 305, 26, seq(1551, 1563)),   # 円卓: ミリオンゴッド
]


def kikuya_shapes():
    """キクヤ島店の島の形（フロアマップ画像の帯の位置から）。画面px。"""
    S = KIKUYA_SCALE
    ox, oy = KIKUYA_ORIGIN
    out = []
    for y, segs in KIKUYA_ROWS:
        for x0, x1, nums, rev in segs:
            out.append({"t": "rect", "x": round((x0 - ox) * S, 1), "y": round((y - 9 - oy) * S, 1),
                        "w": round((x1 - x0) * S, 1), "h": round(18 * S, 1)})
    for cx, cy, r, nums in KIKUYA_ROUNDS:
        out.append({"t": "arc", "cx": round((cx - ox) * S, 1), "cy": round((cy - oy) * S, 1),
                    "r0": round((r - 7) * S, 1), "r1": round((r + 7) * S, 1), "a0": None, "a1": None})
    return out


def kikuya_shima_seed():
    """キクヤ島店のスロット（46枚）380台の初期配置。
    フロアマップ画像の各列・円卓の位置に、みんレポの台番号を並びどおりに割り当てる。
    各行: (y, [(x開始, x終了, 台番号リスト, 右→左なら True), ...])  ※座標は画像px
    """
    S = KIKUYA_SCALE
    ox, oy = KIKUYA_ORIGIN

    def gx(mx):
        return (mx - ox) * S / CELL_W

    def gy(my):
        return (my - oy) * S / CELL_H

    rows, rounds = KIKUYA_ROWS, KIKUYA_ROUNDS
    cw = CELL_W / S            # セル1台の幅（画像px）
    ch = CELL_H / S
    # 背中合わせの2列は、セルがぴったり接するように上下に寄せる
    def block(segs):
        x = segs[0][0]
        return 0 if x < 270 else (1 if x < 472 else 2)

    snap = {}
    for blk in range(3):
        ys = sorted({y for y, segs in rows if block(segs) == blk})
        i = 0
        while i < len(ys) - 1:
            if ys[i + 1] - ys[i] <= 22:   # 間隔が狭い2列＝背中合わせ
                mid = (ys[i] + ys[i + 1]) / 2
                snap[(blk, ys[i])], snap[(blk, ys[i + 1])] = mid - ch / 2, mid + ch / 2
                i += 2
            else:
                i += 1
    cells = []
    for y, segs in rows:
        y = snap.get((block(segs), y), y)
        placed = []   # [中心x(画像px), 台番号]
        for x0, x1, nums, rev in segs:
            step = (x1 - x0) / len(nums)
            for i, n in enumerate(nums):
                k = len(nums) - 1 - i if rev else i
                placed.append([x0 + step * (k + 0.5), n])
        # 台数に対して列が短い所は、重ならないように左右へ広げる
        placed.sort()
        push = 0.0
        for a, b in zip(placed, placed[1:]):
            if b[0] - a[0] < cw:
                push += cw - (b[0] - a[0])
                b[0] = a[0] + cw
        for cx, n in placed:
            cells.append({"num": n, "x": round(gx(cx - push / 2) - 0.5, 3), "y": round(gy(y) - 0.5, 3)})
    for cx, cy, r, nums in rounds:
        cells += make_round(gx(cx), gy(cy), nums, radius_px=r * S)
    bg = {"path": KIKUYA_MAP_IMAGE, "x": -ox * S, "y": -oy * S, "scale": S, "alpha": 0.3}
    out = {"cells": cells, "labels": [], "background": bg}
    from floor_import import shapes_from_cells
    out["shapes"] = shapes_from_cells(cells)
    return out


SEEDS = {"キクヤ島": kikuya_shima_seed}


def layout_path(store_name):
    return os.path.join(os.getcwd(), LAYOUT_DIR, safe_name(store_name) + ".json")


FLOOR_KEYS = ("cells", "labels", "background", "banks", "bank_options", "cell_size")


def _fix_floor(fl, i, migrate=True):
    """1フロア分の配置をそろえる（読み込むときは、古い大きさで保存した背景画像の補正も）。"""
    fl.setdefault("cells", [])
    fl.setdefault("labels", [])
    fl.setdefault("background", None)
    fl.setdefault("id", f"f{i + 1}")
    fl.setdefault("name", f"{i + 1}F")
    old_w = (fl.get("cell_size") or [OLD_CELL_W])[0]
    if migrate and old_w != CELL_W and fl.get("background"):
        k = CELL_W / old_w
        bg = fl["background"]
        bg["scale"] = bg.get("scale", 1.0) * k
        bg["x"] = bg.get("x", 0) * k
        bg["y"] = bg.get("y", 0) * k
    fl["cell_size"] = [CELL_W, CELL_H]
    return fl


def seed_layout(store_name):
    for key, fn in SEEDS.items():
        if key in store_name:
            return fn()
    return {"cells": [], "labels": [], "background": None}


def load_doc(store_name):
    """店舗の配置（フロアごと）。戻り値 ({"floors": [...]}, 保存済みか)。
    以前の1フロアだけの保存ファイルは、そのまま「1F」として読む。"""
    path = layout_path(store_name)
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if "floors" not in data:
                data = {"floors": [{k: data[k] for k in FLOOR_KEYS if k in data}]}
            data["floors"] = [_fix_floor(fl, i) for i, fl in enumerate(data["floors"])] or [_fix_floor({}, 0)]
            return data, True
        except Exception as e:
            print("レイアウト読み込み失敗:", e)
    return {"floors": [_fix_floor(seed_layout(store_name), 0)]}, False


def save_doc(store_name, doc):
    for i, fl in enumerate(doc.get("floors", [])):
        _fix_floor(fl, i, migrate=False)      # 保存するときは大きさの補正をしない（今の大きさで作ったもの）
    os.makedirs(os.path.join(os.getcwd(), LAYOUT_DIR), exist_ok=True)
    with open(layout_path(store_name), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)


def load_layout(store_name):
    """（従来の画面用）1F の配置だけ返す。"""
    doc, saved = load_doc(store_name)
    return doc["floors"][0], saved


def save_layout(store_name, layout):
    """（従来の画面用）1F を置き換えて保存する。ほかのフロアは残す。"""
    doc, _ = load_doc(store_name)
    keep = {k: doc["floors"][0].get(k) for k in ("id", "name")}
    doc["floors"][0] = {**layout, **keep}
    save_doc(store_name, doc)


def stitch_images(base_path, add_path, side, dest):
    """base の右（side="right"）か下（"below"）に add をつなげて dest に保存する。
    base は元の位置のまま（左上0,0）なので、すでに置いた台とずれない。add は接する辺の長さに合わせて拡大縮小する。"""
    a = Image.open(base_path).convert("RGB")
    b = Image.open(add_path).convert("RGB")
    if side == "right":
        b = b.resize((max(1, round(b.width * a.height / b.height)), a.height), Image.LANCZOS)
        out = Image.new("RGB", (a.width + b.width, a.height), "white")
        out.paste(a, (0, 0))
        out.paste(b, (a.width, 0))
    else:
        b = b.resize((a.width, max(1, round(b.height * a.width / b.width))), Image.LANCZOS)
        out = Image.new("RGB", (a.width, a.height + b.height), "white")
        out.paste(a, (0, 0))
        out.paste(b, (0, a.height))
    out.save(dest)
    return dest


def list_stores():
    names = set()
    d = os.path.join(os.getcwd(), CSV_DIR)
    if os.path.isdir(d):
        for fn in os.listdir(d):
            if fn.endswith(ALL_MACHINES_SUFFIX):
                names.add(fn[:-len(ALL_MACHINES_SUFFIX)])
    d = os.path.join(os.getcwd(), LAYOUT_DIR)
    if os.path.isdir(d):
        for fn in os.listdir(d):
            if fn.endswith(".json"):
                names.add(fn[:-5])
    return sorted(names)


def blend(color, k):
    """color を白に k だけ近づける（0=そのまま, 1=白）。"""
    r, g, b = int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)
    r, g, b = (int(v + (255 - v) * k) for v in (r, g, b))
    return f"#{r:02x}{g:02x}{b:02x}"


def num_or_none(v):
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def short_line(name, n=6):
    s = short_name(name).replace("\n", "")
    return s[:n]


def diff_color(diff):
    if diff is None:
        return COLOR_NORMAL
    for th, color, _ in DIFF_LEVELS:
        if diff >= th:
            return color
    return COLOR_NORMAL


# ---------------------------------------------------------------- 画面

class FloorMapWindow(tk.Toplevel):
    def __init__(self, master, store_name=None):
        super().__init__(master)
        self.title("フロアマップ（差枚表示）")
        self.geometry("1400x900")
        self.minsize(900, 600)

        self.store = None
        self.layout = {"cells": [], "labels": [], "background": None}
        self.data = None            # 全台CSVのDataFrame
        self.day = {}               # 台番号 -> 行(dict)
        self.zoom = 1.0
        self.selected = set()       # セルの index
        self.dirty = False
        self._drag = None
        self._bg_src = None
        self._bg_tk = None
        self.hilite_model = None    # クリックで強調している機種
        self._tip = None            # マウスを乗せたときの吹き出し
        self._tip_num = None

        self._build_ui()
        stores = list_stores()
        if store_name and store_name not in stores:
            stores.insert(0, store_name)
        if not stores:
            stores = ["キクヤ島店"]
        self.store_combo["values"] = stores
        self.store_var.set(store_name if store_name else stores[0])
        self.load_store()
        self.protocol("WM_DELETE_WINDOW", self.on_close)

    # ---------- UI
    def _build_ui(self):
        st = ttk.Style(self)
        st.configure("FM.TButton", font=(FONT, 10), padding=(8, 3))
        st.configure("FMBig.TButton", font=(FONT, 11, "bold"), padding=(10, 4))
        st.configure("FM.TLabel", font=(FONT, 10))
        st.configure("FMHead.TLabel", font=(FONT, 10, "bold"))
        st.configure("FM.TCheckbutton", font=(FONT, 10))
        st.configure("FMEdit.Toolbutton", font=(FONT, 11, "bold"), padding=(12, 4))
        st.configure("FM.TLabelframe.Label", font=(FONT, 9, "bold"), foreground="#555")
        st.configure("FMHint.TLabel", font=(FONT, 10), background="#fff6d6", foreground="#5a4500", padding=(8, 4))

        # ===== 上段: 見る（店舗・日付・表示・ズーム）
        top = ttk.Frame(self, padding=(10, 8, 10, 4))
        top.pack(fill=tk.X)
        self._top = top
        ttk.Label(top, text="店舗", style="FMHead.TLabel").pack(side=tk.LEFT)
        self.store_var = tk.StringVar()
        self.store_combo = ttk.Combobox(top, textvariable=self.store_var, width=16, font=(FONT, 11))
        self.store_combo.pack(side=tk.LEFT, padx=(4, 16))
        self.store_combo.bind("<<ComboboxSelected>>", lambda e: self.load_store())
        self.store_combo.bind("<Return>", lambda e: self.load_store())

        ttk.Label(top, text="日付", style="FMHead.TLabel").pack(side=tk.LEFT)
        ttk.Button(top, text="◀ 前日", style="FM.TButton", command=lambda: self.step_date(-1)).pack(side=tk.LEFT, padx=(4, 2))
        self.date_var = tk.StringVar()
        self.date_combo = ttk.Combobox(top, textvariable=self.date_var, width=7, state="readonly",
                                       font=(FONT, 12, "bold"), justify="center")
        self.date_combo.pack(side=tk.LEFT, padx=2)
        self.date_combo.bind("<<ComboboxSelected>>", lambda e: self.select_date())
        ttk.Button(top, text="翌日 ▶", style="FM.TButton", command=lambda: self.step_date(1)).pack(side=tk.LEFT, padx=(2, 16))

        ttk.Label(top, text="台の表示", style="FMHead.TLabel").pack(side=tk.LEFT)
        self.show_var = tk.StringVar(value="機種名＋差枚")
        cb = ttk.Combobox(top, textvariable=self.show_var, values=["機種名＋差枚", "機種名", "差枚"],
                          width=10, state="readonly", font=(FONT, 10))
        cb.pack(side=tk.LEFT, padx=(4, 16))
        cb.bind("<<ComboboxSelected>>", lambda e: self.redraw())

        ttk.Button(top, text="－", width=3, style="FM.TButton", command=lambda: self.zoom_by(1 / 1.2)).pack(side=tk.LEFT)
        self.zoom_label = ttk.Label(top, text="100%", width=5, anchor="center", style="FM.TLabel")
        self.zoom_label.pack(side=tk.LEFT)
        ttk.Button(top, text="＋", width=3, style="FM.TButton", command=lambda: self.zoom_by(1.2)).pack(side=tk.LEFT)
        ttk.Button(top, text="全体を表示", style="FM.TButton", command=self.fit).pack(side=tk.LEFT, padx=(4, 12))
        self.show_bg_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(top, text="マップ画像を表示", variable=self.show_bg_var, style="FM.TCheckbutton",
                        command=self.redraw).pack(side=tk.LEFT)

        ttk.Button(top, text="保存", style="FMBig.TButton", command=self.save).pack(side=tk.RIGHT)
        self.edit_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(top, text="✎ 配置を編集", variable=self.edit_var, style="FMEdit.Toolbutton",
                        command=self.on_edit_toggle).pack(side=tk.RIGHT, padx=(0, 8))

        # ===== 凡例・その日の集計
        info = ttk.Frame(self, padding=(10, 0, 10, 4))
        info.pack(fill=tk.X)
        legend = tk.Canvas(info, height=24, width=560, highlightthickness=0, background=self.cget("background"))
        legend.pack(side=tk.LEFT)
        x = 0
        for _, color, text in DIFF_LEVELS + [(None, COLOR_NORMAL, "750枚未満"), (None, COLOR_NODATA, "データなし")]:
            legend.create_rectangle(x, 3, x + 22, 21, fill=color, outline="#888")
            legend.create_text(x + 27, 12, text=text, anchor="w", font=(FONT, 10))
            x += 110
        self.day_stats_var = tk.StringVar()
        ttk.Label(info, textvariable=self.day_stats_var, style="FMHead.TLabel").pack(side=tk.LEFT, padx=(10, 0))

        # ===== 編集ツール（編集モードのときだけ表示）
        self.edit_bar = ttk.Frame(self, padding=(10, 0, 10, 4))
        g1 = ttk.LabelFrame(self.edit_bar, text="台を作る・増やす", style="FM.TLabelframe", padding=(6, 2))
        g1.grid(row=0, column=0, sticky="w", padx=(0, 6), pady=(0, 2))
        ttk.Button(g1, text="マップ画像から作成…", style="FM.TButton", command=self.open_import).pack(side=tk.LEFT)
        ttk.Button(g1, text="島・円卓を追加", style="FM.TButton", command=self.add_island_dialog).pack(side=tk.LEFT, padx=2)
        ttk.Button(g1, text="未配置の台を追加", style="FM.TButton", command=self.add_unplaced).pack(side=tk.LEFT)
        g2 = ttk.LabelFrame(self.edit_bar, text="選んだ台", style="FM.TLabelframe", padding=(6, 2))
        g2.grid(row=0, column=1, sticky="w", padx=(0, 6), pady=(0, 2))
        ttk.Button(g2, text="番号をずらす", style="FM.TButton", command=self.shift_numbers).pack(side=tk.LEFT)
        ttk.Button(g2, text="連番で振り直し", style="FM.TButton", command=self.renumber).pack(side=tk.LEFT, padx=2)
        ttk.Button(g2, text="削除", style="FM.TButton", command=self.delete_selected).pack(side=tk.LEFT)
        g3 = ttk.LabelFrame(self.edit_bar, text="背景のマップ画像", style="FM.TLabelframe", padding=(6, 2))
        g3.grid(row=1, column=0, columnspan=2, sticky="w", padx=(0, 6), pady=(0, 2))
        ttk.Button(g3, text="画像を選ぶ…", style="FM.TButton", command=self.choose_background).pack(side=tk.LEFT)
        self.bg_move_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(g3, text="画像を動かす", variable=self.bg_move_var, style="FM.TCheckbutton").pack(side=tk.LEFT, padx=4)
        ttk.Label(g3, text="大きさ", style="FM.TLabel").pack(side=tk.LEFT)
        self.bg_scale_var = tk.DoubleVar(value=1.0)
        ttk.Spinbox(g3, from_=0.1, to=20, increment=0.05, width=5, font=(FONT, 10),
                    textvariable=self.bg_scale_var, command=self.on_bg_change).pack(side=tk.LEFT, padx=2)
        ttk.Label(g3, text="濃さ", style="FM.TLabel").pack(side=tk.LEFT, padx=(6, 0))
        self.bg_alpha_var = tk.DoubleVar(value=0.5)
        ttk.Scale(g3, from_=0.0, to=1.0, variable=self.bg_alpha_var, length=90,
                  command=lambda v: self.on_bg_change()).pack(side=tk.LEFT, padx=2)
        ttk.Button(g3, text="外す", style="FM.TButton", command=self.clear_background).pack(side=tk.LEFT, padx=(4, 0))
        g4 = ttk.LabelFrame(self.edit_bar, text="その他", style="FM.TLabelframe", padding=(6, 2))
        g4.grid(row=0, column=2, sticky="w", padx=(0, 6), pady=(0, 2))
        ttk.Button(g4, text="文字を追加", style="FM.TButton", command=self.add_label).pack(side=tk.LEFT)
        ttk.Button(g4, text="初期配置に戻す", style="FM.TButton", command=self.reset_layout).pack(side=tk.LEFT, padx=2)

        # ===== 操作のヒント
        self.hint_var = tk.StringVar()
        self.hint = ttk.Label(self, textvariable=self.hint_var, style="FMHint.TLabel", anchor="w")
        self.hint.pack(fill=tk.X, padx=10, pady=(0, 4))

        # ===== キャンバス
        body = ttk.Frame(self)
        body.pack(fill=tk.BOTH, expand=True)
        self._body = body
        self.canvas = tk.Canvas(body, background="#f7f7f5", highlightthickness=0)
        xs = ttk.Scrollbar(body, orient=tk.HORIZONTAL, command=self.canvas.xview)
        ys = ttk.Scrollbar(body, orient=tk.VERTICAL, command=self.canvas.yview)
        self.canvas.configure(xscrollcommand=xs.set, yscrollcommand=ys.set)
        self.canvas.grid(row=0, column=0, sticky="nsew")
        ys.grid(row=0, column=1, sticky="ns")
        xs.grid(row=1, column=0, sticky="ew")
        body.rowconfigure(0, weight=1)
        body.columnconfigure(0, weight=1)

        # ===== 下段: 状態
        bottom = ttk.Frame(self, padding=(10, 4))
        bottom.pack(fill=tk.X)
        self.status_var = tk.StringVar()
        ttk.Label(bottom, textvariable=self.status_var, style="FM.TLabel").pack(side=tk.LEFT)
        self.summary_var = tk.StringVar()
        ttk.Label(bottom, textvariable=self.summary_var, style="FM.TLabel", foreground="gray").pack(side=tk.RIGHT)

        c = self.canvas
        c.bind("<ButtonPress-1>", self.on_press)
        c.bind("<B1-Motion>", self.on_motion)
        c.bind("<ButtonRelease-1>", self.on_release)
        c.bind("<Double-Button-1>", self.on_double)
        c.bind("<Button-3>", self.on_right_click)
        c.bind("<Motion>", self.on_hover)
        c.bind("<Leave>", lambda e: self.hide_tip())
        c.bind("<ButtonPress-2>", lambda e: c.scan_mark(e.x, e.y))
        c.bind("<B2-Motion>", lambda e: c.scan_dragto(e.x, e.y, gain=1))
        c.bind("<MouseWheel>", lambda e: self.zoom_by(1.15 if e.delta > 0 else 1 / 1.15, e.x, e.y))
        c.bind("<Shift-MouseWheel>", lambda e: c.yview_scroll(-int(e.delta / 120) * 2, "units"))
        c.bind("<Control-MouseWheel>", lambda e: c.xview_scroll(-int(e.delta / 120) * 2, "units"))
        self.bind("<Delete>", lambda e: self.delete_selected())
        for key, (dx, dy) in {"<Left>": (-1, 0), "<Right>": (1, 0), "<Up>": (0, -1), "<Down>": (0, 1)}.items():
            self.bind(key, lambda e, dx=dx, dy=dy: self.on_arrow(dx, dy))
            self.bind("<Shift-" + key[1:], lambda e, dx=dx, dy=dy: self.nudge(dx / 4, dy / 4))
        self.bind("<Prior>", lambda e: self.step_date(-1))
        self.bind("<Next>", lambda e: self.step_date(1))
        self.bind("<Control-s>", lambda e: self.save())
        self.bind("<plus>", lambda e: self.zoom_by(1.2))
        self.bind("<minus>", lambda e: self.zoom_by(1 / 1.2))
        self.bind("<Escape>", lambda e: self.clear_focus())
        self.update_hint()

    # ---------- 店舗・データ
    def load_store(self):
        name = self.store_var.get().strip()
        if not name or name == self.store:
            return
        if self.dirty and not self.confirm_discard():
            self.store_var.set(self.store)
            return
        self.store = name
        self.layout, saved = load_layout(name)
        self.dirty = not saved and bool(self.layout["cells"])
        self.selected = set()
        bg = self.layout.get("background") or {}
        self.bg_scale_var.set(bg.get("scale", 1.0))
        self.bg_alpha_var.set(bg.get("alpha", 0.5))
        self._load_bg_image()
        self.data = None
        path = all_machines_csv_path(name)
        dates = []
        if os.path.exists(path):
            try:
                self.data = pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
                dates = sorted(self.data["日付"].dropna().unique(), key=date_sort_key, reverse=True)
            except Exception as e:
                messagebox.showerror("エラー", f"全台データの読み込みに失敗しました:\n{e}", parent=self)
        self.date_combo["values"] = dates
        self.date_var.set(dates[0] if dates else "")
        if not dates:
            self.status_var.set("全台データがありません。メイン画面で「全台データ（フロアマップ用）も取得」をオンにしてデータ取得してください。")
        self.select_date()
        self.hilite_model = None
        self.after(100, lambda: self.fit(min_zoom=1.0))

    def fit(self, min_zoom=0.0):
        """配置全体が画面に収まる倍率にして、台のある所を表示する。"""
        cells = self.layout["cells"]
        if not cells:
            return
        self.update_idletasks()
        w = max(self.canvas.winfo_width(), 200) - MARGIN * 3
        h = max(self.canvas.winfo_height(), 200) - MARGIN * 3
        x0 = min(c["x"] for c in cells)
        y0 = min(c["y"] for c in cells)
        gw = (max(c["x"] for c in cells) + 1 - x0) * CELL_W
        gh = (max(c["y"] for c in cells) + 1 - y0) * CELL_H
        self.set_zoom(max(min(w / gw, h / gh, 1.5), min_zoom))
        sr = [float(v) for v in str(self.canvas.cget("scrollregion")).split()] or [0, 0, 1, 1]
        tw, th = max(sr[2], 1), max(sr[3], 1)
        self.canvas.xview_moveto(max(0.0, (self.gx(x0) - MARGIN) / tw))
        self.canvas.yview_moveto(max(0.0, (self.gy(y0) - MARGIN) / th))

    def select_date(self):
        self.day = {}
        if self.data is not None and self.date_var.get():
            df = self.data[self.data["日付"] == self.date_var.get()]
            for r in df.to_dict("records"):
                try:
                    self.day[int(r["台番号"])] = r
                except (TypeError, ValueError):
                    pass
        self.redraw()

    def step_date(self, d):
        vals = list(self.date_combo["values"])
        if not vals:
            return
        cur = self.date_var.get()
        i = vals.index(cur) if cur in vals else 0
        i = min(max(i - d, 0), len(vals) - 1)  # values は新しい順
        self.date_var.set(vals[i])
        self.select_date()

    # ---------- 座標
    def gx(self, x):
        return MARGIN + x * CELL_W * self.zoom

    def gy(self, y):
        return MARGIN + y * CELL_H * self.zoom

    def cell_at(self, cx, cy):
        for item in self.canvas.find_overlapping(cx, cy, cx, cy)[::-1]:
            for t in self.canvas.gettags(item):
                if t.startswith("c") and t[1:].isdigit():
                    return int(t[1:])
        return None

    def label_at(self, cx, cy):
        for item in self.canvas.find_overlapping(cx, cy, cx, cy)[::-1]:
            for t in self.canvas.gettags(item):
                if t.startswith("l") and t[1:].isdigit():
                    return int(t[1:])
        return None

    # ---------- 描画
    def redraw(self):
        c = self.canvas
        c.delete("all")
        z = self.zoom
        if self._bg_tk is not None and self.show_bg_var.get():
            bg = self.layout.get("background") or {}
            c.create_image(MARGIN + bg.get("x", 0) * z, MARGIN + bg.get("y", 0) * z,
                           image=self._bg_tk, anchor="nw", tags=("bg",))
        self.layout["cells"] = [c for c in self.layout["cells"] if not c.get("blank")] if any(c.get("blank") for c in self.layout["cells"]) else self.layout["cells"]
        counts = {}
        for cell in self.layout["cells"]:
            counts[cell["num"]] = counts.get(cell["num"], 0) + 1
        mode = self.show_var.get()
        w, h = CELL_W * z, CELL_H * z
        px_pt = 1.33                                   # 1pt ≒ 1.33px
        fs_num = max(7, min(round(13 * z), int(w * 0.85 / 2.6 / px_pt)))
        fs_name = max(6, min(round(9 * z), int(w * 0.86 / 5 / px_pt)))
        fs_diff = max(6, min(round(10 * z), int(w * 0.86 / 3.6 / px_pt)))
        small = w < 34          # 小さすぎるときは番号だけ
        hl = self.hilite_model
        for i, cell in enumerate(self.layout["cells"]):
            x, y = self.gx(cell["x"]), self.gy(cell["y"])
            rec = self.day.get(cell["num"])
            diff = num_or_none(rec.get("差枚数")) if rec is not None else None
            if rec is None:
                fill = COLOR_NODATA if self.day else COLOR_NORMAL
            else:
                fill = diff_color(diff)
            same = hl is not None and rec is not None and rec.get("機種名") == hl
            if hl is not None and not same:
                fill = blend(fill, 0.75)            # 強調中の機種以外は薄く
            sel = i in self.selected
            dup = counts[cell["num"]] > 1
            if sel:
                outline, width = COLOR_SELECT, 3
            elif dup:
                outline, width = COLOR_DUP, 3
            elif same:
                outline, width = COLOR_HILITE, 2
            else:
                outline, width = "#8a8a8a", 1
            dark_bg = fill in ("#ff2a2a",)
            fg = "#ffffff" if dark_bg else "#1b1b1b"
            if hl is not None and not same:
                fg = "#9a9a9a"
            tags = ("cell", f"c{i}") + (("sel",) if sel else ())
            c.create_rectangle(x + 1.5, y + 1.5, x + w - 1.5, y + h - 1.5, fill=fill, outline=outline,
                               width=width, tags=tags)
            if small:
                c.create_text(x + w / 2, y + h / 2, text=str(cell["num"]), fill=fg,
                              font=("Arial", fs_num, "bold"), tags=tags)
                continue
            c.create_text(x + w / 2, y + h * 0.22, text=str(cell["num"]), fill=fg,
                          font=("Arial", fs_num, "bold"), tags=tags)
            if rec is None:
                continue
            dtext = "" if diff is None else f"{diff:+,}"
            if mode == "差枚":
                c.create_text(x + w / 2, y + h * 0.64, text=dtext, fill=fg,
                              font=("Arial", fs_num, "bold"), tags=tags)
            elif mode == "機種名":
                c.create_text(x + w / 2, y + h * 0.66, text=short_name(rec.get("機種名", "")), fill=fg,
                              font=(FONT, fs_name), justify="center", tags=tags)
            else:
                c.create_text(x + w / 2, y + h * 0.52, text=short_line(rec.get("機種名", ""), 5), fill=fg,
                              font=(FONT, fs_name), tags=tags)
                c.create_text(x + w / 2, y + h * 0.80, text=dtext, fill=fg,
                              font=("Arial", fs_diff, "bold"), tags=tags)
        for i, lb in enumerate(self.layout.get("labels", [])):
            c.create_text(self.gx(lb["x"]), self.gy(lb["y"]) + CELL_H * z / 2, text=lb["text"], anchor="w",
                          font=(FONT, max(8, round(12 * z)), "bold"), fill="#333",
                          tags=("label", f"l{i}"))
        bbox = c.bbox("all") or (0, 0, 100, 100)
        c.configure(scrollregion=(0, 0, bbox[2] + MARGIN * 4, bbox[3] + MARGIN * 4))
        self.zoom_label.config(text=f"{round(self.zoom * 100)}%")
        self.update_summary()
        self.update_day_stats()

    def update_day_stats(self):
        """その日の全体の集計（凡例の右に表示）。"""
        if not self.day:
            self.day_stats_var.set("")
            return
        diffs = [d for d in (num_or_none(r.get("差枚数")) for r in self.day.values()) if d is not None]
        if not diffs:
            self.day_stats_var.set("")
            return
        tot = sum(diffs)
        plus = sum(1 for d in diffs if d > 0)
        msg = f"{self.date_var.get()}  合計 {tot:+,}枚 ／ 平均 {tot // len(diffs):+,}枚 ／ プラス {plus}/{len(diffs)}台"
        if self.hilite_model:
            md = [num_or_none(r.get("差枚数")) for r in self.day.values() if r.get("機種名") == self.hilite_model]
            md = [d for d in md if d is not None]
            if md:
                msg += f"　｜　{short_line(self.hilite_model, 12)}: 合計 {sum(md):+,} ／ 平均 {sum(md) // len(md):+,} ／ {len(md)}台"
        self.day_stats_var.set(msg)

    def update_summary(self):
        placed = {cell["num"] for cell in self.layout["cells"]}
        dups = len(self.layout["cells"]) - len(placed)
        msg = f"配置 {len(self.layout['cells'])}台"
        if self.day:
            missing = [n for n in self.day if n not in placed]
            nodata = [n for n in placed if n not in self.day]
            msg += f" / 未配置 {len(missing)}台 / データなし {len(nodata)}台"
            if missing:
                msg += "（未配置: " + ", ".join(map(str, sorted(missing)[:12])) + (" …" if len(missing) > 12 else "") + "）"
        if dups:
            msg += f" / 重複 {dups}"
        if self.selected:
            msg += f" / 選択 {len(self.selected)}台"
        if self.dirty:
            msg += " / 未保存"
        self.summary_var.set(msg)

    def set_zoom(self, z):
        self.zoom = min(max(z, 0.3), 3.0)
        self._render_bg()
        self.redraw()

    def zoom_by(self, f, sx=None, sy=None):
        """f 倍に拡大縮小。sx, sy（画面上の位置）を中心にする。"""
        c = self.canvas
        if sx is None:
            sx, sy = c.winfo_width() / 2, c.winfo_height() / 2
        cx, cy = c.canvasx(sx), c.canvasy(sy)
        ux, uy = (cx - MARGIN) / self.zoom, (cy - MARGIN) / self.zoom
        self.set_zoom(self.zoom * f)
        sr = [float(v) for v in str(c.cget("scrollregion")).split()] or [0, 0, 1, 1]
        tw, th = max(sr[2], 1), max(sr[3], 1)
        c.xview_moveto(max(0.0, (MARGIN + ux * self.zoom - sx) / tw))
        c.yview_moveto(max(0.0, (MARGIN + uy * self.zoom - sy) / th))

    def clear_focus(self):
        self.hilite_model = None
        self.selected = set()
        self.redraw()

    def on_arrow(self, dx, dy):
        if self.edit_var.get():
            self.nudge(dx, dy)
        elif dx:
            self.step_date(dx)          # 見るモードでは ←→ で日付を切り替え

    def update_hint(self):
        if self.edit_var.get():
            self.hint_var.set("編集中：台をドラッグで移動 ／ 空き所をドラッグで範囲選択 ／ ダブルクリックで番号変更 ／ "
                              "右クリックでメニュー ／ 矢印キーで微調整 ／ ホイール押しながらドラッグで画面移動")
        else:
            self.hint_var.set("ドラッグで画面を動かす ／ ホイールで拡大縮小 ／ 台にマウスを乗せると詳細 ／ "
                              "台をクリックで同じ機種を強調（もう一度クリックか Esc で解除）／ ←→ キーで日付を切り替え")

    def set_selection(self, sel):
        self.selected = set(sel)
        self.redraw()

    def mark_dirty(self):
        self.dirty = True

    # ---------- 背景画像
    def _load_bg_image(self):
        self._bg_src = None
        self._bg_tk = None
        bg = self.layout.get("background")
        if not bg or not bg.get("path") or Image is None:
            return
        try:
            self._bg_src = Image.open(bg["path"]).convert("RGB")
        except Exception as e:
            self.status_var.set(f"背景画像を開けません: {e}")
            return
        self._render_bg()

    def _render_bg(self):
        if self._bg_src is None:
            self._bg_tk = None
            return
        bg = self.layout.get("background") or {}
        s = bg.get("scale", 1.0) * self.zoom
        w, h = max(1, int(self._bg_src.width * s)), max(1, int(self._bg_src.height * s))
        img = self._bg_src.resize((w, h))
        alpha = bg.get("alpha", 0.5)
        img = Image.blend(Image.new("RGB", img.size, "white"), img, alpha)
        self._bg_tk = ImageTk.PhotoImage(img)

    def choose_background(self):
        if Image is None:
            messagebox.showerror("エラー", "背景画像の表示には Pillow が必要です。", parent=self)
            return
        path = filedialog.askopenfilename(parent=self, title="フロアマップ画像を選択",
                                          filetypes=[("画像", "*.png *.jpg *.jpeg *.webp *.gif *.bmp"), ("すべて", "*.*")])
        if not path:
            return
        bg = self.layout.get("background") or {"x": 0, "y": 0}
        bg["path"] = path
        bg["scale"] = float(self.bg_scale_var.get() or 1.0)
        bg["alpha"] = float(self.bg_alpha_var.get())
        self.layout["background"] = bg
        self.mark_dirty()
        self._load_bg_image()
        self.redraw()

    def clear_background(self):
        self.layout["background"] = None
        self._bg_src = self._bg_tk = None
        self.mark_dirty()
        self.redraw()

    def on_bg_change(self):
        bg = self.layout.get("background")
        if not bg:
            return
        try:
            bg["scale"] = float(self.bg_scale_var.get())
        except (tk.TclError, ValueError):
            return
        bg["alpha"] = round(float(self.bg_alpha_var.get()), 2)
        self.mark_dirty()
        self._render_bg()
        self.redraw()

    # ---------- マウス操作
    def on_edit_toggle(self):
        if self.edit_var.get():
            self.edit_bar.pack(fill=tk.X, before=self.hint)
            self.hilite_model = None
        else:
            self.edit_bar.pack_forget()
            self.selected = set()
        self.status_var.set("")
        self.update_hint()
        self.redraw()

    def on_press(self, e):
        self.canvas.focus_set()
        self.hide_tip()
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        if not self.edit_var.get():
            # 見るモード: ドラッグで画面を動かす（動かさずに離したらクリック扱い）
            self.canvas.scan_mark(e.x, e.y)
            self._drag = {"mode": "pan", "sx": e.x, "sy": e.y, "moved": False}
            return
        if self.bg_move_var.get() and self.layout.get("background"):
            self._drag = {"mode": "bg", "x": cx, "y": cy, "tx": cx, "ty": cy}
            return
        lbl = self.label_at(cx, cy)
        if lbl is not None:
            self._drag = {"mode": "label", "idx": lbl, "x": cx, "y": cy, "tx": cx, "ty": cy}
            return
        idx = self.cell_at(cx, cy)
        shift = bool(e.state & 0x0001) or bool(e.state & 0x0004)
        if idx is None:
            if not shift:
                self.selected = set()
                self.redraw()
            self._drag = {"mode": "band", "x": cx, "y": cy,
                          "rect": self.canvas.create_rectangle(cx, cy, cx, cy, outline=COLOR_SELECT, width=2,
                                                               dash=(4, 2))}
            return
        if shift:
            self.selected ^= {idx}
            self.redraw()
            self._drag = None
            return
        if idx not in self.selected:
            self.selected = {idx}
            self.redraw()
        self._drag = {"mode": "move", "x": cx, "y": cy, "tx": cx, "ty": cy}

    def on_motion(self, e):
        d = self._drag
        if not d:
            return
        if d["mode"] == "pan":
            if abs(e.x - d["sx"]) + abs(e.y - d["sy"]) > 4:
                d["moved"] = True
                self.canvas.config(cursor="fleur")
            self.canvas.scan_dragto(e.x, e.y, gain=1)
            return
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        if d["mode"] == "band":
            self.canvas.coords(d["rect"], d["x"], d["y"], cx, cy)
            return
        tag = {"move": "sel", "bg": "bg", "label": f"l{d.get('idx')}"}[d["mode"]]
        self.canvas.move(tag, cx - d["tx"], cy - d["ty"])
        d["tx"], d["ty"] = cx, cy

    def on_release(self, e):
        d = self._drag
        self._drag = None
        if not d:
            return
        if d["mode"] == "pan":
            self.canvas.config(cursor="")
            if not d["moved"]:
                self.toggle_hilite(e)
            return
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        if d["mode"] == "band":
            x0, x1 = sorted((d["x"], cx))
            y0, y1 = sorted((d["y"], cy))
            hit = set()
            for i, cell in enumerate(self.layout["cells"]):
                px, py = self.gx(cell["x"] + 0.5), self.gy(cell["y"] + 0.5)
                if x0 <= px <= x1 and y0 <= py <= y1:
                    hit.add(i)
            shift = bool(e.state & 0x0001) or bool(e.state & 0x0004)
            self.set_selection(self.selected | hit if shift else hit)
            return
        if d["mode"] == "bg":
            bg = self.layout["background"]
            bg["x"] = bg.get("x", 0) + (cx - d["x"]) / self.zoom
            bg["y"] = bg.get("y", 0) + (cy - d["y"]) / self.zoom
            self.mark_dirty()
            self.redraw()
            return
        dx = round((cx - d["x"]) / (CELL_W * self.zoom) * 4) / 4   # 1/4マス単位
        dy = round((cy - d["y"]) / (CELL_H * self.zoom) * 4) / 4
        if d["mode"] == "label":
            lb = self.layout["labels"][d["idx"]]
            lb["x"] += dx
            lb["y"] += dy
        else:
            for i in self.selected:
                c = self.layout["cells"][i]
                c["x"] = round(c["x"] + dx, 3)
                c["y"] = round(c["y"] + dy, 3)
        if dx or dy:
            self.mark_dirty()
        self.redraw()

    def nudge(self, dx, dy):
        if not self.edit_var.get() or not self.selected:
            return
        if isinstance(self.focus_get(), (tk.Entry, ttk.Entry, ttk.Combobox, ttk.Spinbox)):
            return
        for i in self.selected:
            c = self.layout["cells"][i]
            c["x"] = round(c["x"] + dx, 3)
            c["y"] = round(c["y"] + dy, 3)
        self.mark_dirty()
        self.redraw()

    def on_double(self, e):
        if not self.edit_var.get():
            return
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        lbl = self.label_at(cx, cy)
        if lbl is not None:
            lb = self.layout["labels"][lbl]
            text = simpledialog.askstring("ラベル", "文字（空欄で削除）:", initialvalue=lb["text"], parent=self)
            if text is not None:
                if text.strip():
                    lb["text"] = text
                else:
                    del self.layout["labels"][lbl]
                self.mark_dirty()
                self.redraw()
            return
        idx = self.cell_at(cx, cy)
        if idx is not None:
            self.edit_number(idx)

    def edit_number(self, idx):
        cell = self.layout["cells"][idx]
        n = simpledialog.askinteger("台番号の変更", "台番号:", initialvalue=cell["num"], parent=self)
        if n is not None:
            cell["num"] = n
            self.mark_dirty()
            self.redraw()

    def on_right_click(self, e):
        if not self.edit_var.get():
            return
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        idx = self.cell_at(cx, cy)
        gx = int((cx - MARGIN) // (CELL_W * self.zoom))
        gy = int((cy - MARGIN) // (CELL_H * self.zoom))
        if idx is not None and idx not in self.selected:
            self.set_selection({idx})
        m = tk.Menu(self, tearoff=0)
        if idx is not None:
            m.add_command(label="台番号を変更", command=lambda: self.edit_number(idx))
        if self.selected:
            m.add_command(label="選択の台番号を一括でずらす", command=self.shift_numbers)
            m.add_command(label="選択を連番で振り直し", command=self.renumber)
            m.add_command(label="選択を削除", command=self.delete_selected)
            m.add_separator()
        m.add_command(label="ここに台を1台追加", command=lambda: self.add_cell_at(gx, gy))
        m.add_command(label="ここに島・円卓を追加", command=lambda: self.add_island_dialog(gx, gy))
        m.add_command(label="ここに文字ラベル追加", command=lambda: self.add_label(gx, gy))
        m.tk_popup(e.x_root, e.y_root)

    def on_hover(self, e):
        if self._drag:
            return
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        idx = self.cell_at(cx, cy)
        if idx is None:
            self.hide_tip()
            return
        num = self.layout["cells"][idx]["num"]
        self.show_tip(num, e.x_root, e.y_root)

    def toggle_hilite(self, e):
        """見るモードで台をクリック → 同じ機種を強調（もう一度で解除）。"""
        cx, cy = self.canvas.canvasx(e.x), self.canvas.canvasy(e.y)
        idx = self.cell_at(cx, cy)
        rec = self.day.get(self.layout["cells"][idx]["num"]) if idx is not None else None
        model = rec.get("機種名") if rec is not None else None
        self.hilite_model = None if (model is None or model == self.hilite_model) else model
        self.redraw()

    def history(self, num, n=5):
        """その台の直近の差枚（選んでいる日を含めて n 日分）。"""
        if self.data is None:
            return []
        vals = list(self.date_combo["values"])
        cur = self.date_var.get()
        start = vals.index(cur) if cur in vals else 0
        dates = vals[start:start + n]
        df = self.data[(self.data["台番号"] == num) & (self.data["日付"].isin(dates))]
        by = {r["日付"]: num_or_none(r.get("差枚数")) for r in df.to_dict("records")}
        return [(d, by.get(d)) for d in dates]

    def show_tip(self, num, xr, yr):
        if self._tip is None:
            self._tip = tk.Toplevel(self)
            self._tip.overrideredirect(True)
            self._tip.attributes("-topmost", True)
            self._tip_label = tk.Label(self._tip, justify="left", anchor="w", background="#ffffff",
                                       foreground="#1b1b1b", relief="solid", borderwidth=1,
                                       font=(FONT, 10), padx=10, pady=6)
            self._tip_label.pack()
        if self._tip_num != num:
            self._tip_num = num
            rec = self.day.get(num)
            if rec is None:
                text = f"台番 {num}\n{self.date_var.get()} のデータなし"
            else:
                diff, g = num_or_none(rec.get("差枚数")), num_or_none(rec.get("G数"))
                lines = [f"台番 {num}　{rec.get('機種名', '')}",
                         f"差枚 {'-' if diff is None else f'{diff:+,}'}枚　　"
                         f"{'-' if g is None else f'{g:,}'}G　　出率 {rec.get('出率', '') or '-'}"]
                hist = self.history(num)
                if len(hist) > 1:
                    lines.append("直近: " + "　".join(f"{d} {'-' if v is None else f'{v:+,}'}" for d, v in hist))
                text = "\n".join(lines)
            self._tip_label.config(text=text)
        self._tip.geometry(f"+{xr + 16}+{yr + 18}")
        self._tip.deiconify()

    def hide_tip(self):
        if self._tip is not None:
            self._tip.withdraw()
        self._tip_num = None

    # ---------- 編集コマンド
    def visible_origin(self):
        gx = int((self.canvas.canvasx(0) - MARGIN) // (CELL_W * self.zoom)) + 1
        gy = int((self.canvas.canvasy(0) - MARGIN) // (CELL_H * self.zoom)) + 1
        return max(gx, 0), max(gy, 0)

    def add_cells(self, cells):
        start = len(self.layout["cells"])
        self.layout["cells"].extend(cells)
        self.selected = set(range(start, start + len(cells)))
        self.mark_dirty()
        self.redraw()

    def add_cell_at(self, gx, gy):
        n = simpledialog.askinteger("台を追加", "台番号:", parent=self)
        if n is not None:
            self.add_cells([{"num": n, "x": gx, "y": gy}])

    def add_island_dialog(self, gx=None, gy=None):
        if gx is None:
            gx, gy = self.visible_origin()
        win = tk.Toplevel(self)
        win.title("島・円卓を追加")
        win.transient(self)
        win.grab_set()
        f = ttk.Frame(win, padding=12)
        f.pack()
        start = tk.IntVar(value=1)
        count = tk.IntVar(value=20)
        rows = tk.IntVar(value=2)
        vertical = tk.BooleanVar(value=False)
        uturn = tk.BooleanVar(value=True)
        skip = tk.BooleanVar(value=True)
        ttk.Label(f, text="開始台番号").grid(row=0, column=0, sticky="w")
        ttk.Entry(f, textvariable=start, width=8).grid(row=0, column=1, sticky="w")
        ttk.Label(f, text="台数").grid(row=1, column=0, sticky="w")
        ttk.Entry(f, textvariable=count, width=8).grid(row=1, column=1, sticky="w")
        ttk.Label(f, text="列").grid(row=2, column=0, sticky="w")
        rf = ttk.Frame(f)
        rf.grid(row=2, column=1, sticky="w")
        ttk.Radiobutton(rf, text="背中合わせ2列", variable=rows, value=2).pack(side=tk.LEFT)
        ttk.Radiobutton(rf, text="1列", variable=rows, value=1).pack(side=tk.LEFT)
        ttk.Radiobutton(rf, text="円卓", variable=rows, value=0).pack(side=tk.LEFT)
        ttk.Checkbutton(f, text="縦向きに並べる", variable=vertical).grid(row=3, column=0, columnspan=2, sticky="w")
        ttk.Checkbutton(f, text="2列目は折り返して逆順（U字）", variable=uturn).grid(row=4, column=0, columnspan=2, sticky="w")
        ttk.Checkbutton(f, text="4・9 を含む番号を飛ばす", variable=skip).grid(row=5, column=0, columnspan=2, sticky="w")

        def ok():
            try:
                s, n = int(start.get()), int(count.get())
            except (tk.TclError, ValueError):
                return
            nums, k = [], s
            while len(nums) < n and k < s + 100000:
                if not (skip.get() and ("4" in str(k) or "9" in str(k))):
                    nums.append(k)
                k += 1
            win.destroy()
            if rows.get() == 0:
                r = len(nums) * CELL_W * 1.15 / (2 * math.pi)
                self.add_cells(make_round(gx + r / CELL_W + 0.5, gy + r / CELL_H + 0.5, nums))
            else:
                self.add_cells(make_island(gx, gy, nums, vertical.get(), rows.get(), uturn.get()))
            self.status_var.set("追加した島は選択状態です。ドラッグで位置を合わせてください。")

        b = ttk.Frame(f)
        b.grid(row=6, column=0, columnspan=2, sticky="e", pady=(10, 0))
        ttk.Button(b, text="追加", command=ok).pack(side=tk.RIGHT)
        ttk.Button(b, text="キャンセル", command=win.destroy).pack(side=tk.RIGHT, padx=4)

    def add_unplaced(self):
        placed = {c["num"] for c in self.layout["cells"]}
        missing = sorted(n for n in self.day if n not in placed)
        if not missing:
            messagebox.showinfo("未配置の台", "この日のデータで未配置の台はありません。", parent=self)
            return
        maxy = max((c["y"] for c in self.layout["cells"]), default=-2)
        cells = [{"num": n, "x": i % 20, "y": maxy + 2 + i // 20} for i, n in enumerate(missing)]
        self.add_cells(cells)
        self.canvas.yview_moveto(1.0)
        self.status_var.set(f"未配置の{len(missing)}台を下に追加しました（選択中）。ドラッグで配置してください。")

    def shift_numbers(self):
        if not self.selected:
            messagebox.showinfo("台番号をずらす", "先に台を選択してください。", parent=self)
            return
        n = simpledialog.askinteger("台番号をずらす", "選択した台の番号に足す数（マイナス可）:", parent=self)
        if not n:
            return
        for i in self.selected:
            self.layout["cells"][i]["num"] += n
        self.mark_dirty()
        self.redraw()

    def renumber(self):
        if not self.selected:
            messagebox.showinfo("連番で振り直し", "先に台を選択してください。", parent=self)
            return
        idxs = sorted(self.selected)  # 追加した順（島の並び順）
        first = self.layout["cells"][idxs[0]]["num"]
        s = simpledialog.askinteger("連番で振り直し",
                                    f"選択した{len(idxs)}台を、並び順に連番で振り直します（4・9は飛ばします）。\n開始番号:",
                                    initialvalue=first, parent=self)
        if s is None:
            return
        k = s
        for i in idxs:
            while "4" in str(k) or "9" in str(k):
                k += 1
            self.layout["cells"][i]["num"] = k
            k += 1
        self.mark_dirty()
        self.redraw()

    def delete_selected(self):
        if not self.edit_var.get() or not self.selected:
            return
        if isinstance(self.focus_get(), (tk.Entry, ttk.Entry, ttk.Combobox, ttk.Spinbox)):
            return
        self.layout["cells"] = [c for i, c in enumerate(self.layout["cells"]) if i not in self.selected]
        self.selected = set()
        self.mark_dirty()
        self.redraw()

    def add_label(self, gx=None, gy=None):
        if gx is None:
            gx, gy = self.visible_origin()
        text = simpledialog.askstring("文字ラベル", "表示する文字:", parent=self)
        if text:
            self.layout.setdefault("labels", []).append({"text": text, "x": gx, "y": gy})
            self.mark_dirty()
            self.redraw()

    def reset_layout(self):
        for key, fn in SEEDS.items():
            if key in (self.store or ""):
                seed = fn()
                break
        else:
            seed = {"cells": [], "labels": [], "background": None}
        if not messagebox.askyesno("初期配置に戻す", "現在の配置を破棄して初期配置に戻しますか？（背景画像の設定は残ります）", parent=self):
            return
        seed["background"] = self.layout.get("background") or seed.get("background")
        self.layout = seed
        self.selected = set()
        self.mark_dirty()
        self.redraw()

    # ---------- マップ画像から作成
    def open_import(self):
        from floor_import import FloorImportWindow
        if not self.day:
            messagebox.showinfo("マップ画像から作成",
                                "先に全台データを取得してください（台番号と機種名を使って配置します）。", parent=self)
            return
        FloorImportWindow(self)

    def apply_layout(self, layout):
        self.layout = layout
        self.selected = set()
        bg = layout.get("background") or {}
        self.bg_scale_var.set(bg.get("scale", 1.0))
        self.bg_alpha_var.set(bg.get("alpha", 0.5))
        self._load_bg_image()
        self.mark_dirty()
        self.redraw()
        self.fit(min_zoom=0.5)

    # ---------- 保存
    def save(self):
        if not self.store:
            return
        try:
            save_layout(self.store, self.layout)
        except Exception as e:
            messagebox.showerror("エラー", f"保存に失敗しました:\n{e}", parent=self)
            return
        self.dirty = False
        self.update_summary()
        self.status_var.set(f"保存しました: {layout_path(self.store)}")

    def confirm_discard(self):
        ans = messagebox.askyesnocancel("未保存の変更", "配置の変更を保存しますか？", parent=self)
        if ans is None:
            return False
        if ans:
            self.save()
        return True

    def on_close(self):
        if self.dirty and not self.confirm_discard():
            return
        self.destroy()
