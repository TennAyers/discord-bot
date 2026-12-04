/**
 * 画面なしのブラウザ（Playwright の Chromium）でみんレポのページを開く。
 *
 * みんレポの日付ページ・機種ページは、普通の fetch では空のページ（確認用の JavaScript だけ）が返る。
 * ブラウザで開くと、確認のあとに中身が入る。minrepo_scraper（Python 版）の工夫を取り入れている:
 *   - 自動操作の印（navigator.webdriver）を隠す・普通の Chrome の User-Agent・日本語・日本時間
 *   - 中身（機種リンクや表）が出るまで待ち、出なければ 1 回読み直す
 *   - 画面を覆う広告を取り除く
 *   - 空のページ（アクセス過多のとき）なら少し待って読み直す
 *   - ページを開く間隔を空ける（サイトに負担をかけない・弾かれにくくする）
 *
 * Render のメモリ（512MB）を考えて:
 *   - ブラウザは 1 つ・タブも 1 つだけ。使う処理は順番待ち（キュー）にする
 *   - 画像・動画・フォントは読み込まない
 *   - しばらく使わなければ閉じる
 */

// ブラウザ本体は npm install のときに node_modules の中へ入れる（scripts/install-browser.js）。
// Render では build のときの ~/.cache が実行時に残らないため。
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = '0';

const MIN_HTML = 1000;          // これより短いページは、中身が届いていない（空のページ）とみなす
const IDLE_CLOSE_MS = 60_000;   // 使わなくなってから閉じるまで
const LOAD_TIMEOUT_MS = 45_000;
const DELAY_MIN_MS = Number(process.env.MINREPO_DELAY_MIN_MS || 1500);
const DELAY_MAX_MS = Number(process.env.MINREPO_DELAY_MAX_MS || 3000);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const READY_JS = `() => {
    if (document.querySelectorAll("a[href*='kishu='], div.table_wrap, table").length > 0) return true;
    return document.querySelectorAll("a[href]").length >= 50;
}`;
const TABLE_JS = `() => {
    for (const t of document.querySelectorAll('table')) {
        const txt = t.textContent || '';
        if (txt.includes('台番') && txt.includes('差枚')) return true;
    }
    return false;
}`;
const DISMISS_JS = `() => {
    const o = document.querySelector('.ad_overlay');
    if (o) o.remove();
    document.querySelectorAll('[data-cptid]').forEach(e => e.remove());
    document.querySelectorAll('div[style]').forEach(el => {
        const s = el.style;
        if (s.position === 'fixed' || s.position === 'absolute') {
            const r = el.getBoundingClientRect();
            if (r.width > window.innerWidth * 0.5 && r.height > window.innerHeight * 0.5) el.remove();
        }
    });
}`;

// みんレポ以外への読み込みを止めるか。空のページが続いたら、そのセッションの間は許す（下の get を参照）
let allowThirdParty = process.env.MINREPO_ALLOW_THIRD_PARTY === '1';
const blockedHosts = new Set();    // 直近のページで止めた、みんレポ以外の読み込み先（原因調べ用）

let session = null;          // { browser, context, page }
let sessionPromise = null;
let idleTimer = null;
let queue = Promise.resolve();
let lastRequestAt = 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function openSession() {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({
        headless: true,
        channel: process.env.BROWSER_CHANNEL || undefined,   // 手元で試すときは chrome / msedge も使える
        args: ['--disable-dev-shm-usage', '--disable-gpu', '--no-zygote',
            '--disable-blink-features=AutomationControlled',
            // メモリ節約: サイトごとに別プロセスを作らない・描画プロセスは 1 つまで
            '--disable-features=site-per-process,IsolateOrigins,Translate,MediaRouter',
            '--renderer-process-limit=1', '--disable-extensions', '--disable-background-networking',
            '--js-flags=--max-old-space-size=192']
    });
    const context = await browser.newContext({
        userAgent: USER_AGENT,
        locale: 'ja-JP',
        timezoneId: 'Asia/Tokyo',
        viewport: { width: 1280, height: 800 },
        extraHTTPHeaders: { 'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8' }
    });
    await context.addInitScript("Object.defineProperty(navigator, 'webdriver', {get: () => undefined})");
    await context.route('**/*', route => {
        const req = route.request();
        if (['image', 'media', 'font'].includes(req.resourceType())) return route.abort();
        // 広告などみんレポ以外への読み込みは止める（広告の iframe がメモリを一番使う）。
        // MINREPO_ALLOW_THIRD_PARTY=1 なら止めない（みんレポ側の仕組みが変わって読めなくなったとき用）
        if (!allowThirdParty) {
            let host = '';
            try { host = new URL(req.url()).hostname; } catch { /* data: など */ }
            if (host && !/(^|\.)min-repo\.com$/.test(host)) {
                blockedHosts.add(host);
                return route.abort();
            }
        }
        return route.continue();
    });
    const page = await context.newPage();
    browser.on('disconnected', () => { session = null; sessionPromise = null; });
    return { browser, context, page };
}

async function getSession() {
    if (session) return session;
    if (!sessionPromise) {
        sessionPromise = openSession().then(s => (session = s)).catch(err => {
            sessionPromise = null;
            throw err;
        });
    }
    return sessionPromise;
}

async function closeBrowser() {
    clearTimeout(idleTimer);
    const s = session || (sessionPromise && await sessionPromise.catch(() => null));
    session = null;
    sessionPromise = null;
    if (s) {
        try { await s.browser.close(); } catch { /* すでに閉じている */ }
    }
}

async function pause() {
    const wait = DELAY_MIN_MS + Math.random() * (DELAY_MAX_MS - DELAY_MIN_MS) - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
}

/** 空のページだったときの様子（原因調べ用のログ）。 */
async function describePage(page, status, html) {
    let title = '';
    let text = '';
    try { title = await page.title(); } catch { /* 読み込み中 */ }
    try { text = await page.evaluate(() => (document.body ? document.body.innerText : '')); } catch { /* 同上 */ }
    const snippet = (text || html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200);
    const blocked = blockedHosts.size ? ` 止めた外部: ${[...blockedHosts].slice(0, 8).join(', ')}` : '';
    return `[HTTP ${status ?? '?'} / ${html.length}文字 / title="${title}" / 本文="${snippet}"${blocked}]`;
}

/** 1 つのタブを操作するための道具。withBrowser の中でだけ使う。 */
function makeTab(page) {
    const waitReady = async ms => {
        try { await page.waitForFunction(READY_JS, null, { timeout: ms }); return true; } catch { return false; }
    };
    const settle = async wantTable => {
        if (!(await waitReady(12_000))) {
            // 確認用ページのあとの読み直しが終わらない → 1 回読み直す
            try { await page.reload({ waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT_MS }); } catch { /* 下で確かめる */ }
            await waitReady(8_000);
        }
        await page.waitForTimeout(300);
        try { await page.evaluate(DISMISS_JS); } catch { /* 読み込み中 */ }
        if (wantTable) {
            try { await page.waitForFunction(TABLE_JS, null, { timeout: 8_000 }); } catch { /* 表がないページもある */ }
        }
    };

    return {
        /** ページを開いて HTML を返す。wantTable なら台番・差枚の表が出るまで待つ。 */
        async get(url, { referer, wantTable = false, retries = 1 } = {}) {
            let html = '';
            let status = null;
            for (let attempt = 0; attempt <= retries + 1; attempt++) {
                await pause();
                blockedHosts.clear();
                try {
                    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT_MS, referer });
                    status = resp ? resp.status() : null;
                } catch (err) {
                    console.warn(`[browser] 読み込み失敗: ${url} ${err.message}`);
                }
                await settle(wantTable);
                html = await page.content().catch(() => '');
                if (html.length >= MIN_HTML) break;
                console.warn(`[browser] 空のページ: ${url} ${await describePage(page, status, html)}`);
                if (attempt === retries + 1) break;
                if (!allowThirdParty && blockedHosts.size > 0) {
                    // 確認の仕組みが外部（Cloudflare など）から読み込まれている可能性。以後は止めずに読み直す
                    console.warn(`[browser] みんレポ以外の読み込み（${[...blockedHosts].join(', ')}）を許して読み直します`);
                    allowThirdParty = true;
                    continue;
                }
                if (attempt < retries) {
                    console.warn(`[browser] 15秒待って読み直します: ${url}`);
                    await sleep(15_000);
                } else {
                    break;
                }
            }
            if (html.length < MIN_HTML) {
                const err = new Error(`みんレポが空のページを返しました（${url} / HTTP ${status ?? '?'}）`);
                err.code = 'EMPTY_PAGE';
                throw err;
            }
            return html;
        },

        /** 今のページにあるリンクをクリックして移動する（直接開くより弾かれにくい）。読めたら HTML、だめなら null。 */
        async click(href) {
            try {
                const loc = page.locator(`a[href="${href.replace(/"/g, '\\"')}"]`);
                if (await loc.count() === 0) return null;
                await pause();
                await Promise.all([
                    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8_000 }),
                    loc.first().click()
                ]);
                await settle(true);
                const html = await page.content();
                return html.length >= MIN_HTML ? html : null;
            } catch {
                return null;
            }
        },

        url: () => page.url()
    };
}

/**
 * ブラウザのタブを使う処理を順番に実行する（同時に動かすとメモリが足りないため）。
 *   await withBrowser(async tab => { const html = await tab.get(url); ... })
 */
function withBrowser(fn) {
    const run = queue.then(async () => {
        clearTimeout(idleTimer);
        let s;
        try {
            s = await getSession();
        } catch (err) {
            const e = new Error(`ブラウザを起動できませんでした: ${err.message.split('\n')[0]}`);
            e.cause = err;
            throw e;
        }
        try {
            return await fn(makeTab(s.page));
        } finally {
            idleTimer = setTimeout(closeBrowser, IDLE_CLOSE_MS);
        }
    });
    queue = run.catch(() => {});
    return run;
}

/** 1 ページだけ開いて HTML を返す（以前からの使い方）。 */
function fetchHtmlWithBrowser(url, opts = {}) {
    return withBrowser(tab => tab.get(url, opts));
}

module.exports = { withBrowser, fetchHtmlWithBrowser, closeBrowser, MIN_HTML, USER_AGENT };
