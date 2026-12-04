"""設定推測・連日の流れ・お店の傾向・翌日の傾向予測。

使うデータ（csv_data/ にあるもの）:
  <店舗>_all_machines.csv : 全台の差枚・G数（フロアマップ用に取得）
  <店舗>_all_data.csv     : ハナハナ・ジャグラーの詳細（BB・RB確率など。エクセルと同じもの）
  <店舗>_detail_data.csv  : その他の機種の詳細（取得すると選んだ機種だけ入る）

「好調台」の決め方:
  ハナハナ・ジャグラー … 設定推測で「設定4以上の確率」が70%以上（2500G以上回っている台）
  それ以外の機種       … 3000G以上回って、出率105%以上
"""
import os
import math
import datetime

import pandas as pd

import floormap as fm
from scoring import score_machine, parse_prob, SETTINGS_SPECS, HIGH_PROB_THRESHOLD, JUGGLER_MODELS

DETAIL_SUFFIX = "_detail_data.csv"
WEEKDAYS = "月火水木金土日"
HOT_PAYOUT = 1.05
HOT_MIN_G = 3000
HOT_MIN_G_AT = 2500      # ハナハナ・ジャグラー
SMOOTH = 15              # 件数が少ない傾向を割り引く強さ
MIN_TRAIN_DAYS = 5


# ================================================================ 取得（その他の機種の詳細）

def parse_detail_rows(soup, model, date_label):
    """機種別ページの表（台番, 差枚, G数, 出率, BB, RB, 合成, BB率, RB率）を読む。"""
    rows = []
    for table in soup.select(".table_wrap table"):
        for tr in table.find_all("tr"):
            tds = tr.find_all("td")
            if len(tds) < 9:
                continue
            num = fm.to_int(tds[0].text)
            if num is None:
                continue
            rows.append({
                "日付": date_label, "台番号": num, "機種名": model,
                "差枚数": fm.to_int(tds[1].text), "G数": fm.to_int(tds[2].text), "出率": tds[3].text.strip(),
                "BB回数": fm.to_int(tds[4].text), "RB回数": fm.to_int(tds[5].text),
                "合成確率": tds[6].text.strip(), "BB確率": tds[7].text.strip(), "RB確率": tds[8].text.strip(),
            })
    return rows


def detail_csv_path(store):
    return os.path.join(os.getcwd(), fm.CSV_DIR, fm.safe_name(store) + DETAIL_SUFFIX)


def save_detail_data(store, date_label, rows, models):
    """その日・その機種の分を入れ替えて保存する。"""
    os.makedirs(os.path.join(os.getcwd(), fm.CSV_DIR), exist_ok=True)
    path = detail_csv_path(store)
    df = pd.DataFrame(rows)
    if os.path.exists(path):
        try:
            old = pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
            old = old[~((old["日付"] == date_label) & (old["機種名"].isin(models)))]
            df = pd.concat([old, df], ignore_index=True)
        except Exception as e:
            print("詳細データの読み込みに失敗したため上書きします:", e)
    df.to_csv(path, index=False, encoding="utf-8-sig")


def store_models(store):
    """全台データにある機種と台数（最新日）。"""
    path = fm.all_machines_csv_path(store)
    if not os.path.exists(path):
        return []
    df = pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
    if df.empty:
        return []
    last = max(df["日付"].dropna().unique(), key=fm.date_sort_key)
    c = df[df["日付"] == last]["機種名"].value_counts()
    return [[m, int(n)] for m, n in c.items()]


# ================================================================ データの読み込み

def _num(v):
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _read(path):
    if not os.path.exists(path):
        return None
    try:
        return pd.read_csv(path, encoding="utf-8-sig", dtype={"日付": str})
    except Exception:
        return None


def load_rows(store):
    """台ごと・日ごとの行（dict）のリストにまとめる。"""
    allm = _read(fm.all_machines_csv_path(store))
    hj = _read(os.path.join(os.getcwd(), fm.CSV_DIR, fm.safe_name(store) + "_all_data.csv"))
    det = _read(detail_csv_path(store))
    rows = {}
    if allm is not None:
        for r in allm.to_dict("records"):
            n = _num(r.get("台番号"))
            if n is None:
                continue
            rows[(r["日付"], n)] = {"date": r["日付"], "num": n, "model": r.get("機種名"),
                                   "diff": _num(r.get("差枚数")), "g": _num(r.get("G数")), "rate": r.get("出率")}
    for src, gcol in ((hj, "回転数"), (det, "G数")):
        if src is None:
            continue
        for r in src.to_dict("records"):
            n = _num(r.get("台番号"))
            if n is None:
                continue
            key = (r["日付"], n)
            row = rows.setdefault(key, {"date": r["日付"], "num": n, "model": r.get("機種名"),
                                        "diff": _num(r.get("差枚数")), "g": _num(r.get(gcol))})
            if row.get("diff") is None:
                row["diff"] = _num(r.get("差枚数"))
            if row.get("g") is None:
                row["g"] = _num(r.get(gcol))
            if src is hj:
                row["model"] = r.get("機種名") or row.get("model")   # エクセル側の基準名
            for k in ("合成確率", "BB確率", "RB確率"):
                if isinstance(r.get(k), str) and r.get(k).strip():
                    row[k] = r[k].strip()
            for k in ("BB回数", "RB回数"):
                if _num(r.get(k)) is not None:
                    row[k] = _num(r.get(k))
    out = list(rows.values())
    for row in out:
        _judge(row)
    return out


def _judge(row):
    """好調台かどうか（hot）と、ハナハナ・ジャグラーの設定推測。"""
    g, diff, model = row.get("g"), row.get("diff"), row.get("model")
    row["payout"] = (3 * g + diff) / (3 * g) if g and diff is not None and g > 0 else None
    row["hot"] = None
    if model in SETTINGS_SPECS and g and row.get("BB確率"):
        res = score_machine(model, g, parse_prob(row.get("BB確率")), parse_prob(row.get("RB確率")),
                            parse_prob(row.get("合成確率")), diff=diff)
        row["exp"] = res["期待設定"]
        row["hp"] = res["高設定期待度"]
        row["bb"] = res["BB回数"]
        row["rb"] = res["RB回数"]
        row["grape"] = res.get("ぶどう確率")
        if row["hp"] is not None:
            row["hot"] = bool(row["hp"] >= HIGH_PROB_THRESHOLD and g >= HOT_MIN_G_AT)
            return
    if g is not None and row["payout"] is not None:
        row["hot"] = bool(g >= HOT_MIN_G and row["payout"] >= HOT_PAYOUT)


# ================================================================ 台の位置（角台など）

def positions(store):
    """フロアマップの配置から、台番号 → 角 / 角2 / 中 / その他。"""
    doc, _ = fm.load_doc(store)
    pos = {}
    for fl in doc["floors"]:
        pos.update(_floor_positions(fl.get("cells", [])))
    return pos


def _floor_positions(cells):
    cells = [c for c in cells if not c.get("blank") and c.get("num") is not None]
    pos = {}

    def neighbor(c, dx, dy):
        for d in cells:
            if d is c:
                continue
            if dx and abs(d["y"] - c["y"]) < 0.3 and 0.7 < (d["x"] - c["x"]) * dx < 1.3:
                return d
            if dy and abs(d["x"] - c["x"]) < 0.3 and 0.7 < (d["y"] - c["y"]) * dy < 1.3:
                return d
        return None

    for c in cells:
        horiz = neighbor(c, -1, 0) or neighbor(c, 1, 0)
        vert = neighbor(c, 0, -1) or neighbor(c, 0, 1)
        if not horiz and not vert:
            pos[c["num"]] = "円卓など"
            continue
        a, b = ((-1, 0), (1, 0)) if horiz else ((0, -1), (0, 1))
        ends = []
        for step in (a, b):
            k, cur = 0, c
            while True:
                nxt = neighbor(cur, *step)
                if not nxt or k > 60:
                    break
                cur, k = nxt, k + 1
            ends.append(k)
        e = min(ends)
        pos[c["num"]] = "角" if e == 0 else ("角2" if e == 1 else "中")
    return pos


# ================================================================ 特徴量

def _bucket(n, top=3):
    return str(n) if n < top else f"{top}+"


def build_history(rows):
    """台ごとに日付順に並べ、前日までの流れ（連続凹み・好調なし日数・入替）を付ける。"""
    dates = sorted({r["date"] for r in rows}, key=fm.date_sort_key)
    idx = {d: i for i, d in enumerate(dates)}
    by_num = {}
    for r in rows:
        by_num.setdefault(r["num"], []).append(r)
    for seq in by_num.values():
        seq.sort(key=lambda r: idx[r["date"]])
        lose = nohot = 0
        prev = None
        for r in seq:
            r["prev_hot"] = prev["hot"] if prev is not None and idx[prev["date"]] == idx[r["date"]] - 1 else None
            r["lose_streak"] = lose
            r["nohot_streak"] = nohot
            r["changed"] = bool(prev is not None and prev.get("model") != r.get("model"))
            r["prev_diff"] = prev.get("diff") if prev is not None else None
            # 次の日のために更新（データがない日は流れを途切れさせる）
            lose = lose + 1 if (r.get("diff") is not None and r["diff"] < 0) else 0
            nohot = nohot + 1 if r.get("hot") is False else (0 if r.get("hot") else nohot)
            prev = r
        # 最新日の翌日用の状態
    return dates, by_num


def features(r, date_obj, pos):
    """ある台のある日について、傾向の判定に使う項目。"""
    num = r["num"]
    f = {
        "曜日": WEEKDAYS[date_obj.weekday()],
        "日付の末尾": str(date_obj.day % 10),
        "台番の末尾": str(num % 10),
        "末尾一致": "日付と台番の末尾が同じ" if date_obj.day % 10 == num % 10 else "違う",
        "位置": pos.get(num, "不明"),
        "機種": r.get("model") or "不明",
        "好調なし": _bucket(r.get("nohot_streak", 0)),
        "連続凹み": _bucket(r.get("lose_streak", 0)),
        "入替": "入替直後" if r.get("changed") else "なし",
    }
    return f


FACTOR_ORDER = ["曜日", "日付の末尾", "台番の末尾", "末尾一致", "位置", "機種", "好調なし", "連続凹み", "入替"]
DAY_FACTORS = {"曜日", "日付の末尾"}
REASON_TEXT = {
    "好調なし": lambda v: {"0": "前日が好調", "1": "前日は不調", "2": "2日連続で好調なし", "3+": "3日以上好調なし"}[v],
    "連続凹み": lambda v: {"0": "前日はプラス", "1": "前日マイナス", "2": "2日連続マイナス", "3+": "3日以上連続マイナス"}[v],
    "位置": lambda v: {"角": "角台", "角2": "角から2台目", "中": "島の中ほど", "円卓など": "円卓・単独の台"}.get(v, v),
    "末尾一致": lambda v: v,
    "入替": lambda v: "入替直後の台" if v == "入替直後" else "入替なし",
    "台番の末尾": lambda v: f"台番末尾{v}",
    "日付の末尾": lambda v: f"{v}のつく日",
    "曜日": lambda v: f"{v}曜日",
    "機種": lambda v: v,
}


def train(samples):
    """samples: [(特徴dict, hot)] → 項目ごとの好調率。"""
    hits = sum(1 for _, h in samples if h)
    n = len(samples)
    p0 = hits / n if n else 0
    stats = {}
    for f, h in samples:
        for k, v in f.items():
            s = stats.setdefault(k, {}).setdefault(v, [0, 0])
            s[0] += 1
            s[1] += 1 if h else 0
    return p0, stats


def lift(p0, stats, k, v):
    s = stats.get(k, {}).get(v)
    if not s or p0 <= 0:
        return 1.0, 0
    n, h = s
    r = (h + SMOOTH * p0) / (n + SMOOTH)
    return r / p0, n


def predict_p(p0, stats, f, weight=0.8, skip=()):
    if p0 <= 0 or p0 >= 1:
        return p0, []
    lo = math.log(p0 / (1 - p0))
    reasons = []
    for k in FACTOR_ORDER:
        if k in skip or k not in f:
            continue
        L, n = lift(p0, stats, k, f[k])
        lo += weight * math.log(L)
        if n >= 8 and (L >= 1.2 or L <= 0.83):
            reasons.append({"k": k, "v": f[k], "text": REASON_TEXT[k](f[k]), "lift": round(L, 2), "n": n})
    p = 1 / (1 + math.exp(-lo))
    reasons.sort(key=lambda x: -abs(math.log(x["lift"])))
    return p, reasons


# ================================================================ まとめ

def analyze(store, top=40):
    rows = load_rows(store)
    if not rows:
        return {"ok": False, "reason": "nodata"}
    pos = positions(store)
    dates, by_num = build_history(rows)
    date_objs = {d: fm.date_sort_key(d) for d in dates}

    for r in rows:
        r["_f"] = features(r, date_objs[r["date"]], pos)

    def samples_for(ds):
        return [(r["_f"], r["hot"]) for r in rows if r["date"] in ds and r.get("hot") is not None]

    # ---- 過去で試す（その日より前のデータだけで学習して、その日を当てる）
    bt_days, bt_top, bt_all = 0, [], []
    for i in range(MIN_TRAIN_DAYS, len(dates)):
        d = dates[i]
        p0, st = train(samples_for(set(dates[:i])))
        cand = [r for r in rows if r["date"] == d and r.get("hot") is not None]
        if not cand or p0 <= 0:
            continue
        scored = sorted(cand, key=lambda r: -predict_p(p0, st, r["_f"], skip=DAY_FACTORS)[0])
        k = min(20, max(5, len(cand) // 15))
        bt_top += [r["hot"] for r in scored[:k]]
        bt_all += [r["hot"] for r in cand]
        bt_days += 1
    backtest = None
    if bt_days:
        backtest = {"days": bt_days, "top": round(100 * sum(bt_top) / len(bt_top), 1),
                    "base": round(100 * sum(bt_all) / len(bt_all), 1), "k": len(bt_top) // bt_days}

    # ---- 全データで学習
    samples = samples_for(set(dates))
    p0, stats = train(samples)
    last = dates[-1]
    last_obj = date_objs[last]
    target = last_obj + datetime.timedelta(days=1)

    # ---- 翌日の予測（最新日の結果から、翌日の状態を作る）
    preds = []
    for num, seq in by_num.items():
        r = seq[-1]
        if r["date"] != last:
            continue
        nxt = {
            "num": num, "model": r.get("model"),
            "nohot_streak": 0 if r.get("hot") else (r.get("nohot_streak", 0) + 1 if r.get("hot") is False else r.get("nohot_streak", 0)),
            "lose_streak": r.get("lose_streak", 0) + 1 if (r.get("diff") is not None and r["diff"] < 0) else 0,
            "changed": False,
        }
        f = features(nxt, target, pos)
        p, reasons = predict_p(p0, stats, f, skip=DAY_FACTORS)
        preds.append({"num": num, "model": r.get("model"), "p": round(p * 100, 1),
                      "last_diff": r.get("diff"), "last_hot": r.get("hot"),
                      "lose": nxt["lose_streak"], "nohot": nxt["nohot_streak"], "pos": pos.get(num, "不明"),
                      "reasons": reasons[:4]})
    preds.sort(key=lambda x: -x["p"])

    # 翌日そのもの（曜日・日付）の見通し
    day_f = {"曜日": WEEKDAYS[target.weekday()], "日付の末尾": str(target.day % 10)}
    outlook = []
    for k, v in day_f.items():
        L, n = lift(p0, stats, k, v)
        outlook.append({"k": k, "v": v, "text": REASON_TEXT[k](v), "lift": round(L, 2), "n": n})

    # ---- お店の傾向（項目ごとの好調率と平均差枚）
    diff_by = {}
    for r in rows:
        if r.get("hot") is None:
            continue
        for k, v in r["_f"].items():
            diff_by.setdefault((k, v), []).append(r.get("diff") or 0)
    trends = {}
    for k in FACTOR_ORDER:
        items = []
        for v, (n, h) in stats.get(k, {}).items():
            L, _ = lift(p0, stats, k, v)
            ds = diff_by.get((k, v), [])
            items.append({"v": v, "label": REASON_TEXT[k](v), "n": n, "rate": round(100 * h / n, 1) if n else 0,
                          "lift": round(L, 2), "avg": round(sum(ds) / len(ds)) if ds else 0})
        if k == "曜日":
            items.sort(key=lambda x: WEEKDAYS.index(x["v"]))
        elif k in ("日付の末尾", "台番の末尾"):
            items.sort(key=lambda x: int(x["v"]))
        elif k in ("好調なし", "連続凹み"):
            items.sort(key=lambda x: x["v"])
        else:
            items.sort(key=lambda x: (x["n"] < 10, -x["rate"]))
        trends[k] = items

    return {
        "ok": True,
        "dates": [dates[0], last], "days": len(dates), "machines": len(by_num),
        "target": f"{target.month}/{target.day}", "target_wd": WEEKDAYS[target.weekday()],
        "base": round(p0 * 100, 1), "samples": len(samples),
        "outlook": outlook, "backtest": backtest,
        "preds": preds[:top], "pred_all": {str(p["num"]): p["p"] for p in preds},
        "trends": trends, "has_layout": bool(pos),
        "settings": settings_table(rows, by_num),
    }


def settings_table(rows, by_num):
    """ハナハナ・ジャグラーの設定推測（そのデータの最新日）と、直近3日の合算。"""
    hj_dates = [r["date"] for r in rows if r.get("exp") is not None]
    if not hj_dates:
        return {"date": None, "rows": []}
    last = max(hj_dates, key=fm.date_sort_key)
    out = []
    for num, full in by_num.items():
        seq = [x for x in full if x.get("exp") is not None]
        if not seq or seq[-1]["date"] != last:
            continue
        r = seq[-1]
        recent = [x for x in seq[-3:] if x.get("model") == r.get("model") and x.get("g")]
        g3 = sum(x["g"] for x in recent)
        bb3 = sum(x.get("bb") or 0 for x in recent)
        rb3 = sum(x.get("rb") or 0 for x in recent)
        d3 = sum(x.get("diff") or 0 for x in recent)
        exp3 = hp3 = None
        if g3 and (bb3 or rb3):
            res = score_machine(r["model"], g3, g3 / bb3 if bb3 else None, g3 / rb3 if rb3 else None,
                                g3 / (bb3 + rb3), diff=d3 if r["model"] in JUGGLER_MODELS else None)
            exp3, hp3 = res["期待設定"], res["高設定期待度"]
        lose = 0
        for x in reversed(seq):
            if x.get("diff") is not None and x["diff"] < 0:
                lose += 1
            else:
                break
        nohigh = 0
        for x in reversed(seq):
            if x.get("hot") is False:
                nohigh += 1
            else:
                break
        tot = (r.get("bb") or 0) + (r.get("rb") or 0)
        out.append({
            "num": num, "model": r["model"], "g": r.get("g"), "diff": r.get("diff"),
            "bb": r.get("bb"), "rb": r.get("rb"),
            "gassan": f"1/{r['g'] / tot:.1f}" if tot and r.get("g") else r.get("合成確率"),
            "bbp": r.get("BB確率"), "rbp": r.get("RB確率"), "grape": r.get("grape"),
            "exp": r.get("exp"), "hp": r.get("hp"),
            "g3": g3, "gassan3": f"1/{g3 / (bb3 + rb3):.1f}" if (bb3 + rb3) else None, "exp3": exp3, "hp3": hp3,
            "lose": lose, "nohigh": nohigh,
            "hist": [{"date": x["date"], "diff": x.get("diff"), "exp": x.get("exp")} for x in seq[-7:]],
        })
    out.sort(key=lambda x: -(x["exp"] or 0))
    return {"date": last, "rows": out}
