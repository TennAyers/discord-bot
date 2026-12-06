#!/usr/bin/env bash
# ホールが登録されたら、次の毎時を待たずにすぐ取得を始める（Oracle の cron で毎分実行）。
# 「前日データを今すぐ取得」ボタンが押されたときも、ここで前日分を取りに行く。
#
# Render のボットの /api/collector/signal（ホールが最後に登録・変更された時刻）を見て、
# 前回から変わっていれば scripts/collect.js --new-only を動かす。
# 見るのは Render の軽い URL だけで、データベース（Neon）には触れないので毎分でも無料枠を使わない。
#
# 合図の URL は .env の MINREPO_SIGNAL_URL で変えられる。
set -u
cd "$(dirname "$0")/.." || exit 1

URL=$(grep -m1 '^MINREPO_SIGNAL_URL=' .env 2>/dev/null | cut -d= -f2-)
URL=${URL:-https://discord-bot-fzv0.onrender.com/api/collector/signal}
STATE="$HOME/.minrepo-signal"

RESP=$(curl -fsS -m 20 "$URL" 2>/dev/null) || exit 0

# 「前日データを今すぐ取得」ボタンが押されていたら、前日分だけすぐ取る
REQ=$(echo "$RESP" | grep -o '"fetchRequestedAt":[0-9]*' | cut -d: -f2)
REQ_STATE="$HOME/.minrepo-fetch-request"
if [ -n "$REQ" ] && [ "$REQ" != "$(cat "$REQ_STATE" 2>/dev/null)" ]; then
    /usr/bin/node scripts/collect.js --no-backfill
    [ $? -ne 3 ] && echo "$REQ" > "$REQ_STATE"   # 3 = 別の取得が動いていた → 次の分にもう一度
fi

SIG=$(echo "$RESP" | grep -o '"lastHallAddedAt":[0-9]*' | cut -d: -f2)
[ -z "$SIG" ] && exit 0                                  # まだ登録なし・Render が応答しない
[ "$SIG" = "$(cat "$STATE" 2>/dev/null)" ] && exit 0     # 前回から変わっていない

/usr/bin/node scripts/collect.js --new-only
code=$?
[ "$code" -eq 3 ] && exit 0                              # 別の取得が動いていた → 次の分にもう一度
echo "$SIG" > "$STATE"
