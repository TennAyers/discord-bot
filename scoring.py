"""設定推測のスコアリング。

確率分母の「近さ」だけで設定を決めると、回転数が少ない台（1000G で 1/120 など）と
回転数が多い台（8000G で 1/120）が同じ評価になってしまう。
ここでは回転数と BB/RB 回数から各設定の尤度（二項分布）を計算し、ベイズ推定で
「その台が各設定である確率」を求める。回転数が少ないほど結果は事前分布（=どの設定も同程度）に
寄り、回転数が多いほど実際の確率に強く引っ張られるため、回転数による信頼度の差が自然に反映される。
"""
import math

# 各機種の設定別スペック（BB確率分母, RB確率分母, 合算確率分母）
SETTINGS_SPECS = {
    "キングハナハナ-30": {
        1: {"bb": 292, "rb": 489, "total": 183},
        2: {"bb": 280, "rb": 452, "total": 175},
        3: {"bb": 268, "rb": 420, "total": 164},
        4: {"bb": 257, "rb": 390, "total": 155},
        5: {"bb": 244, "rb": 360, "total": 145},
        6: {"bb": 232, "rb": 332, "total": 136},
    },
    "ドラゴンハナハナ～閃光～‐30": {
        1: {"bb": 256, "rb": 642, "total": 183},
        2: {"bb": 246, "rb": 585, "total": 173},
        3: {"bb": 235, "rb": 537, "total": 163},
        4: {"bb": 224, "rb": 489, "total": 153},
        5: {"bb": 212, "rb": 442, "total": 143},
        6: {"bb": 199, "rb": 399, "total": 133},
    },
    "ニューキングハナハナV‐30": {
        1: {"bb": 299, "rb": 496, "total": 187},
        2: {"bb": 291, "rb": 471, "total": 180},
        3: {"bb": 281, "rb": 443, "total": 172},
        4: {"bb": 269, "rb": 410, "total": 162},
        5: {"bb": 253, "rb": 372, "total": 151},
    },
}

# ジャグラーシリーズ: 設定1〜6の BB / RB / ぶどう 確率分母
# 出典: 1geki.jp・nana-press.com の解析ページ（BB/RBは各サイトで一致）。
# ぶどうは実機シミュレーションアプリ等の実戦値。設定別の値が無い機種は None（ぶどうはスコアに使わない）。
#   マイジャグラーVI   … VのBB/RBと同値と公表。ぶどうはVの値を流用
#   ネオアイムEX      … ぶどうは前作 SアイムジャグラーEX(6号機) の値
#   ジャグラーガールズSS … ぶどうは p-town(ガリぞう) の独自調査値
# 機種名はコード上の基準名。店舗ごとの表記違いはアプリの「機種名の設定」で別名を登録する。
JUGGLER_SPECS = {
    "ネオアイムジャグラーEX": {
        "bb": [273.1, 269.7, 269.7, 259.0, 259.0, 255.0],
        "rb": [439.8, 399.6, 331.0, 315.1, 255.0, 255.0],
        "grape": [6.06, 6.04, 6.04, 6.04, 6.02, 5.80],
        "bb_pay": 252, "rb_pay": 96, "cherry": 36.0,
    },
    "マイジャグラーV": {
        "bb": [273.1, 270.8, 266.4, 254.0, 240.1, 229.1],
        "rb": [409.6, 385.5, 336.1, 290.0, 268.6, 229.1],
        "grape": [5.89, 5.85, 5.81, 5.77, 5.76, 5.66],
        "bb_pay": 240, "rb_pay": 96, "cherry": 36.9,
    },
    "マイジャグラーVI": {
        "bb": [273.1, 270.8, 266.4, 254.0, 240.1, 229.1],
        "rb": [409.6, 385.5, 336.1, 290.0, 268.6, 229.1],
        "grape": [5.89, 5.85, 5.81, 5.77, 5.76, 5.66],
        "bb_pay": 240, "rb_pay": 96, "cherry": 36.0,
    },
    "ファンキージャグラー２ＫＴ": {
        "bb": [266.4, 259.0, 256.0, 249.2, 240.1, 219.9],
        "rb": [439.8, 407.1, 366.1, 322.8, 299.3, 262.1],
        "grape": [5.96, 5.92, 5.88, 5.87, 5.79, 5.72],
        "bb_pay": 240, "rb_pay": 96, "cherry": 35.8,
    },
    "ゴーゴージャグラー３": {
        "bb": [259.0, 258.0, 257.0, 254.0, 247.3, 234.9],
        "rb": [354.2, 332.7, 306.2, 268.6, 247.3, 234.9],
        "grape": None,
        "bb_pay": 240, "rb_pay": 96, "cherry": 34.9,
    },
    "ハッピージャグラーＶＩＩＩ": {
        "bb": [273.1, 270.8, 263.2, 254.0, 239.2, 226.0],
        "rb": [397.2, 362.1, 332.7, 300.6, 273.1, 256.0],
        "grape": [6.07, 6.03, 6.00, 5.86, 5.84, 5.80],
        "bb_pay": 240, "rb_pay": 96, "cherry": 64.0,
    },
    "ジャグラーガールズSS": {
        "bb": [273.1, 270.8, 260.1, 250.1, 243.6, 226.0],
        "rb": [381.0, 350.5, 316.6, 281.3, 270.8, 252.1],
        "grape": [5.98, 5.98, 5.98, 5.98, 5.88, 5.83],
        "bb_pay": 240, "rb_pay": 96, "cherry": 34.0,
    },
    "ミスタージャグラー": {
        "bb": [268.6, 267.5, 260.1, 249.2, 240.9, 237.4],
        "rb": [374.5, 354.2, 331.0, 291.3, 257.0, 237.4],
        "grape": None,
        "bb_pay": 240, "rb_pay": 96, "cherry": 38.8,
    },
    "ウルトラミラクルジャグラー": {
        "bb": [267.5, 261.1, 256.0, 242.7, 233.2, 216.3],
        "rb": [425.6, 402.1, 350.5, 322.8, 297.9, 277.7],
        "grape": None,
        "bb_pay": 240, "rb_pay": 96, "cherry": 36.6,
    },
}
for _name, _j in JUGGLER_SPECS.items():
    SETTINGS_SPECS[_name] = {
        s: {"bb": bb, "rb": rb, "total": round(1 / (1 / bb + 1 / rb), 1),
            **({"grape": _j["grape"][s - 1]} if _j["grape"] else {})}
        for s, (bb, rb) in enumerate(zip(_j["bb"], _j["rb"]), 1)
    }

# ぶどう逆算用（ジャグラー共通の小役）
GRAPE_PAY = 8         # ぶどう払い出し
CHERRY_PAY = 2        # チェリー払い出し
REPLAY_DENOM = 7.3    # リプレイ確率（全設定共通）
# 逆算したぶどう回数の信頼度。差枚の誤差・チェリー/リプレイの揺れ・ボーナス獲得枚数のブレがあるため、
# 実際に数えたぶどうより弱く効かせる（1.0 = 実測と同じ重み）
GRAPE_WEIGHT = 0.5
# 逆算結果がこの範囲外なら、データの不整合とみなしてスコアに使わない
GRAPE_VALID_RANGE = (4.8, 7.5)

HANAHANA_MODELS = ["キングハナハナ-30", "ドラゴンハナハナ～閃光～‐30", "ニューキングハナハナV‐30"]
JUGGLER_MODELS = list(JUGGLER_SPECS)

# この設定以上を「高設定」とみなす
HIGH_SETTING_MIN = 4

# スコア(0-100)の色分け閾値。データなしの台はスコア50（中立）になる
# 目安（キングハナハナ, 設定6のスペック通りに当たった場合）: 3000G≒60, 5000G≒66, 8000G≒70
SCORE_HIGH = 70   # 高設定濃厚
SCORE_MID = 60    # 高設定期待
SCORE_LOW = 55    # 中間設定以上の可能性

# 傾向分析で「高設定判定」とする高設定期待度(%)
HIGH_PROB_THRESHOLD = 70


def parse_prob(prob_str):
    if not prob_str or "1/" not in str(prob_str):
        return None
    try:
        return float(str(prob_str).split("1/")[1].replace(",", ""))
    except (ValueError, IndexError):
        return None


def estimate_count(rotations, denom):
    """回転数と確率分母からボーナス回数を逆算する。"""
    if not rotations or not denom or denom <= 0:
        return None
    return int(round(rotations / denom))


def _binom_loglik(k, n, denom):
    p = 1.0 / denom
    return k * math.log(p) + (n - k) * math.log(1.0 - p)


def estimate_grapes(model, rotations, diff, bb_count, rb_count):
    """差枚・ボーナス回数・回転数からぶどう回数を逆算する（ジャグラーのみ）。

    差枚 = BB×BB獲得 + RB×RB獲得 + ぶどう×8 + チェリー×2 − (回転数 − リプレイ)×3
    → ぶどう = (差枚 − ボーナス獲得 + 3×(回転数 − リプレイ) − チェリー×2) / 8
    チェリー・リプレイ回数は確率から期待値で置く。逆算できない/不自然な値は None。
    """
    j = JUGGLER_SPECS.get(model)
    if not j or not rotations or diff is None or bb_count is None or rb_count is None:
        return None
    n = rotations
    bonus_pay = bb_count * j["bb_pay"] + rb_count * j["rb_pay"]
    replay_cnt = n / REPLAY_DENOM
    cherry_cnt = n / j["cherry"]
    grapes = (diff - bonus_pay + 3 * (n - replay_cnt) - CHERRY_PAY * cherry_cnt) / GRAPE_PAY
    if grapes <= 0:
        return None
    lo, hi = GRAPE_VALID_RANGE
    if not (lo <= n / grapes <= hi):
        return None
    return int(round(grapes))


def setting_posterior(model, rotations, bb_count=None, rb_count=None, total_count=None, prior=None,
                      grape_count=None):
    """各設定である確率 {設定: 確率} を返す。データ不足なら事前分布をそのまま返す。"""
    specs = SETTINGS_SPECS.get(model)
    if not specs:
        return {}
    settings = sorted(specs)
    if prior is None:
        prior = {s: 1.0 / len(settings) for s in settings}

    log_post = {s: math.log(prior[s]) for s in settings}
    n = rotations or 0
    has_bbrb = all(specs[s].get("bb") and specs[s].get("rb") for s in settings)
    has_total = all(specs[s].get("total") for s in settings)
    if n > 0:
        if has_bbrb and bb_count is not None and rb_count is not None:
            for s in settings:
                log_post[s] += _binom_loglik(min(bb_count, n), n, specs[s]["bb"])
                log_post[s] += _binom_loglik(min(rb_count, n), n, specs[s]["rb"])
        elif has_total and total_count is not None:
            for s in settings:
                log_post[s] += _binom_loglik(min(total_count, n), n, specs[s]["total"])
        if grape_count is not None and all(specs[s].get("grape") for s in settings):
            for s in settings:
                log_post[s] += GRAPE_WEIGHT * _binom_loglik(min(grape_count, n), n, specs[s]["grape"])

    m = max(log_post.values())
    weights = {s: math.exp(v - m) for s, v in log_post.items()}
    z = sum(weights.values())
    return {s: w / z for s, w in weights.items()}


def score_machine(model, rotations, bb_denom=None, rb_denom=None, total_denom=None, diff=None):
    """1台1日分のデータをスコア化する。

    BB と RB は別々に尤度を取るので、BB:RB の比率（RB偏り＝高設定寄り など）も自然に反映される。
    ジャグラーは差枚からぶどう回数を逆算し、設定別ぶどう確率がある機種はそれもスコアに加える。

    戻り値:
        期待設定      : 事後分布での設定の期待値
        予想設定      : 期待設定を四捨五入したもの
        高設定期待度  : 設定4以上である確率(%)
        スコア        : 期待設定を 0-100 に正規化（最低設定=0, 最高設定=100, データなし=50）
        BB回数/RB回数 : 回転数と確率から逆算した回数
        ぶどう回数/ぶどう確率 : 差枚から逆算した値（ジャグラーのみ。逆算不可なら None）
    """
    specs = SETTINGS_SPECS.get(model)
    bb_count = estimate_count(rotations, bb_denom)
    rb_count = estimate_count(rotations, rb_denom)
    total_count = estimate_count(rotations, total_denom)
    try:
        diff = None if diff is None or (isinstance(diff, float) and math.isnan(diff)) else float(diff)
    except (TypeError, ValueError):
        diff = None
    grape_count = estimate_grapes(model, rotations, diff, bb_count, rb_count)
    grape_info = {
        "ぶどう回数": grape_count,
        "ぶどう確率": f"1/{rotations / grape_count:.2f}" if grape_count else None,
    }
    if not specs:
        return {"期待設定": None, "予想設定": 0, "高設定期待度": None, "スコア": None,
                "BB回数": bb_count, "RB回数": rb_count, **grape_info}

    post = setting_posterior(model, rotations, bb_count, rb_count, total_count, grape_count=grape_count)
    settings = sorted(post)
    lo, hi = settings[0], settings[-1]
    expected = sum(s * p for s, p in post.items())
    high_prob = sum(p for s, p in post.items() if s >= HIGH_SETTING_MIN)

    return {
        "期待設定": round(expected, 2),
        "予想設定": int(round(expected)),
        "高設定期待度": round(high_prob * 100, 1),
        "スコア": round((expected - lo) / (hi - lo) * 100, 1),
        "BB回数": bb_count,
        "RB回数": rb_count,
        **grape_info,
    }


def score_tier(score):
    """スコアから色分け段階を返す（high / mid / low / None）。"""
    if score is None:
        return None
    try:
        score = float(score)
    except (TypeError, ValueError):
        return None
    if math.isnan(score):
        return None
    if score >= SCORE_HIGH:
        return "high"
    if score >= SCORE_MID:
        return "mid"
    if score >= SCORE_LOW:
        return "low"
    return None


WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"]


def add_scores(df):
    """機種名・回転数・確率文字列からスコア列を付け直した DataFrame を返す。
    古い CSV（スコア列なし）でも同じ基準で再計算できるよう、常に元データから計算する。
    """
    df = df.copy()
    results = [
        score_machine(
            row["機種名"], row["回転数"],
            parse_prob(row.get("BB確率")), parse_prob(row.get("RB確率")), parse_prob(row.get("合成確率")),
            diff=row.get("差枚数"),
        )
        for _, row in df.iterrows()
    ]
    for col in ("スコア", "高設定期待度", "期待設定", "予想設定", "BB回数", "RB回数", "ぶどう回数", "ぶどう確率"):
        df[col] = [r[col] for r in results]
    return df


def _summary(grouped):
    out = grouped.agg(
        件数=("スコア", "count"),
        平均スコア=("スコア", "mean"),
        高設定判定=("高設定期待度", lambda s: int((s >= HIGH_PROB_THRESHOLD).sum())),
        平均差枚=("差枚数", "mean"),
    )
    out["高設定率(%)"] = (out["高設定判定"] / out["件数"] * 100).round(1)
    out["平均スコア"] = out["平均スコア"].round(1)
    out["平均差枚"] = out["平均差枚"].round(0)
    return out.reset_index()


def build_trend_tables(df, parse_date):
    """蓄積データ全体から傾向分析用の表を作る。parse_date は '9/10' → date の変換関数。"""
    df = add_scores(df)
    df = df[df["スコア"].notna()].copy()
    if df.empty:
        return {}
    df["_date"] = df["日付"].astype(str).map(parse_date)
    df["末尾"] = df["台番号"].astype(int) % 10
    df["日末尾"] = df["_date"].map(lambda d: d.day % 10)
    df["曜日"] = df["_date"].map(lambda d: WEEKDAYS[d.weekday()])

    # 日別・機種別の平均スコア（店全体の強い日を見る）
    daily = df.pivot_table(index="日付", columns="機種名", values="スコア", aggfunc="mean")
    daily["店全体"] = df.groupby("日付")["スコア"].mean()
    order = sorted(daily.index, key=lambda d: parse_date(str(d)))
    daily = daily.loc[order].round(1).reset_index()

    # 台番号別（どの台に高設定が入りやすいか）
    df = df.sort_values("_date")
    machines = _summary(df.groupby(["機種名", "台番号"]))
    latest = df.groupby(["機種名", "台番号"]).tail(1).set_index(["機種名", "台番号"])
    machines["直近日付"] = [latest.loc[(m, n), "日付"] for m, n in zip(machines["機種名"], machines["台番号"])]
    machines["直近スコア"] = [latest.loc[(m, n), "スコア"] for m, n in zip(machines["機種名"], machines["台番号"])]
    machines = machines.sort_values(["平均スコア", "高設定判定"], ascending=False)

    weekday = _summary(df.groupby("曜日"))
    weekday["_o"] = weekday["曜日"].map(WEEKDAYS.index)
    weekday = weekday.sort_values("_o").drop(columns="_o")

    return {
        "daily": daily,
        "machines": machines,
        "tail": _summary(df.groupby("末尾")),
        "day_tail": _summary(df.groupby("日末尾")),
        "weekday": weekday,
    }
