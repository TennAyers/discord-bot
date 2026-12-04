"""フロアマップ画像から台配置を作る（どのホールでも使える汎用版）。

流れ:
  1. ホールのフロアマップ画像を読み込む
  2. 画像上に「列（島の片側）」「円卓」を置く
     （無料の自動読み取り: 帯の検出＋Windows標準の文字認識 / 帯をクリック / 手で描く / 任意でAI）
     それぞれに機種を指定する（台数は空欄なら自動）
  3. みんレポの全台データ（台番号・機種）から、機種ごとに台番号を割り当てて配置を作る
"""
import os
import io
import json
import math
import base64
import difflib
import shutil
import threading
import unicodedata
import tkinter as tk
from tkinter import ttk, messagebox, filedialog, simpledialog

try:
    from PIL import Image, ImageTk
except Exception:
    Image = ImageTk = None

import floormap
from floormap import CELL_W, CELL_H, make_round

OTHER = "（その他・小さい枠）"
UNSET = "（未設定）"
FLOOR_SETTINGS = "floor_settings.json"
AI_MODEL = "claude-opus-5-5"
AI_MAX_SIDE = 1568      # AIに送る画像の長辺（px）


# ================================================================ 機種名の照合

_PREFIXES = ("lパチスロ", "lスマスロ", "スマスロ", "パチスロ", "スロット", "l")


def norm_name(s):
    s = unicodedata.normalize("NFKC", str(s)).lower()
    for ch in " 　・:：-‐‑–—~～!！?？()（）「」『』'’\"、。,.":
        s = s.replace(ch, "")
    for p in _PREFIXES:
        if s.startswith(p) and len(s) > len(p) + 1:
            s = s[len(p):]
            break
    return s


def match_model(label, models):
    """フロアマップ上の表記 → みんレポの機種名。見つからなければ None。"""
    if not label or label == OTHER:
        return None
    if label in models:
        return label
    n = norm_name(label)
    if not n:
        return None
    normed = {m: norm_name(m) for m in models}
    exact = [m for m, k in normed.items() if k == n]
    if exact:
        return exact[0]
    contain = [m for m, k in normed.items() if k and (k in n or n in k)]
    if contain:
        return max(contain, key=lambda m: len(normed[m]))
    best, score = None, 0.0
    for m, k in normed.items():
        r = difflib.SequenceMatcher(None, n, k).ratio()
        if r > score:
            best, score = m, r
    return best if score >= 0.6 else None


def ocr_score(text, model):
    """OCRで読んだ文字（崩れていてもよい）と機種名の近さ 0〜1。"""
    t, k = norm_name(text), norm_name(model)
    if not t or not k:
        return 0.0
    sm = difflib.SequenceMatcher(None, t, k)
    part = sum(b.size for b in sm.get_matching_blocks()) / len(k)
    if len(t) < len(k) * 0.4:
        part *= len(t) / (len(k) * 0.4)
    return max(sm.ratio(), part * 0.9)


def ranked_models(text, models):
    """OCR文字に近い順の機種リスト。"""
    return sorted(models, key=lambda m: -ocr_score(text, m))


def best_model_from_ocr(text, models, threshold=0.5):
    t = norm_name(text)
    if len(t) < 2 or not models:
        return None
    if t[:1] in ("e", "p") or t.startswith("cr"):       # パチンコ台（e機・P機・CR機）の表記
        return None
    m = max(models, key=lambda m: ocr_score(text, m))
    return m if ocr_score(text, m) >= threshold else None


# ================================================================ 画像から帯（枠）を探す（無料・ローカル）

DETECT_SIDE = 1000      # 枠検出は長辺この大きさに縮小して行う
DETECT_TOL = 22         # 同じ色とみなす差


def _small_array(img):
    import numpy as np
    k = min(1.0, DETECT_SIDE / max(img.size))
    small = img.resize((max(1, int(img.width * k)), max(1, int(img.height * k)))) if k < 1 else img
    return np.asarray(small.convert("RGB"), dtype=np.int16), k


def _neighbors(a, tol):
    import numpy as np
    dr = (np.abs(a[:, 1:] - a[:, :-1]).max(axis=2) <= tol).tolist()
    dd = (np.abs(a[1:, :] - a[:-1, :]).max(axis=2) <= tol).tolist()
    return dr, dd


def _flood(lab, dr, dd, sy, sx, n, W, H, limit=None):
    """(sx,sy) から同じ色が続く範囲を塗る。戻り値 (x0,y0,x1,y1,画素数)。"""
    from collections import deque
    q = deque([(sy, sx)])
    lab[sy][sx] = n
    x0 = x1 = sx
    y0 = y1 = sy
    cnt = 0
    while q:
        y, x = q.popleft()
        cnt += 1
        if limit and cnt > limit:
            break
        if x < x0: x0 = x
        if x > x1: x1 = x
        if y < y0: y0 = y
        if y > y1: y1 = y
        if x + 1 < W and dr[y][x] and lab[y][x + 1] == -1:
            lab[y][x + 1] = n; q.append((y, x + 1))
        if x > 0 and dr[y][x - 1] and lab[y][x - 1] == -1:
            lab[y][x - 1] = n; q.append((y, x - 1))
        if y + 1 < H and dd[y][x] and lab[y + 1][x] == -1:
            lab[y + 1][x] = n; q.append((y + 1, x))
        if y > 0 and dd[y - 1][x] and lab[y - 1][x] == -1:
            lab[y - 1][x] = n; q.append((y - 1, x))
    return x0, y0, x1, y1, cnt


def find_boxes(img):
    """単色で塗られた長方形の枠（機種名の帯）を探す。戻り値は元画像pxの [(x0,y0,x1,y1), ...]。"""
    a, k = _small_array(img)
    H, W, _ = a.shape
    dr, dd = _neighbors(a, DETECT_TOL)
    lab = [[-1] * W for _ in range(H)]
    boxes, n = [], 0
    for sy in range(H):
        row = lab[sy]
        for sx in range(W):
            if row[sx] != -1:
                continue
            x0, y0, x1, y1, cnt = _flood(lab, dr, dd, sy, sx, n, W, H)
            n += 1
            w, h = x1 - x0 + 1, y1 - y0 + 1
            long_, short = max(w, h), min(w, h)
            if short < max(5, H * 0.007) or short > max(W, H) * 0.06:
                continue
            if long_ < short * 1.6 or long_ < W * 0.03 or long_ > W * 0.6:
                continue
            if cnt / (w * h) < 0.5 or x0 == 0 or y0 == 0 or x1 == W - 1 or y1 == H - 1:
                continue
            boxes.append((x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k))
    return boxes


def region_at(img, x, y):
    """クリックした点の枠（同じ色が続く範囲）の外枠。見つからなければ None。"""
    a, k = _small_array(img)
    H, W, _ = a.shape
    sx, sy = int(x * k), int(y * k)
    if not (0 <= sx < W and 0 <= sy < H):
        return None
    dr, dd = _neighbors(a, DETECT_TOL)
    lab = [[-1] * W for _ in range(H)]
    limit = W * H // 20
    best, n = None, 0
    # 文字の上をクリックしても帯を拾えるよう、周りの点からも探して「クリック点を囲む一番大きい帯」を選ぶ
    rad = max(4, int(min(W, H) * 0.012))
    pts = sorted(((dx, dy) for dx in range(-rad, rad + 1, 2) for dy in range(-rad, rad + 1, 2)),
                 key=lambda p: p[0] * p[0] + p[1] * p[1])
    for dx, dy in pts:
        px, py = sx + dx, sy + dy
        if not (0 <= px < W and 0 <= py < H) or lab[py][px] != -1:
            continue
        x0, y0, x1, y1, cnt = _flood(lab, dr, dd, py, px, n, W, H, limit=limit)
        n += 1
        if cnt > limit or (x1 - x0) < 3 or (y1 - y0) < 3:
            continue
        if not (x0 <= sx <= x1 and y0 <= sy <= y1):
            continue
        if best is None or (x1 - x0) * (y1 - y0) > (best[2] - best[0]) * (best[3] - best[1]):
            best = (x0, y0, x1, y1)
    if best is None:
        return None
    x0, y0, x1, y1 = best

    # 1台ずつの小さい枠をクリックした場合は、上下の枠線が続く所まで横に広げて1本の列にする
    w, h = x1 - x0 + 1, y1 - y0 + 1
    if max(w, h) < max(W, H) * 0.03 and y0 >= 2 and y1 + 2 < H:
        inner = a[(y0 + y1) // 2, (x0 + x1) // 2]

        def border_y(y_from, step):
            """枠の外側にある、中身と色が大きく違う横線（枠線）の y を探す。"""
            y = y_from
            for _ in range(int(max(W, H) * 0.03)):
                y += step
                if not (0 <= y < H):
                    return None
                diff = (abs(a[y, x0:x1 + 1] - inner).max(axis=1) > 60).mean()
                if diff >= 0.8:
                    return y
            return None

        ty, by = border_y(y0, -1), border_y(y1, 1)
        if ty is not None and by is not None:
            top_c, bot_c = a[ty, (x0 + x1) // 2], a[by, (x0 + x1) // 2]

            def on_row(x):
                return abs(a[ty, x] - top_c).max() <= 60 and abs(a[by, x] - bot_c).max() <= 60

            def is_divider(x):
                """枠と枠の間の縦線か（上から下まで中身と違う色が続く）。"""
                col = a[ty + 1:by, x]
                return len(col) > 0 and (abs(col - inner).max(axis=1) > 60).mean() >= 0.8

            cell_w = max(w, by - ty)       # 1台分の幅の目安（文字の切れ端より枠の高さの方が安定）
            for step in (1, -1):
                x, miss = (x1 if step > 0 else x0), 0
                last = last_div = x
                while 0 <= x + step < W and miss <= 2:
                    x += step
                    if not on_row(x):
                        miss += 1
                        continue
                    miss = 0
                    last = x
                    if is_divider(x):
                        last_div = x
                    elif abs(x - last_div) > cell_w * 2.2:    # 仕切りの無い長い帯に入った → 手前の仕切りで止める
                        last = last_div
                        break
                if step > 0:
                    x1 = last
                else:
                    x0 = last
            y0, y1 = ty + 1, by - 1
    return (x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k)


# ---- Windows 標準の文字認識（OCR）。無料・ネット不要。PowerShell 経由で呼ぶ

_PS_OCR = r'''
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$m = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await($op, $type) { $t = $m.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null
$eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'ja'))
if ($eng -eq $null) { throw 'NO_JA_OCR' }
$all = @()
foreach ($p in @(__INS__)) {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $words = @()
  foreach ($line in $res.Lines) { foreach ($w in $line.Words) { $r = $w.BoundingRect; $words += [pscustomobject]@{ t = $w.Text; x = $r.X; y = $r.Y; w = $r.Width; h = $r.Height } } }
  $stream.Dispose()
  $all += ,@($words)
}
ConvertTo-Json -InputObject @($all) -Depth 4 -Compress | Out-File -FilePath '__OUT__' -Encoding utf8
'''


def ocr_images(images):
    """PIL画像のリストを Windows OCR（日本語）で読む。画像ごとに [{t,x,y,w,h}, ...] を返す。"""
    import subprocess
    import tempfile
    tmp = tempfile.mkdtemp(prefix="floorocr_")
    paths = []
    for i, im in enumerate(images):
        p = os.path.join(tmp, f"{i}.png")
        im.save(p)
        paths.append(p)
    out = os.path.join(tmp, "out.json")
    q = lambda s: "'" + s.replace("'", "''") + "'"
    script = _PS_OCR.replace("__INS__", ",".join(q(p) for p in paths)).replace("__OUT__", out.replace("'", "''"))
    enc = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", enc],
                           capture_output=True, text=True, timeout=180,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if r.returncode != 0 or not os.path.exists(out):
            if "NO_JA_OCR" in (r.stderr or ""):
                raise RuntimeError("Windows の日本語の文字認識（OCR）が入っていません。\n"
                                   "設定 → 時刻と言語 → 言語 で「日本語」の言語パックを追加してください。")
            raise RuntimeError("Windows の文字認識（OCR）を使えませんでした。")
        with open(out, encoding="utf-8-sig") as f:
            data = json.load(f)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if len(images) == 1 and data and isinstance(data[0], dict):   # 1枚だけのときは入れ子が1段消える
        data = [data]
    data = [d if isinstance(d, list) else ([d] if d else []) for d in data]
    return data + [[] for _ in range(len(images) - len(data))]


def _dark_text_on_light(crop):
    """白黒にして、文字が黒・背景が白になるようにそろえる。"""
    from PIL import ImageOps
    g = ImageOps.grayscale(crop)
    if sum(g.getdata()) / (g.width * g.height) < 128:      # 暗い背景に白文字なら反転
        g = ImageOps.invert(g)
    return ImageOps.autocontrast(g)


def _runs(flags, min_gap, min_len):
    """True が続く区間 [(始, 終)]。間が min_gap 未満のすき間はつなげる。"""
    runs, start, last = [], None, None
    for i, f in enumerate(flags):
        if f:
            if start is None:
                start = i
            elif last is not None and i - last > min_gap:
                runs.append((start, last + 1))
                start = i
            last = i
    if start is not None:
        runs.append((start, last + 1))
    return [r for r in runs if r[1] - r[0] >= min_len]


def reflow_vertical(g, char_h=56):
    """縦書きの帯を、1文字ずつ切り出して横1行に並べ直す（Windows OCR は横書きしか読めないため）。
    g: 文字が黒・背景が白のグレー画像。列は右から左の順に読む。"""
    import numpy as np
    a = np.asarray(g, dtype=np.uint8)
    h, w = a.shape
    ink = a < 110
    col_ink = ink.sum(axis=0)
    cols = _runs(col_ink > max(1, h * 0.01), min_gap=max(2, w // 25), min_len=max(2, w // 12))
    if not cols:
        return None
    pieces = []
    for cx0, cx1 in reversed(cols):                        # 縦書きは右の列から読む
        cw = cx1 - cx0
        row_ink = ink[:, cx0:cx1].sum(axis=1)
        segs = _runs(row_ink > 0, min_gap=max(1, int(cw * 0.12)), min_len=max(2, int(cw * 0.15)))
        merged = []
        for s0, s1 in segs:                                # 「二」「ハ」など、分かれてしまう字をつなぐ
            if merged and (s1 - merged[-1][0]) <= cw * 1.15 and (merged[-1][1] - merged[-1][0]) < cw * 0.75:
                merged[-1] = (merged[-1][0], s1)
            else:
                merged.append((s0, s1))
        for s0, s1 in merged:
            ch = g.crop((max(0, cx0 - 2), max(0, s0 - 2), min(w, cx1 + 2), min(h, s1 + 2)))
            k = char_h / max(ch.height, ch.width, 1)
            ch = ch.resize((max(1, int(ch.width * k)), max(1, int(ch.height * k))), Image.LANCZOS)
            pieces.append(ch)
        pieces.append(None)                                # 列の区切り
    pieces = [p for p in pieces[:-1]]
    if not [p for p in pieces if p is not None]:
        return None
    pad = char_h // 6
    width = sum((p.width if p is not None else char_h // 2) + pad for p in pieces) + pad
    line = Image.new("L", (max(1, width), char_h + pad * 2), 255)
    x = pad
    for p in pieces:
        if p is None:
            x += char_h // 2 + pad
            continue
        line.paste(p, (x, pad + (char_h - p.height) // 2))
        x += p.width + pad
    return line


def ocr_boxes(img, boxes, tile_h=72, gap=28, per_sheet=90):
    """各枠を拡大して縦に並べた画像をOCRし、枠ごとの文字列を返す。縦長の帯は縦書きとして読み直す。"""
    tiles = []
    for (x0, y0, x1, y1) in boxes:
        crop = img.crop((int(x0) + 1, int(y0) + 1, max(int(x1) - 1, int(x0) + 2), max(int(y1) - 1, int(y0) + 2)))
        if crop.height > crop.width * 1.6:
            # 縦書き：OCRしやすい大きさ（列の幅 ≒ 90px）にしてから1文字ずつ横に並べる
            k = min(4.0, max(1.0, 90 / max(crop.width, 1)))
            big = crop.resize((max(1, int(crop.width * k)), max(1, int(crop.height * k))), Image.LANCZOS)
            line = reflow_vertical(_dark_text_on_light(big))
            if line is not None:
                s = tile_h / line.height
                tiles.append(line.resize((max(1, min(int(line.width * s), 2400)), tile_h), Image.LANCZOS))
                continue
        s = tile_h / max(crop.height, 1)
        crop = crop.resize((max(1, min(int(crop.width * s), 2400)), tile_h), Image.LANCZOS)
        tiles.append(_dark_text_on_light(crop))
    sheets, layout = [], []
    for start in range(0, len(tiles), per_sheet):
        chunk = tiles[start:start + per_sheet]
        offs, y = [], gap
        for _ in chunk:
            offs.append(y)
            y += tile_h + gap
        sheet = Image.new("L", (max(t.width for t in chunk) + gap * 2, y), 255)
        for t, oy in zip(chunk, offs):
            sheet.paste(t, (gap, oy))
        sheets.append(sheet.convert("RGB"))
        layout.append((start, offs))
    texts = [""] * len(tiles)
    for words, (start, offs) in zip(ocr_images(sheets), layout):
        found = [[] for _ in offs]
        for w in words:
            cy = w["y"] + w["h"] / 2
            for i, oy in enumerate(offs):
                if oy - gap / 2 <= cy <= oy + tile_h + gap / 2:
                    found[i].append(w)
                    break
        for i, ws in enumerate(found):
            ws.sort(key=lambda w: (round(w["y"] / 20), w["x"]))
            texts[start + i] = "".join(w["t"] for w in ws)
    return texts


def split_double_boxes(boxes):
    """背中合わせの2列がくっついて1つの枠になったもの（ふつうの帯の約2倍の太さ）を、1列ずつに分ける。"""
    def thick(b):
        return min(b[2] - b[0], b[3] - b[1])
    if len(boxes) < 4:
        return boxes
    ths = sorted(thick(b) for b in boxes)
    med = ths[len(ths) // 3]                        # 細い帯が多いので、下から1/3あたりを基準にする
    out = []
    for b in boxes:
        x0, y0, x1, y1 = b[:4]
        n = round(thick(b) / med) if med else 1
        if n >= 2 and thick(b) > med * 1.6 and max(x1 - x0, y1 - y0) > thick(b) * 2:
            if (y1 - y0) > (x1 - x0):               # 縦の帯 → 左右に分ける
                step = (x1 - x0) / n
                out += [(x0 + step * i, y0, x0 + step * (i + 1), y1) for i in range(n)]
            else:                                    # 横の帯 → 上下に分ける
                step = (y1 - y0) / n
                out += [(x0, y0 + step * i, x1, y0 + step * (i + 1)) for i in range(n)]
        else:
            out.append((x0, y0, x1, y1))
    return out


def free_read_floor_map(image_path, models):
    """無料の自動読み取り: 帯を検出 → Windows OCR → 機種名と照合。機種が分かった帯だけ返す。"""
    img = Image.open(image_path).convert("RGB")
    boxes = split_double_boxes(find_boxes(img))
    texts = ocr_boxes(img, boxes) if boxes else []
    banks = []
    for (x0, y0, x1, y1), text in zip(boxes, texts):
        m = best_model_from_ocr(text, models)
        if m:
            banks.append(normalize_bank({"kind": "row", "x0": x0, "y0": y0, "x1": x1, "y1": y1,
                                         "model": m, "count": None, "reverse": False, "ocr": text}))
    return banks, len(boxes)


# ================================================================ バンク（列・円卓）

def arc_span(b):
    """円卓（一部）の角度の範囲（ラジアン）。全周なら 2π。"""
    if b.get("a0") is None or b.get("a1") is None:
        return 2 * math.pi
    return math.radians((b["a1"] - b["a0"]) % 360 or 360)


def bank_length(b):
    if b["kind"] == "round":
        return arc_span(b) * b["r"]
    return max(abs(b["x1"] - b["x0"]), abs(b["y1"] - b["y0"]))


def bank_thickness(b):
    if b["kind"] == "round":
        return b["r"] * 0.5
    return max(1.0, min(abs(b["x1"] - b["x0"]), abs(b["y1"] - b["y0"])))


def is_vertical(b):
    return b["kind"] == "row" and abs(b["y1"] - b["y0"]) > abs(b["x1"] - b["x0"])


def bank_center(b):
    if b["kind"] == "round":
        if b.get("a0") is not None and b.get("a1") is not None:   # 弧なら、弧の真ん中の位置
            mid = math.radians(b["a0"]) + arc_span(b) / 2
            return b["cx"] + b["r"] * math.cos(mid), b["cy"] + b["r"] * math.sin(mid)
        return b["cx"], b["cy"]
    return (b["x0"] + b["x1"]) / 2, (b["y0"] + b["y1"]) / 2


def normalize_bank(b):
    if b["kind"] == "row":
        b["x0"], b["x1"] = sorted((b["x0"], b["x1"]))
        b["y0"], b["y1"] = sorted((b["y0"], b["y1"]))
    return b


def order_banks(banks, idxs, bottom_up=True, right_first=True):
    """idxs のバンクを台番号を振る順に並べる。同じ高さ（同じ列ライン）なら左右の向きで決める。"""
    if not idxs:
        return []
    th = sorted(bank_thickness(banks[i]) for i in idxs)[len(idxs) // 2]
    items = sorted(idxs, key=lambda i: bank_center(banks[i])[1], reverse=bottom_up)
    lines, cur, ref = [], [], None
    for i in items:
        y = bank_center(banks[i])[1]
        if ref is None or abs(y - ref) <= th * 0.5:
            cur.append(i)
            ref = y if ref is None else ref
        else:
            lines.append(cur)
            cur, ref = [i], y
    lines.append(cur)
    out = []
    for line in lines:
        out += sorted(line, key=lambda i: bank_center(banks[i])[0], reverse=right_first)
    return out


def allocate(total, weights):
    """total 台を weights の比率で配分（最大剰余法、各バンク最低1台）。"""
    n = len(weights)
    if n == 0:
        return []
    if total <= 0:
        return [0] * n
    w = [max(x, 1e-6) for x in weights]
    s = sum(w)
    raw = [total * x / s for x in w]
    out = [int(r) for r in raw]
    if total >= n:
        out = [max(1, o) for o in out]
    while sum(out) > total:
        i = max(range(n), key=lambda k: out[k] - raw[k])
        out[i] -= 1
    rema = sorted(range(n), key=lambda k: raw[k] - out[k], reverse=True)
    i = 0
    while sum(out) < total:
        out[rema[i % n]] += 1
        i += 1
    return out


def assign_numbers(banks, machines, bottom_up=True, right_first=True):
    """各バンクに台番号を割り当てる。
    machines: [(台番号, みんレポ機種名), ...]
    戻り値: (割当 {バンクindex: [台番号...]}, 未配置の台番号, 機種ごとの集計 [(機種, データ台数, 枠数)])
    """
    by_model = {}
    for num, model in machines:
        by_model.setdefault(model, []).append(int(num))
    for v in by_model.values():
        v.sort()
    models = list(by_model)

    # 1台あたりの幅（画像px）の目安
    pitches = [bank_length(b) / b["count"] for b in banks if b.get("count")]
    if pitches:
        pitch = sorted(pitches)[len(pitches) // 2]
    else:
        ths = sorted(bank_thickness(b) for b in banks if b["kind"] == "row") or [20]
        pitch = ths[len(ths) // 2] * 0.55

    groups = {}     # 機種 -> バンク。None は「その他」（残りの台を入れる枠）。機種未設定の枠は使わない
    for i, b in enumerate(banks):
        name = b.get("model") or ""
        if name == OTHER:
            groups.setdefault(None, []).append(i)
            continue
        m = match_model(name, models)
        if m is not None:
            groups.setdefault(m, []).append(i)

    result, summary = {}, []
    used = set()
    for model in models:
        idxs = groups.get(model, [])
        nums = by_model[model]
        if not idxs:
            continue
        order_idx = order_banks(banks, idxs, bottom_up, right_first)
        counts = [banks[i].get("count") or 0 for i in order_idx]
        if all(counts) and sum(counts) == len(nums):
            caps = counts
        else:
            caps = allocate(len(nums), [counts[k] or bank_length(banks[i]) / pitch
                                        for k, i in enumerate(order_idx)])
        pos = 0
        for i, c in zip(order_idx, caps):
            result[i] = nums[pos:pos + c]
            pos += c
        used.update(nums)
        summary.append((model, len(nums), sum(caps)))

    # 機種が決まっていないバンクには、まだ置いていない台を番号順に入れる
    rest = sorted(n for m in models for n in by_model[m] if n not in used)
    other = groups.get(None, [])
    if other and rest:
        order_idx = order_banks(banks, other, bottom_up, right_first)
        counts = [banks[i].get("count") or 0 for i in order_idx]
        if all(counts):
            caps = counts
        else:
            caps = allocate(len(rest), [c or bank_length(banks[i]) / pitch for c, i in zip(counts, order_idx)])
        pos = 0
        for i, c in zip(order_idx, caps):
            result[i] = rest[pos:pos + c]
            pos += c
        rest = rest[pos:]
    for i in range(len(banks)):
        result.setdefault(i, [])
    return result, rest, summary


def merge_to_round(banks, i):
    """i の帯と、上下に接している同じ機種の帯をまとめて1つの円卓にする。新しい index を返す。"""
    b = banks[i]
    if b["kind"] != "row":
        return i
    group = {i}
    changed = True
    while changed:
        changed = False
        for j, c in enumerate(banks):
            if j in group or c["kind"] != "row" or c.get("model") != b.get("model"):
                continue
            for g in list(group):
                d = banks[g]
                th = min(bank_thickness(c), bank_thickness(d))
                x_ov = min(c["x1"], d["x1"]) - max(c["x0"], d["x0"])
                y_gap = max(c["y0"], d["y0"]) - min(c["y1"], d["y1"])
                if x_ov > 0.5 * min(c["x1"] - c["x0"], d["x1"] - d["x0"]) and y_gap <= th * 0.6:
                    group.add(j)
                    changed = True
                    break
    x0 = min(banks[g]["x0"] for g in group)
    x1 = max(banks[g]["x1"] for g in group)
    y0 = min(banks[g]["y0"] for g in group)
    y1 = max(banks[g]["y1"] for g in group)
    counts = [banks[g].get("count") for g in group]
    rnd = {"kind": "round", "cx": (x0 + x1) / 2, "cy": (y0 + y1) / 2,
           "r": max(x1 - x0, y1 - y0) / 2 * 0.75, "model": b.get("model"),
           "count": sum(counts) if all(counts) else None, "reverse": False}
    for g in sorted(group, reverse=True):
        del banks[g]
    banks.append(rnd)
    return len(banks) - 1


def choose_scale(banks, assignment):
    """セル同士がなるべく重ならない画像倍率を決める。"""
    need = []
    for i, b in enumerate(banks):
        n = len(assignment.get(i, []))
        if b["kind"] != "row" or n == 0:
            continue
        per = bank_length(b) / n
        need.append((CELL_H if is_vertical(b) else CELL_W) / max(per, 0.5))
    if not need:
        return 4.0
    need.sort()
    return min(max(need[int(len(need) * 0.75) if len(need) > 1 else 0], 1.0), 20.0)


def build_cells(banks, assignment, S):
    """割当結果からセル配置（グリッド単位）を作る。背景画像は (0,0)・倍率S で置く前提。
    台はいつも帯（島）の真ん中の線に並べる。帯からはみ出すのは両端の半マス分まで。
    それでも入りきらないときは、帯の中で間隔を詰める（通路に台が出ないように）。"""
    cw, ch = CELL_W / S, CELL_H / S      # セル1台の大きさ（画像px）
    cells = []
    for i, b in enumerate(banks):
        nums = assignment.get(i, [])
        if not nums:
            continue
        if b["kind"] == "round":
            cells += make_round(b["cx"] * S / CELL_W, b["cy"] * S / CELL_H,
                                list(reversed(nums)) if b.get("reverse") else nums,
                                radius_px=b["r"] * S, a0=b.get("a0"), a1=b.get("a1"))
            continue
        v = is_vertical(b)
        lo, hi = (b["y0"], b["y1"]) if v else (b["x0"], b["x1"])
        line = (b["x0"] + b["x1"]) / 2 if v else (b["y0"] + b["y1"]) / 2
        size = ch if v else cw
        n = len(nums)
        step = (hi - lo) / n
        mid = (lo + hi) / 2
        if step >= size:
            pts = [lo + step * (k + 0.5) for k in range(n)]           # 余裕あり：帯いっぱいに均等
        else:
            avail = (hi - lo) + size                                   # 両端に半マスまではみ出してよい
            sp = size if n * size <= avail else avail / n              # それでも足りなければ詰める
            pts = [mid + sp * (k - (n - 1) / 2) for k in range(n)]
        if b.get("reverse"):
            pts = pts[::-1]
        for p_, num in zip(pts, nums):
            x, y = (line, p_) if v else (p_, line)
            cells.append({"num": num, "x": round(x * S / CELL_W - 0.5, 3), "y": round(y * S / CELL_H - 0.5, 3)})
    return cells


ARC_BAND = 1.45     # 弧・円卓の帯の太さ（マスの高さの何倍か）。帯の太さが分からないとき用


def shapes_from_banks(banks, S, ox=0.0, oy=0.0):
    """読み取った列・円卓（画像px）から、島の形（画面px）を作る。背景画像がなくても島の並びが分かるように。"""
    out = []
    for b in banks:
        if b["kind"] == "row":
            out.append({"t": "rect", "x": round(b["x0"] * S + ox, 1), "y": round(b["y0"] * S + oy, 1),
                        "w": round((b["x1"] - b["x0"]) * S, 1), "h": round((b["y1"] - b["y0"]) * S, 1)})
        else:
            band = b.get("w") * S if b.get("w") else CELL_H * ARC_BAND
            r = b["r"] * S
            out.append({"t": "arc", "cx": round(b["cx"] * S + ox, 1), "cy": round(b["cy"] * S + oy, 1),
                        "r0": round(max(0.0, r - band / 2), 1), "r1": round(r + band / 2, 1),
                        "a0": b.get("a0"), "a1": b.get("a1")})
    return out


def _ring_groups(cells, used):
    """一列につながらない台が輪の形に集まっている所（円卓）を見つける。"""
    W, H = CELL_W, CELL_H
    free = [i for i in range(len(cells)) if i not in used]
    out, seen = [], set()
    for i in free:
        if i in seen:
            continue
        grp, stack = [], [i]
        seen.add(i)
        while stack:
            k = stack.pop()
            grp.append(k)
            for j in free:
                if j not in seen and math.hypot((cells[j]["x"] - cells[k]["x"]) * W, (cells[j]["y"] - cells[k]["y"]) * H) < W * 1.9:
                    seen.add(j)
                    stack.append(j)
        if len(grp) < 5:
            continue
        cx = sum((cells[g]["x"] + 0.5) * W for g in grp) / len(grp)
        cy = sum((cells[g]["y"] + 0.5) * H for g in grp) / len(grp)
        rs = [math.hypot((cells[g]["x"] + 0.5) * W - cx, (cells[g]["y"] + 0.5) * H - cy) for g in grp]
        mr = sum(rs) / len(rs)
        if mr > W and max(abs(r - mr) for r in rs) < mr * 0.3:
            out.append((grp, cx, cy, mr))
    return out


def shapes_from_cells(cells, pad=6):
    """（読み取った帯がない配置用）台の並びから島の形を作る。隣り合う台を1本の島にまとめ、輪の形の所は円卓にする。"""
    W, H = CELL_W, CELL_H
    out = []
    used = set()
    for grp, cx, cy, mr in _ring_groups(cells, set()):
        used.update(grp)
        out.append({"t": "arc", "cx": round(cx, 1), "cy": round(cy, 1), "r0": round(mr - H * 0.75, 1),
                    "r1": round(mr + H * 0.75, 1), "a0": None, "a1": None})
    left = list(range(len(cells)))
    for i in left:
        if i in used:
            continue
        # 横につながる台をまとめる
        c = cells[i]
        group = [i]
        used.add(i)
        changed = True
        while changed:
            changed = False
            for j, d in enumerate(cells):
                if j in used:
                    continue
                if any(abs(d["y"] - cells[g]["y"]) < 0.3 and abs(d["x"] - cells[g]["x"]) < 1.3 for g in group) or \
                   any(abs(d["x"] - cells[g]["x"]) < 0.3 and abs(d["y"] - cells[g]["y"]) < 1.3 for g in group):
                    group.append(j)
                    used.add(j)
                    changed = True
        xs = [cells[g]["x"] for g in group]
        ys = [cells[g]["y"] for g in group]
        out.append({"t": "rect", "x": round(min(xs) * W - pad, 1), "y": round(min(ys) * H - pad, 1),
                    "w": round((max(xs) - min(xs) + 1) * W + pad * 2, 1), "h": round((max(ys) - min(ys) + 1) * H + pad * 2, 1)})
    return out


def make_shapes(layout):
    """配置から島の形を作る。読み取った帯があればそれを使い、なければ台の並びから作る。"""
    bg = layout.get("background") or {}
    banks = layout.get("banks") or []
    if banks and bg.get("scale"):
        return shapes_from_banks(banks, bg["scale"], bg.get("x", 0), bg.get("y", 0))
    return shapes_from_cells(layout.get("cells", []))


def build_layout(banks, machines, image_path, bottom_up=True, right_first=True):
    assignment, rest, summary = assign_numbers(banks, machines, bottom_up, right_first)
    S = choose_scale(banks, assignment)
    cells = build_cells(banks, assignment, S)
    layout = {
        "cells": cells,
        "labels": [],
        "background": {"path": image_path, "x": 0, "y": 0, "scale": round(S, 3), "alpha": 0.3} if image_path else None,
        "banks": banks,
        "bank_options": {"bottom_up": bottom_up, "right_first": right_first},
        "cell_size": [CELL_W, CELL_H],
        "shapes": shapes_from_banks(banks, S),
    }
    return layout, rest, summary, assignment


# ================================================================ AI 読み取り

AI_SCHEMA = {
    "type": "object",
    "properties": {
        "banks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["row", "round"]},
                    "model": {"type": "string"},
                    "count": {"type": "integer"},
                    "x0": {"type": "number"}, "y0": {"type": "number"},
                    "x1": {"type": "number"}, "y1": {"type": "number"},
                    "cx": {"type": "number"}, "cy": {"type": "number"}, "r": {"type": "number"},
                },
                "required": ["kind", "model", "count", "x0", "y0", "x1", "y1", "cx", "cy", "r"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["banks"],
    "additionalProperties": False,
}


def load_floor_settings():
    try:
        with open(FLOOR_SETTINGS, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_floor_settings(data):
    with open(FLOOR_SETTINGS, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def ai_read_floor_map(image_path, model_counts, api_key=None):
    """Claude にフロアマップ画像を読ませて、列・円卓のリストを返す（画像の元px座標）。"""
    import anthropic

    img = Image.open(image_path).convert("RGB")
    w, h = img.size
    k = min(1.0, AI_MAX_SIDE / max(w, h))
    if k < 1.0:
        img = img.resize((int(w * k), int(h * k)), Image.LANCZOS)
    sw, sh = img.size
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    data = base64.standard_b64encode(buf.getvalue()).decode("ascii")

    model_list = "\n".join(f"- {m}（{n}台）" for m, n in model_counts)
    prompt = f"""これはパチンコ・パチスロホールのフロアマップ画像です（幅{sw}px × 高さ{sh}px）。
下の「対象機種リスト」の台がどこに並んでいるかを読み取り、台の並び（バンク）をすべて列挙してください。

バンクの種類:
- row: 島の片側に一列に並んだ台。機種名が書かれた帯（細長い枠）1本＝1バンク。
  1本の帯の中に複数の機種が区切って書かれていれば、機種ごとに別のバンクにする。
  x0,y0,x1,y1 にその帯（区切りなら機種の部分）の外枠の座標を入れる。cx,cy,r は 0。
- round: 円卓（台が円形に並ぶ配置。円や輪の絵の中に機種名がある所）。
  cx,cy に円の中心、r に台が並ぶ円の半径を入れる。x0,y0,x1,y1 は 0。

ルール:
- 座標はこの画像のピクセル座標（左上が0,0）。
- model には対象機種リストの名前をそのまま書く。どれか判別できない小さな枠の並びは「{OTHER}」。
- 対象機種リストに無い台（パチンコ台、別レートのコーナーなど）は出力しない。
- count はそのバンクの台数の見込み。枠が1台ずつ描かれていれば数える。分からなければ帯の長さから見積もる。
  同じ機種のバンクの count の合計が、リストの台数になるようにする。

対象機種リスト:
{model_list}
"""
    client = anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic()
    with client.beta.messages.stream(
        model=AI_MODEL,
        max_tokens=32000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": AI_SCHEMA}},
        messages=[{
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": data}},
                {"type": "text", "text": prompt},
            ],
        }],
    ) as stream:
        response = stream.get_final_message()
    if response.stop_reason == "refusal":
        raise RuntimeError("AIが読み取りを断りました。手動で列を描いてください。")
    if response.stop_reason == "max_tokens":
        raise RuntimeError("AIの出力が長すぎて途中で切れました。")
    text = next(b.text for b in response.content if b.type == "text")
    banks = []
    for b in json.loads(text)["banks"]:
        bank = {"kind": b["kind"], "model": b["model"], "count": int(b["count"]) or None, "reverse": False}
        if b["kind"] == "round":
            bank.update(cx=b["cx"] / k, cy=b["cy"] / k, r=max(b["r"], 5) / k)
        else:
            bank.update(x0=b["x0"] / k, y0=b["y0"] / k, x1=b["x1"] / k, y1=b["y1"] / k)
            if abs(bank["x1"] - bank["x0"]) < 2 or abs(bank["y1"] - bank["y0"]) < 2:
                continue
        banks.append(normalize_bank(bank))
    return banks


# ================================================================ 画面

class FloorImportWindow(tk.Toplevel):
    """フロアマップ画像の上に列・円卓を置き、台番号を割り当てて配置を作る画面。"""

    def __init__(self, parent_map):
        super().__init__(parent_map)
        self.pm = parent_map                       # FloorMapWindow
        self.title(f"フロアマップ画像から配置を作成 - {parent_map.store}")
        self.geometry("1400x880")
        self.transient(parent_map)

        lay = parent_map.layout
        self.banks = [dict(b) for b in lay.get("banks", [])]
        opts = lay.get("bank_options", {})
        bg = lay.get("background") or {}
        self.image_path = bg.get("path")
        self.img = None
        self.tkimg = None
        self.zoom = 1.0
        self.sel = None
        self._drag = None

        self.tool_var = tk.StringVar(value="select")
        self.bottom_up_var = tk.BooleanVar(value=opts.get("bottom_up", True))
        self.right_first_var = tk.BooleanVar(value=opts.get("right_first", True))

        self._build_ui()
        self._load_image()
        self.refresh()

    # ---------- データ
    def machines(self):
        """今選んでいる日付の [(台番号, 機種名)]。"""
        return [(n, r.get("機種名", "")) for n, r in self.pm.day.items()]

    def model_counts(self):
        counts = {}
        for _, m in self.machines():
            counts[m] = counts.get(m, 0) + 1
        return sorted(counts.items(), key=lambda x: (-x[1], x[0]))

    # ---------- UI
    def _build_ui(self):
        top = ttk.Frame(self, padding=(8, 6))
        top.pack(fill=tk.X)
        ttk.Button(top, text="① マップ画像を選ぶ…", command=self.choose_image).pack(side=tk.LEFT)
        ttk.Button(top, text="② 自動読み取り（無料）", command=self.run_free).pack(side=tk.LEFT, padx=(8, 0))
        ttk.Label(top, text="手で追加:").pack(side=tk.LEFT, padx=(14, 4))
        for val, text in (("select", "選択・移動"), ("click", "帯をクリックで追加"),
                          ("row", "列を描く（ドラッグ）"), ("round", "円卓を描く（中心からドラッグ）")):
            ttk.Radiobutton(top, text=text, value=val, variable=self.tool_var).pack(side=tk.LEFT, padx=2)
        ttk.Button(top, text="－", width=3, command=lambda: self.set_zoom(self.zoom / 1.25)).pack(side=tk.LEFT, padx=(14, 0))
        ttk.Button(top, text="＋", width=3, command=lambda: self.set_zoom(self.zoom * 1.25)).pack(side=tk.LEFT)
        ttk.Button(top, text="AI読み取り（有料・任意）", command=self.run_ai).pack(side=tk.RIGHT)
        self.date_label = ttk.Label(top, foreground="gray")
        self.date_label.pack(side=tk.RIGHT, padx=10)

        main = ttk.Panedwindow(self, orient=tk.HORIZONTAL)
        main.pack(fill=tk.BOTH, expand=True)
        cf = ttk.Frame(main)
        self.canvas = tk.Canvas(cf, background="#f4f4f4", highlightthickness=0)
        xs = ttk.Scrollbar(cf, orient=tk.HORIZONTAL, command=self.canvas.xview)
        ys = ttk.Scrollbar(cf, orient=tk.VERTICAL, command=self.canvas.yview)
        self.canvas.configure(xscrollcommand=xs.set, yscrollcommand=ys.set)
        self.canvas.grid(row=0, column=0, sticky="nsew")
        ys.grid(row=0, column=1, sticky="ns")
        xs.grid(row=1, column=0, sticky="ew")
        cf.rowconfigure(0, weight=1)
        cf.columnconfigure(0, weight=1)
        main.add(cf, weight=3)

        side = ttk.Frame(main, padding=8)
        main.add(side, weight=1)
        ttk.Label(side, text="列・円卓の一覧（クリックで選択）").pack(anchor="w")
        cols = ("kind", "model", "count", "nums")
        self.tree = ttk.Treeview(side, columns=cols, show="headings", height=14, selectmode="browse")
        for c, t, w in (("kind", "種類", 50), ("model", "機種", 200), ("count", "台数", 50), ("nums", "割当", 110)):
            self.tree.heading(c, text=t)
            self.tree.column(c, width=w, anchor="w")
        self.tree.pack(fill=tk.BOTH, expand=True)
        self.tree.bind("<<TreeviewSelect>>", self.on_tree_select)

        ed = ttk.LabelFrame(side, text="選択中の列・円卓", padding=6)
        ed.pack(fill=tk.X, pady=6)
        ttk.Label(ed, text="機種").grid(row=0, column=0, sticky="w")
        self.model_var = tk.StringVar()
        self.model_combo = ttk.Combobox(ed, textvariable=self.model_var, width=34)
        self.model_combo.grid(row=0, column=1, columnspan=3, sticky="we", pady=2)
        self.model_combo.bind("<<ComboboxSelected>>", lambda e: self.apply_edit())
        self.model_combo.bind("<Return>", lambda e: self.apply_edit())
        ttk.Label(ed, text="台数").grid(row=1, column=0, sticky="w")
        self.count_var = tk.StringVar()
        cnt = ttk.Entry(ed, textvariable=self.count_var, width=6)
        cnt.grid(row=1, column=1, sticky="w")
        cnt.bind("<Return>", lambda e: self.apply_edit())
        cnt.bind("<FocusOut>", lambda e: self.apply_edit())
        ttk.Label(ed, text="空欄＝自動", foreground="gray").grid(row=1, column=2, sticky="w")
        self.rev_var = tk.BooleanVar()
        ttk.Checkbutton(ed, text="この列は番号を逆向きに振る", variable=self.rev_var,
                        command=self.apply_edit).grid(row=2, column=0, columnspan=3, sticky="w")
        ttk.Button(ed, text="削除", command=self.delete_bank).grid(row=3, column=0, sticky="w", pady=(4, 0))
        ttk.Button(ed, text="円卓にする", command=self.to_round).grid(row=3, column=1, sticky="w", pady=(4, 0))
        ttk.Label(ed, text="（輪の中の帯を選んで押す）", foreground="gray").grid(row=3, column=2, columnspan=2, sticky="w")
        ed.columnconfigure(1, weight=1)

        of = ttk.LabelFrame(side, text="台番号の振り方", padding=6)
        of.pack(fill=tk.X)
        ttk.Checkbutton(of, text="下の列から上へ番号が増える", variable=self.bottom_up_var,
                        command=self.refresh).pack(anchor="w")
        ttk.Checkbutton(of, text="同じ高さなら右から振る", variable=self.right_first_var,
                        command=self.refresh).pack(anchor="w")

        ttk.Label(side, text="機種ごとの台数（データ／枠）").pack(anchor="w", pady=(8, 0))
        self.summary = tk.Text(side, height=10, width=40, font=("Meiryo UI", 9))
        self.summary.pack(fill=tk.BOTH, expand=True)

        bottom = ttk.Frame(self, padding=(8, 6))
        bottom.pack(fill=tk.X)
        self.status_var = tk.StringVar(value="マップ画像を選んで「自動読み取り（無料）」を押すか、機種名の帯をクリックして追加してください。")
        ttk.Label(bottom, textvariable=self.status_var).pack(side=tk.LEFT)
        ttk.Button(bottom, text="③ この内容で配置を作成", command=self.create_layout).pack(side=tk.RIGHT)
        ttk.Button(bottom, text="閉じる", command=self.destroy).pack(side=tk.RIGHT, padx=6)

        c = self.canvas
        c.bind("<ButtonPress-1>", self.on_press)
        c.bind("<B1-Motion>", self.on_motion)
        c.bind("<ButtonRelease-1>", self.on_release)
        c.bind("<MouseWheel>", lambda e: c.yview_scroll(-int(e.delta / 120), "units"))
        c.bind("<Shift-MouseWheel>", lambda e: c.xview_scroll(-int(e.delta / 120), "units"))
        c.bind("<Control-MouseWheel>", lambda e: self.set_zoom(self.zoom * (1.1 if e.delta > 0 else 1 / 1.1)))
        self.bind("<Delete>", lambda e: None if isinstance(self.focus_get(), (tk.Entry, ttk.Entry, ttk.Combobox))
                  else self.delete_bank())

    # ---------- 画像
    def choose_image(self):
        if Image is None:
            messagebox.showerror("エラー", "画像の読み込みには Pillow が必要です。", parent=self)
            return
        path = filedialog.askopenfilename(parent=self, title="フロアマップ画像を選択",
                                          filetypes=[("画像", "*.png *.jpg *.jpeg *.webp *.gif *.bmp"), ("すべて", "*.*")])
        if not path:
            return
        os.makedirs(floormap.LAYOUT_DIR, exist_ok=True)
        ext = os.path.splitext(path)[1].lower() or ".png"
        dest = os.path.join(floormap.LAYOUT_DIR, floormap.safe_name(self.pm.store) + "_floormap" + ext)
        try:
            if os.path.abspath(path) != os.path.abspath(dest):
                shutil.copyfile(path, dest)
        except Exception as e:
            messagebox.showerror("エラー", f"画像をコピーできませんでした:\n{e}", parent=self)
            return
        if self.banks and not messagebox.askyesno("画像の変更", "今の列・円卓をすべて消して、新しい画像で始めますか？", parent=self):
            return
        self.banks = []
        self.image_path = dest
        self._load_image()
        self.refresh()

    def _load_image(self):
        self.img = None
        if self.image_path and Image is not None and os.path.exists(self.image_path):
            try:
                self.img = Image.open(self.image_path).convert("RGB")
            except Exception as e:
                self.status_var.set(f"画像を開けません: {e}")
        if self.img is not None:
            self.update_idletasks()
            w = max(self.canvas.winfo_width(), 800)
            self.zoom = min(2.5, max(0.3, (w - 20) / self.img.width))
        self._render_image()

    def _render_image(self):
        if self.img is None:
            self.tkimg = None
            return
        w, h = int(self.img.width * self.zoom), int(self.img.height * self.zoom)
        self.tkimg = ImageTk.PhotoImage(self.img.resize((max(w, 1), max(h, 1))))

    def set_zoom(self, z):
        self.zoom = min(max(z, 0.2), 6.0)
        self._render_image()
        self.redraw()

    # ---------- 描画
    def refresh(self):
        """割当を計算し直して、一覧・キャンバス・集計を更新する。"""
        m = self.machines()
        self.date_label.config(text=f"使うデータ: {self.pm.date_var.get() or 'なし'}（{len(m)}台）")
        if self.sel is None:
            self.model_combo["values"] = [UNSET, OTHER] + [name for name, _ in self.model_counts()]
        if m and self.banks:
            self.assign, self.rest, summ = assign_numbers(self.banks, m, self.bottom_up_var.get(),
                                                          self.right_first_var.get())
        else:
            self.assign, self.rest, summ = {}, [], []
        # 一覧
        self.tree.delete(*self.tree.get_children())
        for i, b in enumerate(self.banks):
            nums = self.assign.get(i, [])
            rng = f"{nums[0]}〜{nums[-1]}（{len(nums)}）" if nums else "-"
            self.tree.insert("", "end", iid=str(i), values=(
                "円卓" if b["kind"] == "round" else ("縦列" if is_vertical(b) else "列"),
                b.get("model") or UNSET, b.get("count") or "自動", rng))
        if self.sel is not None and self.sel < len(self.banks):
            self.tree.selection_set(str(self.sel))
        # 集計
        self.summary.delete("1.0", tk.END)
        placed = {name for name, _, _ in summ}
        lines = []
        for name, n, cap in summ:
            mark = "" if n == cap else "  ←要確認"
            lines.append(f"{name}: {n}台 / 枠{cap}{mark}")
        missing = [(name, n) for name, n in self.model_counts() if name not in placed]
        if missing:
            lines.append("")
            lines.append("■ 列が無い機種（その他の枠に入るか未配置）")
            lines += [f"{name}: {n}台" for name, n in missing]
        if self.rest:
            lines.append("")
            lines.append(f"■ 未配置 {len(self.rest)}台: " + ", ".join(map(str, self.rest[:30])))
        self.summary.insert("1.0", "\n".join(lines) if lines else "まだ列・円卓がありません。")
        self.redraw()

    def ip(self, v):
        return v * self.zoom + 10

    def redraw(self):
        c = self.canvas
        c.delete("all")
        if self.tkimg is not None:
            c.create_image(10, 10, image=self.tkimg, anchor="nw")
        for i, b in enumerate(self.banks):
            sel = i == self.sel
            color = "#d00000" if sel else ("#e07b00" if not b.get("model") else
                                           ("#7a7a7a" if b["model"] == OTHER else "#1a5fd0"))
            nums = self.assign.get(i, []) if hasattr(self, "assign") else []
            name = b.get("model") or ""
            if not name:
                label = "未設定"
            elif name == OTHER:
                label = f"他 {len(nums)}"
            else:
                label = f"{floormap.short_name(name).replace(chr(10), '')} {len(nums)}"
            if b["kind"] == "round":
                x, y, r = self.ip(b["cx"]), self.ip(b["cy"]), b["r"] * self.zoom
                c.create_oval(x - r, y - r, x + r, y + r, outline=color, width=3 if sel else 2, tags=("b", f"b{i}"))
                c.create_text(x, y, text=label, fill=color, font=("Meiryo UI", 9, "bold"), tags=("b", f"b{i}"))
            else:
                x0, y0, x1, y1 = self.ip(b["x0"]), self.ip(b["y0"]), self.ip(b["x1"]), self.ip(b["y1"])
                c.create_rectangle(x0, y0, x1, y1, outline=color, width=3 if sel else 2,
                                   stipple="gray25", fill=color, tags=("b", f"b{i}"))
                c.create_text((x0 + x1) / 2, (y0 + y1) / 2, text=label, fill="#000",
                              font=("Meiryo UI", 8, "bold"), tags=("b", f"b{i}"))
                # 番号の進む向き（矢印）
                if nums:
                    v = is_vertical(b)
                    if v:
                        a, z = (y1 - 4, y0 + 4) if b.get("reverse") else (y0 + 4, y1 - 4)
                        c.create_line(x1 + 6, a, x1 + 6, z, arrow=tk.LAST, fill=color, width=2)
                    else:
                        a, z = (x1 - 4, x0 + 4) if b.get("reverse") else (x0 + 4, x1 - 4)
                        c.create_line(a, y1 + 5, z, y1 + 5, arrow=tk.LAST, fill=color, width=2)
        w = self.ip(self.img.width) + 20 if self.img is not None else 1000
        h = self.ip(self.img.height) + 20 if self.img is not None else 800
        c.configure(scrollregion=(0, 0, w, h))

    # ---------- 操作
    def to_img(self, e):
        return (self.canvas.canvasx(e.x) - 10) / self.zoom, (self.canvas.canvasy(e.y) - 10) / self.zoom

    def bank_at(self, x, y):
        hit = None
        for i, b in enumerate(self.banks):
            if b["kind"] == "round":
                if math.hypot(x - b["cx"], y - b["cy"]) <= b["r"] + 4 / self.zoom:
                    hit = i
            elif b["x0"] - 2 <= x <= b["x1"] + 2 and b["y0"] - 2 <= y <= b["y1"] + 2:
                hit = i
        return hit

    def on_press(self, e):
        if self.img is None:
            return
        x, y = self.to_img(e)
        tool = self.tool_var.get()
        if tool == "click":
            self.add_by_click(x, y)
            return
        if tool == "select":
            i = self.bank_at(x, y)
            self.select(i)
            if i is not None:
                self._drag = {"mode": "move", "i": i, "x": x, "y": y, "orig": dict(self.banks[i])}
            return
        self._drag = {"mode": tool, "x": x, "y": y, "item": None}

    def on_motion(self, e):
        d = self._drag
        if not d:
            return
        x, y = self.to_img(e)
        c = self.canvas
        if d["mode"] == "move":
            b, o = self.banks[d["i"]], d["orig"]
            dx, dy = x - d["x"], y - d["y"]
            for k in ("x0", "x1", "cx"):
                if k in o:
                    b[k] = o[k] + dx
            for k in ("y0", "y1", "cy"):
                if k in o:
                    b[k] = o[k] + dy
            self.redraw()
            return
        if d["item"]:
            c.delete(d["item"])
        if d["mode"] == "row":
            d["item"] = c.create_rectangle(self.ip(d["x"]), self.ip(d["y"]), self.ip(x), self.ip(y),
                                           outline="#d00000", width=2, dash=(4, 2))
        else:
            r = math.hypot(x - d["x"], y - d["y"]) * self.zoom
            cx, cy = self.ip(d["x"]), self.ip(d["y"])
            d["item"] = c.create_oval(cx - r, cy - r, cx + r, cy + r, outline="#d00000", width=2, dash=(4, 2))

    def on_release(self, e):
        d = self._drag
        self._drag = None
        if not d:
            return
        x, y = self.to_img(e)
        if d["mode"] == "move":
            self.refresh()
            return
        if d["mode"] == "row":
            if abs(x - d["x"]) < 4 or abs(y - d["y"]) < 3:
                self.redraw()
                return
            bank = normalize_bank({"kind": "row", "x0": d["x"], "y0": d["y"], "x1": x, "y1": y})
        else:
            r = math.hypot(x - d["x"], y - d["y"])
            if r < 5:
                self.redraw()
                return
            bank = {"kind": "round", "cx": d["x"], "cy": d["y"], "r": r}
        bank.update(model=self._guess_model(), count=None, reverse=False)
        self.banks.append(bank)
        self.sel = len(self.banks) - 1
        self.refresh()
        self.load_editor()
        self.model_combo.focus_set()
        self.status_var.set("右の「機種」で、この列の機種を選んでください（台数は空欄なら自動）。")

    def _guess_model(self):
        """直前に選んでいた機種を引き継ぐ（同じ機種の列を続けて描きやすいように）。"""
        if self.sel is not None and self.sel < len(self.banks):
            return self.banks[self.sel].get("model") or ""
        return ""

    def select(self, i):
        self.sel = i
        if i is None:
            self.tree.selection_remove(self.tree.selection())
        else:
            self.tree.selection_set(str(i))
            self.tree.see(str(i))
        self.load_editor()
        self.redraw()

    def on_tree_select(self, e):
        s = self.tree.selection()
        if s and int(s[0]) != self.sel:
            self.sel = int(s[0])
            self.load_editor()
            self.redraw()

    def load_editor(self):
        if self.sel is None or self.sel >= len(self.banks):
            self.model_var.set("")
            self.count_var.set("")
            self.rev_var.set(False)
            return
        b = self.banks[self.sel]
        names = [m for m, _ in self.model_counts()]
        if b.get("ocr"):
            names = ranked_models(b["ocr"], names)     # 読み取った文字に近い順
        self.model_combo["values"] = [UNSET, OTHER] + names
        self.model_var.set(b.get("model") or UNSET)
        self.count_var.set(str(b["count"]) if b.get("count") else "")
        self.rev_var.set(bool(b.get("reverse")))

    def apply_edit(self):
        if self.sel is None or self.sel >= len(self.banks):
            return
        b = self.banks[self.sel]
        v = self.model_var.get().strip()
        b["model"] = "" if v in ("", UNSET) else v
        try:
            b["count"] = int(self.count_var.get()) if self.count_var.get().strip() else None
        except ValueError:
            b["count"] = None
        b["reverse"] = self.rev_var.get()
        self.refresh()

    def delete_bank(self):
        if self.sel is None or self.sel >= len(self.banks):
            return
        del self.banks[self.sel]
        self.sel = None
        self.load_editor()
        self.refresh()

    def to_round(self):
        if self.sel is None or self.sel >= len(self.banks):
            messagebox.showinfo("円卓にする", "円卓の中にある帯を選んでから押してください。", parent=self)
            return
        if self.banks[self.sel]["kind"] == "round":
            return
        self.sel = merge_to_round(self.banks, self.sel)
        self.refresh()
        self.load_editor()
        self.status_var.set("円卓にしました。大きさや位置がずれていたら、削除して「円卓を描く」で描き直せます。")

    # ---------- 無料の自動読み取り
    def run_free(self):
        if self.img is None:
            messagebox.showinfo("自動読み取り", "先にマップ画像を選んでください。", parent=self)
            return
        if not self.machines():
            messagebox.showinfo("自動読み取り", "全台データがありません。先にデータ取得をしてください。", parent=self)
            return
        if self.banks and not messagebox.askyesno("自動読み取り", "今の列・円卓を消して、読み取り結果に置き換えますか？", parent=self):
            return
        self.status_var.set("マップを読み取っています…（数秒〜20秒ほど）")
        self.config(cursor="watch")
        models = [m for m, _ in self.model_counts()]

        def work():
            try:
                banks, n_boxes = free_read_floor_map(self.image_path, models)
                self.after(0, lambda: self._free_done(banks, n_boxes, None))
            except Exception as e:
                msg = str(e)
                self.after(0, lambda: self._free_done(None, 0, msg))

        threading.Thread(target=work, daemon=True).start()

    def _free_done(self, banks, n_boxes, err):
        self.config(cursor="")
        if err:
            self.status_var.set("読み取りに失敗しました。")
            messagebox.showerror("自動読み取り", err + "\n\n「帯をクリックで追加」で1本ずつ追加することはできます。", parent=self)
            return
        self.banks = banks
        self.sel = None
        self.refresh()
        self.status_var.set(
            f"{len(banks)}本の帯の機種を読み取りました。足りない帯は「帯をクリックで追加」でクリック、"
            "円卓は輪の中の帯を選んで「円卓にする」。右下の「←要確認」も見てください。")

    def add_by_click(self, x, y):
        """クリックした帯の外枠を自動で見つけて列を追加し、文字を読んで機種を推定する。"""
        i = self.bank_at(x, y)
        if i is not None:
            self.select(i)
            return
        box = region_at(self.img, x, y)
        if box is None:
            self.status_var.set("帯の枠が見つかりませんでした。「列を描く（ドラッグ）」で描いてください。")
            return
        bank = normalize_bank({"kind": "row", "x0": box[0], "y0": box[1], "x1": box[2], "y1": box[3],
                               "model": "", "count": None, "reverse": False})
        self.config(cursor="watch")
        self.update_idletasks()
        try:
            text = ocr_boxes(self.img, [box])[0]
        except Exception:
            text = ""
        finally:
            self.config(cursor="")
        bank["ocr"] = text
        m = best_model_from_ocr(text, [m for m, _ in self.model_counts()], threshold=0.45)
        bank["model"] = m or ""
        self.banks.append(bank)
        self.sel = len(self.banks) - 1
        self.refresh()
        self.load_editor()
        if m:
            self.status_var.set(f"「{m}」として追加しました（違っていたら右の機種を変えてください）。")
        else:
            self.status_var.set("追加しました。右の「機種」で機種を選んでください（読み取った文字に近い順に並んでいます）。")

    # ---------- AI
    def run_ai(self):
        if self.img is None:
            messagebox.showinfo("AI読み取り", "先にマップ画像を選んでください。", parent=self)
            return
        if not self.machines():
            messagebox.showinfo("AI読み取り", "全台データがありません。先にデータ取得をしてください。", parent=self)
            return
        try:
            import anthropic  # noqa: F401
        except ImportError:
            messagebox.showerror("AI読み取り", "anthropic パッケージが入っていません（pip install anthropic）。", parent=self)
            return
        settings = load_floor_settings()
        key = os.environ.get("ANTHROPIC_API_KEY") or settings.get("anthropic_api_key")
        if not key:
            key = simpledialog.askstring(
                "Claude APIキー",
                "AI読み取りには Claude の APIキーが必要です（1回の読み取りで数十円程度の料金がかかります）。\n"
                "APIキーを入力してください（このPCの floor_settings.json に保存されます）:",
                parent=self, show="*")
            if not key:
                return
            settings["anthropic_api_key"] = key.strip()
            save_floor_settings(settings)
        if self.banks and not messagebox.askyesno("AI読み取り", "今の列・円卓を消して、AIの読み取り結果に置き換えますか？", parent=self):
            return
        self.status_var.set("AIがフロアマップを読み取っています…（1〜3分ほどかかります）")
        self.config(cursor="watch")
        counts = self.model_counts()

        def work():
            try:
                banks = ai_read_floor_map(self.image_path, counts, api_key=key)
                self.after(0, lambda: self._ai_done(banks, None))
            except Exception as e:
                msg = str(e)
                try:
                    import anthropic
                    if isinstance(e, anthropic.AuthenticationError):
                        s = load_floor_settings()
                        s.pop("anthropic_api_key", None)
                        save_floor_settings(s)
                        msg = "APIキーが正しくありません。もう一度実行して入力し直してください。"
                    elif isinstance(e, anthropic.RateLimitError):
                        msg = "APIの利用上限に達しました。しばらく待ってから実行してください。"
                    elif isinstance(e, anthropic.APIConnectionError):
                        msg = "ネットに接続できませんでした。"
                except Exception:
                    pass
                self.after(0, lambda: self._ai_done(None, msg))

        threading.Thread(target=work, daemon=True).start()

    def _ai_done(self, banks, err):
        self.config(cursor="")
        if err:
            self.status_var.set("AI読み取りに失敗しました。")
            messagebox.showerror("AI読み取り", err, parent=self)
            return
        self.banks = banks
        self.sel = None
        self.refresh()
        self.status_var.set(f"AIが {len(banks)} 個の列・円卓を読み取りました。位置や機種を確認・修正してから「配置を作成」を押してください。")

    # ---------- 作成
    def create_layout(self):
        m = self.machines()
        if not m:
            messagebox.showinfo("配置を作成", "全台データがありません。先にデータ取得をしてください。", parent=self)
            return
        if not self.banks:
            messagebox.showinfo("配置を作成", "列・円卓がまだありません。", parent=self)
            return
        if self.pm.layout.get("cells") and not messagebox.askyesno(
                "配置を作成", "今のフロアマップの配置を置き換えます。よろしいですか？", parent=self):
            return
        layout, rest, _, _ = build_layout(self.banks, m, self.image_path,
                                          self.bottom_up_var.get(), self.right_first_var.get())
        self.pm.apply_layout(layout)
        msg = f"{len(layout['cells'])}台を配置しました。"
        if rest:
            msg += f"\n未配置が {len(rest)}台あります（フロアマップ画面の「未配置の台を追加」で追加できます）。"
        msg += "\n細かい位置や台番号は、フロアマップ画面の「配置を編集」で直せます。保存も忘れずに。"
        messagebox.showinfo("配置を作成", msg, parent=self.pm)
        self.destroy()
