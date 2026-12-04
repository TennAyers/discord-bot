/**
 * みんレポのデータを集めて、ボットのデータベース（Render の PostgreSQL）に保存する。
 *
 * みんレポは Render のサーバーには空のページしか返さないため、取得はみんレポが読める場所
 * （Oracle Cloud 東京の無料サーバー）でこのスクリプトを定時に動かして行う。Render のボットは保存された分を読むだけ。
 *
 *   node scripts/collect.js            登録された全ホールの直近 14 日分（取得済みの日は飛ばす）
 *   node scripts/collect.js --days 3   日数を変える
 *
 * 必要な環境変数（.env に書く）
 *   DATABASE_URL  Render の PostgreSQL の「External Database URL」
 * 任意
 *   MINREPO_COLLECT_DAYS  既定の日数（既定 14）
 */
require('dotenv').config();
process.env.MINREPO_FETCH_MODE = 'live';   // このスクリプトは必ずみんレポへ取りに行く

const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const { getRecentHallData } = require('../services/minrepoScraper');
const { closeBrowser } = require('../services/browserFetcher');

const LOCK_PATH = path.join(__dirname, '..', '.collect.lock');
const LOCK_STALE_MS = 3 * 60 * 60 * 1000;   // 3 時間たったロックは前回の異常終了とみなす

function argDays() {
    const i = process.argv.indexOf('--days');
    const v = i >= 0 ? Number(process.argv[i + 1]) : Number(process.env.MINREPO_COLLECT_DAYS || 14);
    return Math.min(Math.max(Math.round(v) || 14, 1), 31);
}

function stamp() {
    return new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
}

/** 同時に 2 つ動かない（前回が長引いているときに cron が次を起動しても重ならない）ようにする */
function acquireLock() {
    try {
        const st = fs.statSync(LOCK_PATH);
        if (Date.now() - st.mtimeMs < LOCK_STALE_MS) return false;
        fs.unlinkSync(LOCK_PATH);
    } catch { /* ロックなし */ }
    try {
        fs.writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' });
        return true;
    } catch {
        return false;
    }
}

async function main() {
    if (!acquireLock()) {
        console.log(`[collect ${stamp()}] 前回の取得がまだ動いているので終わります`);
        return 0;
    }
    const started = Date.now();
    try {
        await db.initDb();
        if (!db.isPostgresEnabled() && !process.argv.includes('--local')) {
            console.error('[collect] DATABASE_URL に接続できませんでした。.env の DATABASE_URL（Render の External Database URL）を確認してください。');
            return 1;
        }
        const days = argDays();
        const halls = await db.getAllDistinctHallUrls();
        console.log(`[collect ${stamp()}] ${halls.length}ホールの直近${days}日分を取得します`);

        let failed = 0;
        for (const hall of halls) {
            try {
                const list = await getRecentHallData(hall.minrepo_url, days);
                const fresh = list.filter(d => !d.fromCache && d.units.length > 0);
                const empty = list.filter(d => !d.fromCache && d.units.length === 0);
                console.log(`[collect] ${hall.hall_name}: 新しく${fresh.length}日分` +
                    (fresh.length ? `（${fresh.map(d => `${d.date} ${d.units.length}台`).join(', ')}）` : '') +
                    ` / 取得済み${list.length - fresh.length - empty.length}日` +
                    (empty.length ? ` / 読めなかった日 ${empty.map(d => d.date).join(', ')}` : ''));
                if (list.length === 0 || empty.length > 0) failed++;
            } catch (err) {
                failed++;
                console.error(`[collect] ${hall.hall_name}: 失敗 ${err.message}`);
            }
        }
        console.log(`[collect ${stamp()}] 終了（${Math.round((Date.now() - started) / 1000)}秒${failed ? ` / うまくいかなかったホール ${failed}` : ''}）`);
        return failed ? 2 : 0;
    } finally {
        await closeBrowser().catch(() => {});
        try { fs.unlinkSync(LOCK_PATH); } catch { /* なし */ }
    }
}

main()
    .then(code => process.exit(code))
    .catch(err => {
        console.error('[collect] 予期しないエラー:', err);
        try { fs.unlinkSync(LOCK_PATH); } catch { /* なし */ }
        process.exit(1);
    });
