/**
 * 取得（scripts/collect.js）の順番待ち。
 *
 *   - 起動した順に並ぶ（先に並んだものから始める）。
 *   - 同時に動かすのは上限以内のときだけ:
 *       MINREPO_MAX_PARALLEL（既定 2）本まで、かつ 2 本目以降は空きメモリが MINREPO_MIN_FREE_MB（既定 400MB）以上あるとき
 *   - 同じ内容（同じ引数）がすでに並んでいる・動いているなら、重ねて並ばない（終了コード 3）。
 *   - 待ち時間が MINREPO_QUEUE_WAIT_MIN（既定 55 分）を超えたらあきらめる（終了コード 3）。
 *   - 動き出したら MINREPO_MAX_RUN_MIN（既定 50 分）で打ち切る（固まったまま残らないように）。
 *   - 動いているかどうかは、並び札に書いたプロセス番号が生きているかで判断する（時間では判断しない）。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIR = path.join(__dirname, '..', '.collect-queue');
const OLD_LOCK = path.join(__dirname, '..', '.collect.lock');   // 以前の版のロック（更新直後に古い版が動いている場合）
const MAX_PARALLEL = Math.max(1, Number(process.env.MINREPO_MAX_PARALLEL || 2));
const MIN_FREE_MB = Math.max(0, Number(process.env.MINREPO_MIN_FREE_MB || 400));
const WAIT_MS = Math.max(1, Number(process.env.MINREPO_QUEUE_WAIT_MIN || 55)) * 60_000;
const MAX_RUN_MS = Math.max(5, Number(process.env.MINREPO_MAX_RUN_MIN || 50)) * 60_000;
const POLL_MS = 5000;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** 空きメモリ（MB）。Linux は MemAvailable、それ以外は os.freemem */
function freeMb() {
    try {
        const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+)\s+kB/m);
        if (m) return Math.round(Number(m[1]) / 1024);
    } catch { /* Linux 以外 */ }
    return Math.round(os.freemem() / 1048576);
}

/** 並び札の一覧（死んだプロセスの札は片付ける）。古い順 */
function tickets() {
    const list = [];
    for (const f of fs.readdirSync(DIR)) {
        if (!f.endsWith('.json')) continue;
        const p = path.join(DIR, f);
        try {
            const t = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (!alive(t.pid)) { fs.unlinkSync(p); continue; }
            list.push({ ...t, file: p, name: f });
        } catch {
            // 書きかけ・壊れた札は 1 分たっていれば消す
            try { if (Date.now() - fs.statSync(p).mtimeMs > 60_000) fs.unlinkSync(p); } catch { /* 消えた */ }
        }
    }
    // 以前の版のロックを持ったプロセスがまだ動いていれば、動いている 1 本として数える
    try {
        const pid = Number(fs.readFileSync(OLD_LOCK, 'utf8').trim());
        if (alive(pid) && pid !== process.pid) list.push({ pid, args: '(以前の版)', running: true, name: '0-old' });
    } catch { /* なし */ }
    return list.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 順番が来るまで待つ。始めてよければ { release } を返し、やめるときは { skip: '理由' } を返す。
 * log: 進み具合を書く関数
 */
async function waitForTurn(args, log = console.log) {
    fs.mkdirSync(DIR, { recursive: true });
    const key = args.join(' ');
    const me = path.join(DIR, `${Date.now()}-${String(process.pid).padStart(7, '0')}.json`);
    const write = (running) => fs.writeFileSync(me, JSON.stringify({ pid: process.pid, args: key, running, at: new Date().toISOString() }));
    const release = () => { try { fs.unlinkSync(me); } catch { /* なし */ } };

    const dup = tickets().find(t => t.args === key);
    if (dup) return { skip: `同じ取得（${key || '毎時'}）がすでに${dup.running ? '動いています' : '順番待ちです'}` };
    write(false);
    process.on('exit', release);

    const started = Date.now();
    let said = '';
    for (;;) {
        const all = tickets();
        const running = all.filter(t => t.running);
        const waiting = all.filter(t => !t.running);
        const first = waiting[0]?.file === me;
        const free = freeMb();
        const room = running.length < MAX_PARALLEL && (running.length === 0 || free >= MIN_FREE_MB);
        if (first && room) {
            write(true);
            // ほぼ同時に別の取得も動き出していたら、上限を超えた分（後から並んだ方）は待ちに戻る
            const now = tickets().filter(t => t.running);
            if (now.length > MAX_PARALLEL && now.findIndex(t => t.file === me) >= MAX_PARALLEL) {
                write(false);
                await sleep(POLL_MS);
                continue;
            }
            if (running.length) log(`同時に動かします（動いている取得 ${running.length} 本・空きメモリ ${free}MB）`);
            return { release, maxRunMs: MAX_RUN_MS };
        }
        const why = !first
            ? `前に ${waiting.findIndex(t => t.file === me)} 本並んでいます`
            : running.length >= MAX_PARALLEL
                ? `動いている取得が上限（${MAX_PARALLEL} 本）です`
                : `空きメモリが足りません（${free}MB / ${MIN_FREE_MB}MB 必要）`;
        const kind = why.replace(/\d+/g, '');   // 数字（空きメモリなど）が変わっただけでは書かない
        if (kind !== said) { log(`順番待ち: ${why}`); said = kind; }
        if (Date.now() - started > WAIT_MS) {
            release();
            return { skip: `${Math.round(WAIT_MS / 60000)} 分待っても順番が来ませんでした（${why}）` };
        }
        await sleep(POLL_MS);
    }
}

module.exports = { waitForTurn, freeMb };
