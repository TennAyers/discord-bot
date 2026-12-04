/**
 * 毎日決まった時刻（日本時間）に、登録されている全ホールの前日分を先に集めてキャッシュしておく。
 * こうしておくと、Discord や Web 画面で検索したときにブラウザを待たずにすぐ答えられる。
 *
 * MINREPO_PREFETCH_TIME … 時刻（HH:MM, 日本時間）。既定 09:00。空にすると先読みしない
 * Render の無料プランで眠っている間は動かない（起きたあと、その日の分をまだやっていなければすぐ動く）。
 */
const db = require('../db');
const { getRecentHallData } = require('./minrepoScraper');

const PREFETCH_TIME = (process.env.MINREPO_PREFETCH_TIME ?? '09:00').trim();
const PREFETCH_DAYS = Math.min(Math.max(Number(process.env.MINREPO_PREFETCH_DAYS) || 3, 1), 7);

let lastRunDate = null;
let running = false;

function jstNow() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date());
    const get = t => parts.find(p => p.type === t).value;
    return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), minute: Number(get('minute')) };
}

/** 全ホールの直近 PREFETCH_DAYS 日分をキャッシュに入れる（キャッシュ済みの日は取りに行かない）。 */
async function prefetchAllHalls() {
    if (running) return;
    running = true;
    const started = Date.now();
    try {
        const urls = await db.getAllHallUrls();
        console.log(`[prefetch] ${urls.length}ホールの直近${PREFETCH_DAYS}日分を先読みします`);
        for (const url of urls) {
            try {
                const days = await getRecentHallData(url, PREFETCH_DAYS);
                const fresh = days.filter(d => !d.fromCache).length;
                console.log(`[prefetch] ${url}: ${days.map(d => `${d.date}(${d.units.length}台)`).join(' ')}${fresh ? ` 新規${fresh}日` : ''}`);
            } catch (err) {
                console.warn(`[prefetch] ${url}: ${err.message}`);
            }
        }
        console.log(`[prefetch] 完了（${Math.round((Date.now() - started) / 1000)}秒）`);
    } finally {
        running = false;
    }
}

function startPrefetchScheduler() {
    if (!PREFETCH_TIME) {
        console.log('[prefetch] MINREPO_PREFETCH_TIME が空なので先読みはしません');
        return;
    }
    const [hh, mm] = PREFETCH_TIME.split(':').map(Number);
    const tick = () => {
        const now = jstNow();
        if (lastRunDate !== now.date && (now.hour > hh || (now.hour === hh && now.minute >= mm))) {
            lastRunDate = now.date;
            prefetchAllHalls().catch(err => console.error('[prefetch]', err));
        }
    };
    setInterval(tick, 60_000).unref();
    setTimeout(tick, 30_000).unref();   // 起動直後は Discord・DB の準備を待ってから
    console.log(`[prefetch] 毎日 ${PREFETCH_TIME}（日本時間）に先読みします`);
}

module.exports = { startPrefetchScheduler, prefetchAllHalls };
