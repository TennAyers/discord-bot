/**
 * みんレポのデータを集めて、ボットのデータベース（Render の PostgreSQL）に保存する。
 *
 * みんレポは Render のサーバーには空のページしか返さないため、取得はみんレポが読める場所
 * （Oracle Cloud 東京の無料サーバー）でこのスクリプトを毎時動かして行う。Render のボットは保存された分を読むだけ。
 *
 * 1 回の実行でやること
 *   1. 登録された全ホールの「前日」の分を先に全部（まだ掲載されていなければ次の実行で）
 *   2. 新しく登録されたホールの「過去 1 年分」を少しずつ（1 回あたり MINREPO_BACKFILL_CHUNK 日分）
 *      → みんレポに一度に負担をかけないよう、毎時の実行で分けて取る（15 日 × 24 回 ≒ 1 日で 1 年分）
 *      取り終えたホールは記録しておき、以後は前日分だけになる
 *
 *   node scripts/collect.js                  いつもの実行（cron から）
 *   node scripts/collect.js --no-backfill    前日分だけ
 *   node scripts/collect.js --chunk 5        今回の過去分の上限日数を変える
 *   node scripts/collect.js --new-only       まだ一度も取っていないホールだけ（登録直後に check-new-hall.sh から）
 *
 * 順番待ち（scripts/runQueue.js）: 起動した順に並び、上限（本数・空きメモリ）以内なら同時にも動く。1 回は最大 50 分で打ち切る
 *
 * 終了コード: 0 正常 / 1 データベースに接続できない / 2 一部失敗 / 3 同じ取得が並んでいた・順番が来なかったので何もしていない / 4 時間切れで打ち切り
 *
 * 必要な環境変数（.env）: DATABASE_URL（Render の PostgreSQL の External Database URL）
 * 任意: MINREPO_BACKFILL_DAYS（過去何日分か、既定 365）/ MINREPO_BACKFILL_CHUNK（1 回の上限、既定 15）
 */
require('dotenv').config();
process.env.MINREPO_FETCH_MODE = 'live';   // このスクリプトは必ずみんレポへ取りに行く
process.env.PG_CONNECT_TIMEOUT_MS = process.env.PG_CONNECT_TIMEOUT_MS || '30000';

const db = require('../db');
const { fetchHallArticleList, getHallUnitsForDate, isFreshCache } = require('../services/minrepoScraper');
const { closeBrowser } = require('../services/browserFetcher');
const { normalizeMinrepoUrl } = require('../utils/urlValidator');
const { waitForTurn } = require('./runQueue');

const STATE_KEY = 'minrepo_backfill';       // ホールごとの過去分の進み具合（system_state テーブル）
const MAX_FAILS_PER_DATE = 3;               // 何度やっても読めない日はあきらめる

const BACKFILL_DAYS = Number(process.env.MINREPO_BACKFILL_DAYS || 365);
const argNum = (name, def) => {
    const i = process.argv.indexOf(name);
    const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
    return Number.isFinite(v) ? v : def;
};
const CHUNK = Math.max(0, argNum('--chunk', Number(process.env.MINREPO_BACKFILL_CHUNK || 15)));
const NO_BACKFILL = process.argv.includes('--no-backfill');
const NEW_ONLY = process.argv.includes('--new-only');

const stamp = () => new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });

/** 日本時間で今日から n 日前の YYYY-MM-DD */
function jstDate(daysAgo = 0) {
    return new Date(Date.now() + 9 * 3600_000 - daysAgo * 86400_000).toISOString().slice(0, 10);
}

/** 前日分。うまくいったら true */
async function collectYesterday(hall, articles) {
    const yesterday = jstDate(1);
    const art = articles.find(a => a.date === yesterday);
    if (!art) {
        console.log(`[collect] ${hall.hall_name}: ${yesterday} はまだ掲載されていません（最新 ${articles[0]?.date || 'なし'}）`);
        return true;
    }
    const d = await getHallUnitsForDate(hall.minrepo_url, art.date, art.url);
    if (d.fromCache) return true;
    console.log(`[collect] ${hall.hall_name}: 前日 ${d.date} ${d.units.length}台`);
    return d.units.length > 0;
}

/** 過去 1 年分を、budget 日分まで取る。使った日数を返す */
async function backfill(hall, articles, st, budget) {
    const since = jstDate(BACKFILL_DAYS);
    const yesterday = jstDate(1);
    const targets = articles.filter(a => a.date >= since && a.date !== yesterday);
    let used = 0;
    let fetched = 0;
    let remaining = 0;
    for (const a of targets) {                       // 新しい日から順に
        if ((st.failed[a.date] || 0) >= MAX_FAILS_PER_DATE) continue;
        if (isFreshCache(await db.getDailyCache(hall.minrepo_url, a.date))) continue;
        if (used >= budget) { remaining++; continue; }
        used++;
        try {
            const d = await getHallUnitsForDate(hall.minrepo_url, a.date, a.url);
            if (d.units.length > 0) {
                fetched++;
                delete st.failed[a.date];
            } else {
                st.failed[a.date] = (st.failed[a.date] || 0) + 1;
                remaining++;
            }
        } catch (err) {
            st.failed[a.date] = (st.failed[a.date] || 0) + 1;
            remaining++;
            console.warn(`[collect] ${hall.hall_name}: ${a.date} 失敗 ${err.message}`);
        }
    }
    if (remaining === 0) {
        st.complete = true;
        st.completedAt = new Date().toISOString();
        console.log(`[collect] ${hall.hall_name}: 過去${BACKFILL_DAYS}日分を取り終えました（今回 ${fetched}日）`);
    } else {
        console.log(`[collect] ${hall.hall_name}: 過去分 今回 ${fetched}日 / 残り ${remaining}日`);
    }
    return used;
}

async function main() {
    const turn = await waitForTurn(process.argv.slice(2), msg => console.log(`[collect ${stamp()}] ${msg}`));
    if (turn.skip) {
        console.log(`[collect ${stamp()}] ${turn.skip}ので終わります`);
        return 3;
    }
    // 固まったまま残らないよう、上限の時間で打ち切る
    const watchdog = setTimeout(async () => {
        console.error(`[collect ${stamp()}] ${Math.round(turn.maxRunMs / 60000)} 分たったので打ち切ります（続きは次の実行で）`);
        await closeBrowser().catch(() => {});
        turn.release();
        process.exit(4);
    }, turn.maxRunMs);
    const started = Date.now();
    try {
        await db.initDb();
        if (!db.isPostgresEnabled() && !process.argv.includes('--local')) {
            console.error('[collect] DATABASE_URL に接続できませんでした。.env の DATABASE_URL（Render の External Database URL）を確認してください。');
            return 1;
        }
        const halls = await db.getAllDistinctHallUrls();
        const state = (await db.getSystemState(STATE_KEY)) || {};
        let budget = NO_BACKFILL ? 0 : CHUNK;
        let failed = 0;
        const targets = NEW_ONLY
            ? halls.filter(h => !state[normalizeMinrepoUrl(h.minrepo_url)])
            : halls;
        if (NEW_ONLY && targets.length === 0) {
            console.log(`[collect ${stamp()}] 新しいホールはありません`);
            return 0;
        }
        console.log(`[collect ${stamp()}] ${NEW_ONLY ? '新しいホール ' : ''}${targets.length}ホール（前日分${budget ? ` ＋ 過去分 最大${budget}日` : ''}）`);

        // 1 周目: 全ホールの前日分（過去分に時間を取られて他のホールの前日分が遅れないよう、先に全部）
        const work = [];
        for (const hall of targets) {
            const key = normalizeMinrepoUrl(hall.minrepo_url);
            const st = state[key] || (state[key] = { complete: false, failed: {}, firstSeenAt: new Date().toISOString() });
            st.failed = st.failed || {};
            for (let attempt = 1; ; attempt++) {
                try {
                    // 過去分を取り終えていなければ 1 年前までの一覧（1 ページ目で約 400 日分）、取り終えていれば直近だけ
                    const articles = await fetchHallArticleList(hall.minrepo_url, st.complete ? 7 : BACKFILL_DAYS + 30);
                    if (!(await collectYesterday(hall, articles))) failed++;
                    work.push({ hall, st, articles });
                    break;
                } catch (err) {
                    // データベースへの接続が一時的に切れただけなら、少し待ってもう 1 回
                    if (attempt < 2 && /Connection terminated|timeout|ECONNRESET|ETIMEDOUT/i.test(err.message)) {
                        console.warn(`[collect] ${hall.hall_name}: ${err.message} → 20 秒後にやり直します`);
                        await new Promise(r => setTimeout(r, 20_000));
                        continue;
                    }
                    failed++;
                    console.error(`[collect] ${hall.hall_name}: 失敗 ${err.message}`);
                    break;
                }
            }
        }
        await db.setSystemState(STATE_KEY, state).catch(err => console.warn('[collect] 進み具合を保存できませんでした:', err.message));

        // 2 周目: 過去分（取り終えていないホールだけ、残りの日数の範囲で）
        for (const { hall, st, articles } of work) {
            if (st.complete) continue;
            if (budget <= 0) {
                console.log(`[collect] ${hall.hall_name}: 過去分は次の実行で取ります`);
                continue;
            }
            try {
                budget -= await backfill(hall, articles, st, budget);
            } catch (err) {
                console.error(`[collect] ${hall.hall_name}: 過去分 失敗 ${err.message}`);
            }
            await db.setSystemState(STATE_KEY, state).catch(err => console.warn('[collect] 進み具合を保存できませんでした:', err.message));
        }
        console.log(`[collect ${stamp()}] 終了（${Math.round((Date.now() - started) / 1000)}秒${failed ? ` / うまくいかなかったホール ${failed}` : ''}）`);
        return failed ? 2 : 0;
    } finally {
        clearTimeout(watchdog);
        await closeBrowser().catch(() => {});
        turn.release();
    }
}

main()
    .then(code => process.exit(code))
    .catch(err => {
        console.error('[collect] 予期しないエラー:', err);
        process.exit(1);
    });
