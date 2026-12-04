/**
 * みんレポからホールの日別データ（全台の差枚・G数、ジャグラー・ハナハナなどは BB・RB も）を集める。
 *
 * 1 日分の集め方（日付ページは普通の fetch では空なのでブラウザで開く）:
 *   1. 日付ページ（/123456/）を開く … 確認を通し、機種ページへのリンクを集める
 *   2. 全台ページ（?kishu=all）… 全台の 台番・機種・差枚・G数
 *   3. スペックが登録されている機種（data/machines.js）だけ機種ページを開く … BB・RB と、隠れた差枚の補完
 * 差枚が隠れていて補えなかった台は diff: null・diffMissing: true にする（0 にはしない）。
 *
 * 日付の一覧（店舗タグページ）は普通の fetch で読めるので、ブラウザは使わない。
 */
const cheerio = require('cheerio');
const db = require('../db');
const { findMachineSpec } = require('../data/machines');
const { withBrowser, MIN_HTML, USER_AGENT } = require('./browserFetcher');
const {
    normalizeName, parseKishuPage, parseAllMachinesPage, findKishuLinks, listPageUrls
} = require('./minrepoParser');

// キャッシュの形式。読み方を変えたら上げる（古い形式のキャッシュは取り直す）
const CACHE_VERSION = 2;
const MAX_LIST_PAGES = 5;

/**
 * テキストから YYYY-MM-DD 形式の日付を抽出する
 */
function extractDateString(text, fallbackYear = new Date().getFullYear()) {
    if (!text) return null;
    const s = String(text);

    // 2026/12/02, 2026-12-02, 2026年12月2日
    let m = s.match(/(20\d{2})[\/\-年](\d{1,2})[\/\-月](\d{1,2})/);
    if (m) {
        return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }

    // 12/2(水), 12月2日
    m = s.match(/(?:^|[^\d])(\d{1,2})[\/月](\d{1,2})(?:[日(（\s]|$)/);
    if (m) {
        const month = parseInt(m[1], 10);
        const day = parseInt(m[2], 10);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const now = new Date();
            let year = fallbackYear;
            // 年またぎ補正（現在1月で12月の記事なら前年）
            if (now.getMonth() + 1 < month && month - (now.getMonth() + 1) >= 6) {
                year = now.getFullYear() - 1;
            }
            return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return null;
}

const isDayPageUrl = url => /min-repo\.com\/\d{4,}\/?(\?.*)?$/.test(url);

async function fetchHtmlPlain(url) {
    const res = await fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ja,en-US;q=0.7,en;q=0.3'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
    return await res.text();
}

/** 一覧ページの HTML。普通の fetch で中身が無ければブラウザで開く。 */
async function fetchListHtml(url) {
    try {
        const html = await fetchHtmlPlain(url);
        if (html.length >= MIN_HTML && html.includes('table_wrap')) return html;
        console.warn(`[minrepo] 一覧ページが普通の取得では空でした。ブラウザで開きます: ${url}`);
    } catch (err) {
        console.warn(`[minrepo] 一覧ページの取得に失敗。ブラウザで開きます: ${url} ${err.message}`);
    }
    return withBrowser(tab => tab.get(url));
}

/** 店舗タグページの日付一覧 → [{ date, url, title }] */
function parseDateRows(html, baseUrl) {
    const $ = cheerio.load(html);
    const out = [];
    $('.table_wrap tr').each((_, tr) => {
        const a = $(tr).find('td a[href]').first();
        if (!a.length) return;
        let url;
        try { url = new URL(a.attr('href'), baseUrl).toString(); } catch { return; }
        if (!isDayPageUrl(url)) return;
        const title = a.text().trim();
        const date = extractDateString(title);
        if (date) out.push({ date, url, title });
    });
    return out;
}

/**
 * ホールURL（タグ一覧ページ or 個別記事URL）から日別レポート記事一覧を取得する（新しい順）
 */
async function fetchHallArticleList(hallUrl, limit = 14) {
    if (isDayPageUrl(hallUrl)) {
        // 日付ページそのものが登録されている
        const url = hallUrl.split('?')[0];
        const html = await withBrowser(tab => tab.get(url));
        const title = cheerio.load(html)('h1').first().text().trim() || 'レポート';
        return [{ date: extractDateString(title) || new Date().toISOString().slice(0, 10), url, title }];
    }

    const byDate = new Map();
    let html = await fetchListHtml(hallUrl);
    const pages = listPageUrls(html, hallUrl).slice(0, MAX_LIST_PAGES);
    for (;;) {
        for (const a of parseDateRows(html, hallUrl)) {
            if (!byDate.has(a.date)) byDate.set(a.date, a);
        }
        if (byDate.size >= limit || pages.length === 0) break;
        html = await fetchListHtml(pages.shift());
    }
    return Array.from(byDate.values())
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit);
}

/** BB・RB まで取る機種か（data/machines.js にスペックが登録されている機種だけ） */
function wantsDetail(machineName) {
    const spec = findMachineSpec(machineName);
    return Boolean(spec && spec.specs);
}

/**
 * 1 日分の全台データをブラウザで集める → [{ unitNumber, machineName, diff, games, bb, rb, diffMissing?, v }]
 */
async function scrapeDayUnits(dayUrl) {
    const base = dayUrl.split('?')[0];
    return withBrowser(async tab => {
        const dayHtml = await tab.get(base);
        const links = findKishuLinks(dayHtml, base);

        // 全台
        let units = [];
        try {
            const allHtml = await tab.get(`${base}?kishu=all`, { referer: base, wantTable: true });
            units = parseAllMachinesPage(allHtml);
            links.push(...findKishuLinks(allHtml, base));
        } catch (err) {
            console.warn(`[minrepo] 全台ページを読めませんでした: ${base} ${err.message}`);
        }
        if (units.length === 0) units = parseAllMachinesPage(dayHtml);   // 日付ページのバラエティ表だけでも
        const byNum = new Map(units.map(u => [u.unitNumber, u]));

        const linkByName = new Map();
        for (const l of links) {
            const key = normalizeName(l.name);
            if (!linkByName.has(key)) linkByName.set(key, l);
        }

        // BB・RB を取る機種。全台が読めなかったときは、日付ページのリンクからも探す
        const detailNames = [...new Set([
            ...units.map(u => u.machineName),
            ...(units.length < 20 ? links.map(l => l.name) : [])
        ])].filter(n => n && wantsDetail(n));

        let recovered = 0;
        for (const name of detailNames) {
            const link = linkByName.get(normalizeName(name));
            const url = link ? link.url : `${base}?kishu=${encodeURIComponent(name)}`;
            let rows = [];
            try {
                rows = parseKishuPage(await tab.get(url, { referer: base, wantTable: true }));
            } catch (err) {
                console.warn(`[minrepo] 機種ページを読めませんでした: ${name} ${err.message}`);
            }
            if (rows.length === 0 && link) {
                // 直接開いて読めなければ、日付ページからリンクをクリックし直す
                try {
                    await tab.get(base);
                    const html = await tab.click(link.href);
                    if (html) rows = parseKishuPage(html);
                } catch { /* 下で記録 */ }
            }
            if (rows.length === 0) {
                console.warn(`[minrepo] ${name}: 表が読めませんでした（${url}）`);
                continue;
            }
            for (const r of rows) {
                if (r.diffRecovered) recovered++;
                const u = byNum.get(r.unitNumber);
                if (!u) {
                    const nu = { unitNumber: r.unitNumber, machineName: name, diff: r.diff, games: r.games, bb: r.bb, rb: r.rb };
                    units.push(nu);
                    byNum.set(nu.unitNumber, nu);
                    continue;
                }
                u.bb = r.bb;
                u.rb = r.rb;
                if (u.diff === null && r.diff !== null) u.diff = r.diff;
                if (!u.games && r.games) u.games = r.games;
            }
        }

        const result = units.map(u => ({
            unitNumber: u.unitNumber,
            machineName: u.machineName,
            diff: u.diff,
            games: u.games ?? 0,
            bb: u.bb ?? 0,
            rb: u.rb ?? 0,
            ...(u.diff === null ? { diffMissing: true } : {}),
            v: CACHE_VERSION
        })).sort((a, b) => Number(a.unitNumber) - Number(b.unitNumber));

        const missing = result.filter(u => u.diffMissing).length;
        console.log(`[minrepo] ${base}: ${result.length}台（BB・RB ${detailNames.length}機種` +
            `${recovered ? ` / 隠れた差枚 ${recovered}台を補完` : ''}${missing ? ` / 差枚不明 ${missing}台` : ''}）`);
        return result;
    });
}

const isFreshCache = c => c && Array.isArray(c.units_json) && c.units_json.length > 0 && c.units_json[0].v === CACHE_VERSION;

/**
 * 指定ホール・指定日の全台データを取得する（DBキャッシュ優先）
 */
async function getHallUnitsForDate(hallUrl, targetDate, articleUrl = null) {
    const cached = await db.getDailyCache(hallUrl, targetDate);
    if (isFreshCache(cached)) {
        return { date: targetDate, articleUrl: cached.article_url, units: cached.units_json, fromCache: true };
    }

    let resolvedUrl = articleUrl;
    if (!resolvedUrl) {
        const list = await fetchHallArticleList(hallUrl, 31);
        const found = list.find(a => a.date === targetDate);
        if (!found) {
            return { date: targetDate, articleUrl: null, units: [], fromCache: false };
        }
        resolvedUrl = found.url;
    }

    const units = await scrapeDayUnits(resolvedUrl);
    if (units.length > 0) {
        await db.saveDailyCache(hallUrl, targetDate, resolvedUrl, units);
    }
    return { date: targetDate, articleUrl: resolvedUrl, units, fromCache: false };
}

/**
 * 直近 N 日分の全台データをまとめて取得する（新しい順）
 */
async function getRecentHallData(hallUrl, days = 3) {
    const articles = await fetchHallArticleList(hallUrl, Math.max(days, 7));
    const results = [];
    for (const art of articles.slice(0, days)) {
        results.push(await getHallUnitsForDate(hallUrl, art.date, art.url));
    }
    return results;
}

module.exports = {
    extractDateString,
    fetchHallArticleList,
    getHallUnitsForDate,
    getRecentHallData,
    scrapeDayUnits,
    CACHE_VERSION
};
