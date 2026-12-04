#!/usr/bin/env bash
# Oracle Cloud（東京）の無料サーバー（Ubuntu）に、みんレポ取得（scripts/collect.js）を設置する。
# 何度実行しても大丈夫（2 回目以降はソースの更新と設定の確認だけ）。
#
#   curl -fsSL https://raw.githubusercontent.com/TennAyers/discord-bot/build/scripts/oracle-setup.sh | bash
#
set -euo pipefail

REPO="https://github.com/TennAyers/discord-bot.git"
BRANCH="${BRANCH:-build}"
DIR="$HOME/discord-bot"
LOG="$HOME/collect.log"

echo "== 1/7 スワップ（メモリ不足でブラウザが落ちないように 2GB）"
if ! swapon --show | grep -q '/swapfile'; then
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile >/dev/null
    sudo swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
free -m | sed -n '1,3p'

echo "== 2/7 時刻を日本時間に（cron の時刻を日本時間で書くため）"
sudo timedatectl set-timezone Asia/Tokyo

echo "== 3/7 Node.js 22 と git"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
    sudo apt-get install -y nodejs >/dev/null
fi
command -v git >/dev/null || sudo apt-get install -y git >/dev/null
echo "node $(node -v)"

echo "== 4/7 ソースを取得（$BRANCH ブランチ）"
if [ -d "$DIR/.git" ]; then
    git -C "$DIR" fetch -q origin "$BRANCH"
    git -C "$DIR" checkout -q "$BRANCH"
    git -C "$DIR" reset -q --hard "origin/$BRANCH"     # .env はそのまま残る
else
    git clone -q -b "$BRANCH" "$REPO" "$DIR"
fi
cd "$DIR"
git log --oneline -1

echo "== 5/7 npm install（取得用の Chromium もここで入ります。数分かかります）"
npm install --omit=dev --no-audit --no-fund
echo "   Chromium が使う部品（ライブラリ）を入れます"
sudo env "PATH=$PATH" PLAYWRIGHT_BROWSERS_PATH=0 npx --yes playwright install-deps chromium >/dev/null

echo "== 6/7 データベースの接続先（.env）"
if ! grep -q '^DATABASE_URL=' .env 2>/dev/null; then
    echo "Render の管理画面 → PostgreSQL → Connect → External Database URL をコピーしてください。"
    read -r -s -p "貼り付けて Enter（画面には表示されません）: " DBURL < /dev/tty
    echo
    printf 'DATABASE_URL=%s\n' "$DBURL" >> .env
fi
chmod 600 .env

echo "== 7/7 毎時の自動取得（毎時15分。前日分＋新しいホールの過去1年分を少しずつ。取得済みの日は飛ばすので軽い）"
CRON_LINE="15 * * * * cd $DIR && /usr/bin/node scripts/collect.js >> $LOG 2>&1; tail -n 5000 $LOG > $LOG.tmp && mv $LOG.tmp $LOG"
# ホールが登録されたらすぐ取り始めるための確認（毎分。Render の合図用 URL を見るだけで、データベースには触れない）
WATCH_LINE="* * * * * bash $DIR/scripts/check-new-hall.sh >> $LOG 2>&1"
( crontab -l 2>/dev/null | grep -v -e 'scripts/collect.js' -e 'check-new-hall.sh' || true; echo "$CRON_LINE"; echo "$WATCH_LINE" ) | crontab -
sudo systemctl restart cron
crontab -l | grep -e collect.js -e check-new-hall.sh

echo
echo "設置できました。まず試しに前日分だけ取得してみてください:"
echo "  cd $DIR && node scripts/collect.js --no-backfill"
echo "過去1年分は毎時少しずつ（1回15日分）取るので、新しいホールは約1日でそろいます。"
echo "ホールが登録されると、1〜2 分以内に直近 15 日分の取得が始まります。"
echo "ログ: $LOG"
