/**
 * 毎日決まった時刻（日本時間）に、登録されている全ホールの直近数日分を先に集めてキャッシュしておく。
 * こうしておくと、Discord や Web 画面で検索したときにブラウザを待たずにすぐ答えられる。
 *
 * みんレポの前日分の掲載時刻はホールによって違う（深夜1〜2時のホールもあれば、昼過ぎになる日があるホールもある）。
 * そこで、
 *   1. MINREPO_PREFETCH_TIMES の各時刻（既定 08:00, 08:30, 09:00）に 1 回ずつ先読みする
 *   2. それでも前日分が取れていないホールがあれば、MINREPO_RETRY_MINUTES ごと（既定 60 分）に
 *      MINREPO_RETRY_UNTIL（既定 23:00）まで取り直す
 *
 * MINREPO_PREFETCH_TIMES … 時刻をカンマ区切り（HH:MM, 日本時間）。空にすると先読みしない
 * MINREPO_PREFETCH_TIME  … 以前の設定（1 つの時刻）。設定されていればその時刻も加える
 * MINREPO_PREFETCH_DAYS  … 先読みする日数（1〜7）。既定 3
 * Render の無料プランで眠っている間は動かない（起きたあと、過ぎた時刻の分をまだやっていなければすぐ動く）。
 */
const db = require('../db');
const { getRecentHallData } = require('./minrepoScraper');

const parseHM = s => {
    const m = String(s).trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const fmtHM = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

const TIMES = [...new Set(
    [process.env.MINREPO_PREFETCH_TIMES ?? '08:00,08:30,09:00', process.env.MINREPO_PREFETCH_TIME ?? '']
        .join(',').split(',').map(parseHM).filter(n => n !== null)
)].sort((a, b) => a - b);
const PREFETCH_DAYS = Math.min(Math.max(Number(process.env.MINREPO_PREFETCH_DAYS) || 3, 1), 7);
const RETRY_MINUTES = Math.max(Number(process.env.MINREPO_RETRY_MINUTES) || 60, 10);
const RETRY_UNTIL = parseHM(process.env.MINREPO_RETRY_UNTIL ?? '23:00') ?? 23 * 60;

let running = false;
let doneDate = null;          // この日（日本時間）は、全ホールの前日分が取れた
const ranSlots = new Set();   // `${日付} ${時刻}` 実行済みの予定時刻
let lastRetryAt = 0;

function jstNow() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date());
    const get = t => parts.find(p => p.type === t).value;
    return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function previousDate(isoDate) {
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
}

/**
 * 全ホールの直近 PREFETCH_DAYS 日分をキャッシュに入れる（キャッシュ済みの日は取りに行かない）。
 * 戻り値: 前日分（targetDate）が取れていないホールの URL 一覧。実行中で動かなかったときは null
 */
async function prefetchAllHalls(targetDate = previousDate(jstNow().date), reason = '') {
    if (running) return null;
    running = true;
    const started = Date.now();
    const missing = [];
    try {
        const urls = await db.getAllHallUrls();
        console.log(`[prefetch] ${reason ? `(${reason}) ` : ''}${urls.length}ホールの直近${PREFETCH_DAYS}日分を先読みします（前日=${targetDate}）`);
        for (const url of urls) {
            try {
                const days = await getRecentHallData(url, PREFETCH_DAYS);
                const fresh = days.filter(d => !d.fromCache).length;
                const hasTarget = days.some(d => d.date === targetDate && d.units.length > 0);
                if (!hasTarget) missing.push(url);
                console.log(`[prefetch] ${url}: ${days.map(d => `${d.date}(${d.units.length}台)`).join(' ')}` +
                    `${fresh ? ` 新規${fresh}日` : ''}${hasTarget ? '' : ` ※${targetDate} はまだ取れていません`}`);
            } catch (err) {
                missing.push(url);
                console.warn(`[prefetch] ${url}: ${err.message}`);
            }
        }
        console.log(`[prefetch] 完了（${Math.round((Date.now() - started) / 1000)}秒）` +
            (missing.length ? ` 前日分なし ${missing.length}ホール` : ' 全ホールの前日分あり'));
        return missing;
    } finally {
        running = false;
    }
}

async function runOnce(today, reason) {
    lastRetryAt = Date.now();
    const missing = await prefetchAllHalls(previousDate(today), reason);
    if (missing && missing.length === 0) doneDate = today;
    else if (missing) {
        console.log(`[prefetch] 前日分が無いホールは ${RETRY_MINUTES}分ごとに ${fmtHM(RETRY_UNTIL)} まで取り直します`);
    }
}

function startPrefetchScheduler() {
    if (TIMES.length === 0) {
        console.log('[prefetch] MINREPO_PREFETCH_TIMES が空なので先読みはしません');
        return;
    }
    const tick = () => {
        if (running) return;
        const now = jstNow();
        // 1. 予定時刻（過ぎていてまだやっていないもの。眠っていた分はまとめて 1 回）
        const due = TIMES.filter(t => now.minutes >= t && !ranSlots.has(`${now.date} ${t}`));
        if (due.length) {
            for (const k of [...ranSlots]) if (!k.startsWith(now.date)) ranSlots.delete(k);
            due.forEach(t => ranSlots.add(`${now.date} ${t}`));
            runOnce(now.date, `${fmtHM(due[due.length - 1])} の先読み`).catch(err => console.error('[prefetch]', err));
            return;
        }
        // 2. 最初の予定時刻を過ぎても前日分が取れていなければ、一定間隔で取り直す
        if (doneDate !== now.date && now.minutes >= TIMES[0] && now.minutes <= RETRY_UNTIL &&
            Date.now() - lastRetryAt >= RETRY_MINUTES * 60_000) {
            runOnce(now.date, '取り直し').catch(err => console.error('[prefetch]', err));
        }
    };
    setInterval(tick, 60_000).unref();
    setTimeout(tick, 30_000).unref();   // 起動直後は Discord・DB の準備を待ってから
    console.log(`[prefetch] 毎日 ${TIMES.map(fmtHM).join(' / ')}（日本時間）に先読みします。` +
        `前日分が無いホールは ${RETRY_MINUTES}分ごとに ${fmtHM(RETRY_UNTIL)} まで取り直します`);
}

module.exports = { startPrefetchScheduler, prefetchAllHalls };
