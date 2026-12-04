"""新しい画面（HTML/CSS/JS を Edge WebView2 で表示）と Python 側の処理をつなぐ。

画面のファイルは webui/ にある。Python の関数は Api クラスのメソッドとして画面から呼ばれる。
"""
import os
import sys
import json
import base64
import shutil
import datetime
import threading
import mimetypes

import pandas as pd
import webview

import app as core
import floormap as fm
import floor_import as fi
import analysis as an


def resource_path(*parts):
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, *parts)


class _Var:
    def __init__(self, v):
        self.v = v

    def get(self):
        return self.v


class Fetcher(core.MinRepoApp):
    """取得処理（app.py の MinRepoApp）を画面なしで動かすための版。進み具合は画面へ送る。"""

    def __init__(self, api, fetch_all):
        self._api = api
        self.history = self.load_settings()
        self.fetch_all_var = _Var(fetch_all)

    def log(self, msg):
        self._api._push("fetchLog", msg)

    def on_done(self, store_name):
        self._api._data_cache.clear()
        self._api._push("fetchDone", {"store": store_name,
                                      "excel": f"{store_name}_hanahana_analysis.xlsx"})

    def on_error(self, msg):
        self._api._push("fetchError", msg)

    def on_finished(self):
        self._api._busy = False
        self._api._push("fetchFinished", None)


def _clean(v):
    """JSON にできる値へ（NaN → None）。"""
    if v is None:
        return None
    if isinstance(v, float) and v != v:
        return None
    if hasattr(v, "item"):
        return v.item()
    return v


class Api:
    def __init__(self):
        self._win = None
        self._busy = False
        self._data_cache = {}

    # ------------------------------------------------------------ 共通
    def _push(self, event, payload):
        if self._win is not None:
            self._win.evaluate_js(f"window.onPush && window.onPush({json.dumps(event)}, {json.dumps(payload, ensure_ascii=False)})")

    def _settings(self):
        try:
            with open(core.SETTINGS_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
        urls = []
        for item in data.get("urls", []):
            urls.append({"name": "名称未設定", "url": item} if isinstance(item, str) else item)
        aliases = data.get("aliases", {}) if isinstance(data.get("aliases"), dict) else {}
        return urls, aliases

    def _raw_settings(self):
        try:
            with open(core.SETTINGS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}

    def _save_settings(self, urls, aliases, **extra):
        data = self._raw_settings()          # 他の項目（その他の機種の選択など）は残す
        data.update({"urls": urls, "aliases": aliases}, **extra)
        with open(core.SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=4)

    def init(self):
        urls, aliases = self._settings()
        y = datetime.date.today() - datetime.timedelta(days=1)
        return {
            "urls": urls,
            "aliases": aliases,
            "groups": {g: [m for m, _ in ms] for g, ms in core.TARGET_GROUPS.items()},
            "yesterday": y.isoformat(),
            "stores": fm.list_stores(),
            "cell": [fm.CELL_W, fm.CELL_H],
            "levels": [[th, color, label] for th, color, label in fm.DIFF_LEVELS],
            "colors": {"normal": fm.COLOR_NORMAL, "nodata": fm.COLOR_NODATA},
        }

    def save_urls(self, urls):
        _, aliases = self._settings()
        self._save_settings(urls, aliases)
        return True

    def save_aliases(self, aliases):
        urls, _ = self._settings()
        clean = {k: [n.strip() for n in v if n.strip()] for k, v in aliases.items()}
        self._save_settings(urls, {k: v for k, v in clean.items() if v})
        return True

    def open_folder(self):
        os.startfile(os.getcwd())
        return True

    # ------------------------------------------------------------ データ取得
    def store_models(self, store):
        """その店の全台データにある機種（その他の機種を選ぶ用）と、前回選んだ機種。"""
        chosen = self._raw_settings().get("extra_models", {}).get(store, [])
        return {"models": an.store_models(store) if store else [], "chosen": chosen}

    def save_extra(self, store, models):
        urls, aliases = self._settings()
        em = self._raw_settings().get("extra_models", {})
        em[store] = models
        self._save_settings(urls, aliases, extra_models=em)
        return True

    def analyze(self, store):
        try:
            return an.analyze(store)
        except Exception as e:
            import traceback
            traceback.print_exc()
            return {"ok": False, "reason": "error", "error": str(e)}

    def start_fetch(self, url, start, end, models, fetch_all, extra_models=None):
        if self._busy:
            return {"ok": False, "error": "取得中です。終わるまで待ってください。"}
        if not url:
            return {"ok": False, "error": "店舗のURLを入れてください。"}
        if not models and not fetch_all:
            return {"ok": False, "error": "対象機種を1つ以上選ぶか、全台データの取得をオンにしてください。"}
        s = datetime.date.fromisoformat(start)
        e = datetime.date.fromisoformat(end)
        if s > e:
            s, e = e, s
        urls, aliases = self._settings()
        if not any(u.get("url") == url for u in urls):
            urls.insert(0, {"name": "自動保存", "url": url})
            self._save_settings(urls, aliases)
        self._busy = True
        f = Fetcher(self, fetch_all)
        threading.Thread(target=f.run_process, args=(url, s, e, models, extra_models or []), daemon=True).start()
        return {"ok": True}

    # ------------------------------------------------------------ フロアマップ
    def _data(self, store):
        if store not in self._data_cache:
            path = fm.all_machines_csv_path(store)
            df = None
            if os.path.exists(path):
                try:
                    df = pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
                except Exception:
                    df = None
            self._data_cache[store] = df
        return self._data_cache[store]

    def _dates(self, store):
        df = self._data(store)
        if df is None:
            return []
        return sorted(df["日付"].dropna().unique(), key=fm.date_sort_key, reverse=True)

    def _image_info(self, path):
        if not path or not os.path.exists(path):
            return None
        mime = mimetypes.guess_type(path)[0] or "image/png"
        if path.lower().endswith(".webp"):
            mime = "image/webp"
        with open(path, "rb") as f:
            data = base64.b64encode(f.read()).decode("ascii")
        w = h = 0
        if fm.Image is not None:
            with fm.Image.open(path) as im:
                w, h = im.size
        return {"path": path, "url": f"data:{mime};base64,{data}", "w": w, "h": h}

    def floor_stores(self):
        return fm.list_stores()

    def floor_load(self, store):
        doc, saved = fm.load_doc(store)
        images = [self._image_info((fl.get("background") or {}).get("path")) for fl in doc["floors"]]
        return {"doc": doc, "saved": saved, "dates": self._dates(store), "images": images}

    def floor_day(self, store, date):
        """その日の台ごとのデータ。前のデータ日と機種が違う台は入替として印を付ける。"""
        df = self._data(store)
        if df is None or not date:
            return {}
        dates = self._dates(store)
        prev_date = dates[dates.index(date) + 1] if date in dates and dates.index(date) + 1 < len(dates) else None
        prev = {}
        if prev_date:
            for r in df[df["日付"] == prev_date].to_dict("records"):
                prev[int(r["台番号"])] = r.get("機種名")
        out = {}
        for r in df[df["日付"] == date].to_dict("records"):
            try:
                n = int(r["台番号"])
            except (TypeError, ValueError):
                continue
            m = r.get("機種名")
            pm = prev.get(n)
            out[str(n)] = {"m": m, "d": _clean(r.get("差枚数")), "g": _clean(r.get("G数")),
                           "r": _clean(r.get("出率")) or "", "prev": pm if (pm and pm != m) else None,
                           "new": n not in prev and bool(prev)}
        return out

    def floor_day_totals(self, store):
        """カレンダー用：日付ごとの総差枚と台数。"""
        df = self._data(store)
        if df is None or df.empty:
            return {}
        out = {}
        for d, g in df.groupby("日付"):
            dt = fm.date_sort_key(d)
            diffs = pd.to_numeric(g["差枚数"], errors="coerce")
            out[d] = {"iso": dt.isoformat(), "total": int(diffs.fillna(0).sum()),
                      "n": int(len(g)), "plus": int((diffs > 0).sum())}
        return out

    def floor_history(self, store, num, date, n=10):
        df = self._data(store)
        if df is None:
            return []
        dates = self._dates(store)
        i = dates.index(date) if date in dates else 0
        pick = dates[i:i + n]
        sub = df[(df["台番号"] == int(num)) & (df["日付"].isin(pick))]
        by = {r["日付"]: r for r in sub.to_dict("records")}
        return [{"date": d, "m": by[d].get("機種名") if d in by else None,
                 "d": _clean(by[d].get("差枚数")) if d in by else None} for d in pick]

    def floor_save(self, store, doc):
        fm.save_doc(store, doc)
        return True

    def make_shapes(self, layout):
        return fi.make_shapes(layout)

    def floor_reset(self, store, floor_index=0):
        return fm.seed_layout(store) if int(floor_index) == 0 else {"cells": [], "labels": [], "background": None}

    def _pick_image(self):
        res = self._win.create_file_dialog(webview.OPEN_DIALOG, allow_multiple=False,
                                           file_types=("画像 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)", "すべて (*.*)"))
        if not res:
            return None
        return res[0] if isinstance(res, (list, tuple)) else res

    def _image_name(self, store, floor_id, suffix):
        base = fm.safe_name(store) + ("" if floor_id in (None, "", "f1") else "_" + fm.safe_name(str(floor_id)))
        return os.path.join(fm.LAYOUT_DIR, base + suffix)

    def choose_image(self, store, floor_id=None):
        src = self._pick_image()
        if not src:
            return None
        os.makedirs(fm.LAYOUT_DIR, exist_ok=True)
        ext = os.path.splitext(src)[1].lower() or ".png"
        dest = self._image_name(store, floor_id, "_floormap" + ext)
        if os.path.abspath(src) != os.path.abspath(dest):
            shutil.copyfile(src, dest)
        return self._image_info(dest)

    def append_image(self, store, floor_id, base_path, side):
        """今の画像の右か下に、もう1枚の画像をつなげる（同じフロアが2枚に分かれているとき）。"""
        src = self._pick_image()
        if not src:
            return None
        os.makedirs(fm.LAYOUT_DIR, exist_ok=True)
        dest = self._image_name(store, floor_id, "_floormap_joined.png")
        fm.stitch_images(base_path, src, "right" if side == "right" else "below", dest)
        return self._image_info(dest)

    # ------------------------------------------------------------ マップ画像から作成
    def _machines(self, store, date):
        return [(int(n), v["m"]) for n, v in self.floor_day(store, date).items()]

    def imp_models(self, store, date):
        counts = {}
        for _, m in self._machines(store, date):
            counts[m] = counts.get(m, 0) + 1
        return sorted(([m, c] for m, c in counts.items()), key=lambda x: (-x[1], x[0]))

    def imp_free_read(self, store, date, image_path):
        models = [m for m, _ in self.imp_models(store, date)]
        banks, n = fi.free_read_floor_map(image_path, models)
        return {"banks": banks, "boxes": n}

    def imp_click(self, store, date, image_path, x, y):
        img = fm.Image.open(image_path).convert("RGB")
        box = fi.region_at(img, x, y)
        if box is None:
            return None
        try:
            text = fi.ocr_boxes(img, [box])[0]
        except Exception:
            text = ""
        models = [m for m, _ in self.imp_models(store, date)]
        m = fi.best_model_from_ocr(text, models, threshold=0.45)
        return {"kind": "row", "x0": box[0], "y0": box[1], "x1": box[2], "y1": box[3],
                "model": m or "", "count": None, "reverse": False, "ocr": text,
                "ranked": fi.ranked_models(text, models)[:8] if text else []}

    def imp_round(self, banks, i):
        banks = [dict(b) for b in banks]
        j = fi.merge_to_round(banks, int(i))
        return {"banks": banks, "sel": j}

    def imp_assign(self, store, date, banks, bottom_up, right_first):
        m = self._machines(store, date)
        if not m or not banks:
            return {"assign": {}, "rest": [], "summary": []}
        a, rest, summ = fi.assign_numbers(banks, m, bottom_up, right_first)
        return {"assign": {str(k): v for k, v in a.items()}, "rest": rest,
                "summary": [[n, c, cap] for n, c, cap in summ]}

    def imp_build(self, store, date, banks, image_path, bottom_up, right_first):
        layout, rest, _, _ = fi.build_layout(banks, self._machines(store, date), image_path, bottom_up, right_first)
        layout["cell_size"] = [fm.CELL_W, fm.CELL_H]
        return {"layout": layout, "rest": rest, "image": self._image_info(image_path)}


def main():
    api = Api()
    win = webview.create_window("みんレポ 出玉マップ", resource_path("webui", "index.html"), js_api=api,
                                width=1480, height=940, min_size=(1000, 680), background_color="#EEF1F5")
    api._win = win
    webview.start(debug=bool(os.environ.get("WEBUI_DEBUG")))


if __name__ == "__main__":
    main()
