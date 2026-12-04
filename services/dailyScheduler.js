const db = require('../db');
const { isValidMinrepoUrl } = require('../utils/urlValidator');
const { findMachineSpec } = require('../data/machines');
const { getHallUnitsForDate, fetchHallArticleList, isFreshCache } = require('./minrepoScraper');

const HALL_INTERVAL_MS = 1500;
const RETRY_BACKOFF_MS = 30 * 60 * 1000; // 全件失敗時は30分後に再試行
const STATE_KEY = 'daily_scheduler_state';

let timerId = null;
let isRunning = false;
let lastCompletedDateKey = null;
let lastRunSummary = null;
let nextRetryAllowedAt = 0;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getJstDateInfo() {
    const nowJstMs = Date.now() + 9 * 60 * 60 * 1000;
    const now = new Date(nowJstMs);
    const yesterday = new Date(nowJstMs - 24 * 60 * 60 * 1000);
    return {
        todayStr: now.toISOString().slice(0, 10),
        yesterdayStr: yesterday.toISOString().slice(0, 10),
        hour: now.getUTCHours(),
        minute: now.getUTCMinutes()
    };
}

/**
 * 登録済み全ホールの前日データ（ジャグラー・ハナハナ含む全台）を取得してDBキャッシュへ保存する
 */
async function runDailyFetchJob(trigger = 'schedule') {
    if (isRunning) {
        return { skipped: true, reason: 'already_running' };
    }
    isRunning = true;
    const jst = getJstDateInfo();
    const targetDate = jst.yesterdayStr;
    const summary = {
        trigger,
        runAt: new Date().toISOString(),
        targetDate,
        totalHalls: 0,
        succeeded: 0,
        failed: 0,
        details: []
    };

    try {
        const halls = await db.getAllDistinctHallUrls();
        summary.totalHalls = halls.length;
        console.log(`[DailyScheduler] 開始 (${trigger}) 対象日: ${targetDate} / 登録ホール数: ${halls.length}`);

        for (let i = 0; i < halls.length; i++) {
            const hall = halls[i];
            if (!isValidMinrepoUrl(hall.minrepo_url)) {
                summary.failed++;
                continue;
            }
            try {
                // 1. 先にDBキャッシュを確認（2重リクエスト防止）
                let data = null;
                const cached = await db.getDailyCache(hall.minrepo_url, targetDate);
                if (isFreshCache(cached)) {
                    data = {
                        date: targetDate,
                        articleUrl: cached.article_url,
                        units: cached.units_json,
                        fromCache: true
                    };
                } else {
                    // 2. 未キャッシュ時のみ記事一覧を1回取得して前日記事（なければ最新記事）を取得
                    const articles = await fetchHallArticleList(hall.minrepo_url, 5);
                    const targetArt = articles.find(a => a.date === targetDate) || articles[0];
                    if (targetArt) {
                        data = await getHallUnitsForDate(
                            hall.minrepo_url,
                            targetArt.date,
                            targetArt.url,
                            targetArt.preloadedUnits || null
                        );
                    }
                }

                if (!data || !Array.isArray(data.units) || data.units.length === 0) {
                    summary.failed++;
                    console.warn(`[DailyScheduler] 0台または記事なし (${hall.hall_name})`);
                } else {
                    let jugglerCount = 0;
                    let hanahanaCount = 0;
                    for (const u of data.units) {
                        const spec = findMachineSpec(u.machineName);
                        if (spec?.series === 'juggler') jugglerCount++;
                        else if (spec?.series === 'hanahana') hanahanaCount++;
                    }
                    summary.succeeded++;
                    summary.details.push({
                        hallName: hall.hall_name,
                        date: data.date,
                        totalUnits: data.units.length,
                        jugglerCount,
                        hanahanaCount,
                        fromCache: data.fromCache
                    });
                    console.log(
                        `[DailyScheduler] OK ${hall.hall_name} (${data.date}): 計${data.units.length}台 ` +
                        `(ジャグラー:${jugglerCount} / ハナハナ:${hanahanaCount})`
                    );
                }

                if ((!data || !data.fromCache) && i < halls.length - 1) {
                    await sleep(HALL_INTERVAL_MS);
                }
            } catch (err) {
                summary.failed++;
                console.error(`[DailyScheduler] 取得失敗 (${hall.hall_name}):`, err.message);
            }
        }

        lastRunSummary = summary;
        // 1件以上成功または登録ホール0件なら当日完了としてDBへ永続化（全件失敗時は30分後再試行）
        if (summary.totalHalls === 0 || summary.succeeded > 0) {
            lastCompletedDateKey = jst.todayStr;
            nextRetryAllowedAt = 0;
            await db.setSystemState(STATE_KEY, {
                lastCompletedDateKey,
                lastRunSummary
            }).catch(err => console.error('[DailyScheduler State Save Error]', err));
        } else {
            nextRetryAllowedAt = Date.now() + RETRY_BACKOFF_MS;
            console.warn('[DailyScheduler] 全件失敗のため30分後に再試行します。');
        }

        console.log(`[DailyScheduler] 完了: 成功 ${summary.succeeded}/${summary.totalHalls}`);
        return summary;
    } finally {
        isRunning = false;
    }
}

/**
 * 毎日 08:00 (JST) 自動取得スケジューラを開始する（DB永続状態から完了日を復元し再起動重複を防止）
 */
async function startDailyScheduler() {
    if (timerId) return;
    if (require('./minrepoScraper').isCacheOnly()) {
        // このサーバーからはみんレポに届かないので、取得は Oracle Cloud の scripts/collect.js に任せる
        console.log('[DailyScheduler] 取得モードが cache のため、このサーバーでの自動取得は行いません（scripts/collect.js が行います）。');
        return;
    }

    try {
        const saved = await db.getSystemState(STATE_KEY);
        if (saved?.lastCompletedDateKey) {
            lastCompletedDateKey = saved.lastCompletedDateKey;
            lastRunSummary = saved.lastRunSummary || null;
        }
    } catch (err) {
        console.warn('[DailyScheduler] 状態復元スキップ:', err.message);
    }

    const checkAndRun = () => {
        const jst = getJstDateInfo();
        if (jst.hour >= 8 && lastCompletedDateKey !== jst.todayStr && !isRunning && Date.now() >= nextRetryAllowedAt) {
            runDailyFetchJob('daily_0800_jst').catch(err => {
                console.error('[DailyScheduler Error]', err);
            });
        }
    };

    setTimeout(checkAndRun, 15000);
    timerId = setInterval(checkAndRun, 60 * 1000);
    console.log(`[DailyScheduler] 毎日 08:00 (JST) 自動取得スケジューラを開始しました（最終完了日: ${lastCompletedDateKey || '未実行'}）。`);
}

function getSchedulerStatus() {
    return {
        isRunning,
        lastCompletedDateKey,
        lastRunSummary
    };
}

module.exports = {
    startDailyScheduler,
    runDailyFetchJob,
    getSchedulerStatus
};
