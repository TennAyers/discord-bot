/**
 * みんレポからホールの日別データ（全台の差枚・G数、ジャグラー・ハナハナなどは BB・RB も）を集める。
 *
 * 1 日分の集め方（日付ページ・機種ページは普通の fetch では空なので、画面なしのブラウザで開く）:
 *   1. 日付ページ（/123456/）を開く … 確認を通し、機種ページへのリンクを集める
 *   2. 全台ページ（?kishu=all）… 全台の 台番・機種・差枚・G数
 *   3. スペックが登録されている機種（data/machines.js）だけ機種ページを開く … BB・RB と、隠れた差枚の補完
 * 差枚が隠れていて補えなかった台は diff: null・diffMissing: true（0 にはしない）。
 * BB・RB を取っていない機種は bb/rb: null（不明）。
 * 日付の一覧（店舗タグページ）は普通の fetch で読めるので、ブラウザは使わない。
 */
const cheerio = require('cheerio');
const db = require('../db');
const { isValidMinrepoUrl } = require('../utils/urlValidator');
const { findMachineSpec } = require('../data/machines');
const { withBrowser, MIN_HTML, USER_AGENT } = require('./browserFetcher');
const {
    normalizeName, parseKishuPage, parseAllMachinesPage, findKishuLinks, listPageUrls
} = require('./minrepoParser');

const REQUEST_INTERVAL_MS = 800;

/**
 * 取得のしかた
 *   live  … みんレポから取りに行く（自宅や Oracle Cloud 東京など、みんレポが読める場所）
 *   cache … みんレポには行かず、データベースにある分だけで答える
 * みんレポは Render のサーバーには空のページしか返さないため、Render では既定で cache にする
 * （Render は環境変数 RENDER を自動で付ける）。取得は Oracle Cloud の scripts/collect.js が行う。
 */
const FETCH_MODE = (process.env.MINREPO_FETCH_MODE || (process.env.RENDER ? 'cache' : 'live')).toLowerCase();
const isCacheOnly = () => FETCH_MODE === 'cache';
// キャッシュの形式。読み方を変えたら上げる（古い形式＝日付ページの十数台だけのキャッシュは取り直す）
const CACHE_VERSION = 2;
const MAX_LIST_PAGES = 5;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * JST（日本標準時）の現在日付 YYYY-MM-DD と年・月を取得する
 */
function getJstNowParts() {
    const jstMs = Date.now() + 9 * 60 * 60 * 1000;
    const d = new Date(jstMs);
    return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        dateStr: d.toISOString().slice(0, 10)
    };
}

/**
 * 数値文字列（例: "+1,234", "-500", "3,210G"）を整数へ変換する
 */
function parseIntSafe(text) {
    if (text === null || text === undefined) return 0;
    const cleaned = String(text)
        .replace(/,/g, '')
        .replace(/＋/g, '+')
        .replace(/ー|−|―/g, '-')
        .match(/[+-]?\d+/);
    return cleaned ? parseInt(cleaned[0], 10) : 0;
}

/**
 * BB/RB回数セル用パーサ（確率表記 "1/250" や空欄 "-" は null を返す）
 */
function parseBonusCount(text) {
    if (text === null || text === undefined) return null;
    const s = String(text).trim();
    if (!s || s === '-' || s === '―' || s.includes('/')) return null;
    const m = s.replace(/,/g, '').match(/^\d+$/);
    return m ? parseInt(m[0], 10) : null;
}

/**
 * テキストから YYYY-MM-DD 形式の日付を抽出する
 */
function extractDateString(text, fallbackYear = null) {
    if (!text) return null;
    const s = String(text);
    const jst = getJstNowParts();
    const baseYear = fallbackYear || jst.year;

    // 2026/12/02, 2026-12-02, 2026年12月2日
    let m = s.match(/(20\d{2})[\/\-年](\d{1,2})[\/\-月](\d{1,2})/);
    if (m) {
        return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }

    // "1/2系" や "1/240" のような配分・確率表記を日付と誤認しないよう除外しつつ抽出
    m = s.match(/(?:^|[^\d\/])(\d{1,2})[\/月](\d{1,2})(?:日|[\s]*[（(][月火水木金土日][)）])/);
    if (!m) {
        m = s.match(/(?:^|[\s【「])(\d{1,2})\/(\d{1,2})(?=[\s】」]|$)/);
    }
    if (m) {
        const month = parseInt(m[1], 10);
        const day = parseInt(m[2], 10);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            let year = baseYear;
            // 年またぎ補正（現在1月で12月の記事なら前年）
            if (!fallbackYear && jst.month < month && month - jst.month >= 6) {
                year = baseYear - 1;
            }
            return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return null;
}

/**
 * URLからHTMLを普通の fetch で取得する（SSRF防止のため必ずみんレポドメインを検証）
 */
async function fetchHtml(url, { diagnose = false } = {}) {
    if (!isValidMinrepoUrl(url)) {
        throw new Error('許可されていないURLです（min-repo.com のみ対応）。');
    }
    const res = await fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ja,en-US;q=0.7,en;q=0.3'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) {
        if (diagnose) {
            const body = await res.text().catch(() => '');
            console.warn(`[minrepo] HTTP ${res.status}: ${url} 本文="${body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)}"`);
        }
        throw new Error(`HTTP ${res.status}`);
    }
    if (res.url && !isValidMinrepoUrl(res.url)) {
        throw new Error('リダイレクト先が許可されていないドメインです。');
    }
    return await res.text();
}

/**
 * みんレポの日別レポート記事HTMLから全台データ（台番・機種名・差枚・G数・BB・RB）を抽出する
 */
function parseArticleUnits(html) {
    const $ = cheerio.load(html);
    const unitsMap = new Map();

    const titleText = $('h1').first().text().trim() || $('title').text().trim();
    const pageDate = extractDateString(titleText);

    $('table').each((_, table) => {
        const $table = $(table);
        const rows = $table.find('tr');
        if (rows.length < 2) return;

        // ヘッダー行からカラム位置を動的特定（BB確率・RB確率列との誤認を防止）
        const headerCells = $(rows[0]).find('th, td').map((__, el) => $(el).text().trim()).get();
        const colIdx = {
            machine: -1,
            unitNumber: -1,
            diff: -1,
            games: -1,
            bb: -1,
            rb: -1
        };

        headerCells.forEach((rawH, idx) => {
            const h = rawH.replace(/\s+/g, '');
            const isRateCol = h.includes('確率') || h.includes('率') || h.includes('合成') || h.includes('合算');
            if (colIdx.machine === -1 && h.includes('機種')) {
                colIdx.machine = idx;
            } else if (colIdx.unitNumber === -1 && h.includes('台番')) {
                colIdx.unitNumber = idx;
            } else if (colIdx.diff === -1 && (h.includes('差枚') || h.includes('差玉'))) {
                colIdx.diff = idx;
            } else if (colIdx.games === -1 && (h.includes('G数') || h.includes('Ｇ数') || h.includes('回転'))) {
                colIdx.games = idx;
            } else if (!isRateCol && colIdx.bb === -1 && (h === 'BB' || h === 'BIG' || h === 'BB回数')) {
                colIdx.bb = idx;
            } else if (!isRateCol && colIdx.rb === -1 && (h === 'RB' || h === 'REG' || h === 'RB回数')) {
                colIdx.rb = idx;
            }
        });

        if (colIdx.unitNumber === -1 || colIdx.diff === -1) return;

        // 機種列がない場合は直前の見出しテキストを機種名として利用
        let fallbackMachine = '';
        if (colIdx.machine === -1) {
            const prevHeading = $table.prevAll('h2, h3, h4, .kishu_title, p').first().text().trim();
            fallbackMachine = prevHeading.replace(/\(.*?\)|（.*?）|【.*?】/g, '').trim();
        }

        for (let r = 1; r < rows.length; r++) {
            const cells = $(rows[r]).find('td, th').map((__, el) => $(el).text().trim()).get();
            if (cells.length <= Math.max(colIdx.unitNumber, colIdx.diff)) continue;

            const rawUnit = String(cells[colIdx.unitNumber] || '').trim();
            // 合計・平均・台数サマリー行（例: "平均", "合計", "30台"）を除外（※"101番台"は許可）
            if (!rawUnit || /平均|合計|総計|^計$|\d+\s*台$/.test(rawUnit)) continue;
            const unitMatch = rawUnit.match(/^\D*(\d+)\D*$/);
            if (!unitMatch) continue;
            const unitNumber = String(parseInt(unitMatch[1], 10));

            const machineName = colIdx.machine !== -1
                ? cells[colIdx.machine].trim()
                : fallbackMachine;
            if (!machineName || /平均|合計|総計/.test(machineName)) continue;

            const diff = parseIntSafe(cells[colIdx.diff]);
            const games = colIdx.games !== -1 ? parseIntSafe(cells[colIdx.games]) : 0;
            const bb = colIdx.bb !== -1 ? parseBonusCount(cells[colIdx.bb]) : null;
            const rb = colIdx.rb !== -1 ? parseBonusCount(cells[colIdx.rb]) : null;

            // 重複台番はフィールドごとに情報量が多い方をマージ（BB/RB消失を防止）
            const existing = unitsMap.get(unitNumber);
            if (!existing) {
                unitsMap.set(unitNumber, {
                    unitNumber,
                    machineName,
                    diff,
                    games,
                    bb,
                    rb
                });
            } else {
                unitsMap.set(unitNumber, {
                    unitNumber,
                    machineName: machineName.length >= existing.machineName.length ? machineName : existing.machineName,
                    diff: games >= existing.games ? diff : existing.diff,
                    games: Math.max(games, existing.games),
                    bb: bb !== null ? (existing.bb !== null ? Math.max(bb, existing.bb) : bb) : existing.bb,
                    rb: rb !== null ? (existing.rb !== null ? Math.max(rb, existing.rb) : rb) : existing.rb
                });
            }
        }
    });

    return {
        date: pageDate,
        units: Array.from(unitsMap.values())
    };
}

const isDayPageUrl = url => /min-repo\.com\/\d{4,}\/?(\?.*)?$/.test(url);

/** 一覧ページの HTML。普通の fetch で中身が無ければブラウザで開く。 */
async function fetchListHtml(url) {
    try {
        const html = await fetchHtml(url, { diagnose: true });
        if (html.length >= MIN_HTML && html.includes('table_wrap')) return html;
        const snippet = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
        console.warn(`[minrepo] 一覧ページが普通の取得では空でした（${html.length}文字 / 本文="${snippet}"）。ブラウザで開きます: ${url}`);
    } catch (err) {
        if (!isValidMinrepoUrl(url)) throw err;
        console.warn(`[minrepo] 一覧ページの取得に失敗。ブラウザで開きます: ${url} ${err.message}`);
    }
    return withBrowser(tab => tab.get(url));
}

/** 店舗タグページの日付一覧 → [{ date, url, title }]。表が見つからなければページ内のリンクから探す */
function parseDateRows(html, baseUrl) {
    const $ = cheerio.load(html);
    const out = [];
    const take = (el, containerText) => {
        const href = $(el).attr('href');
        if (!href) return;
        let url;
        try { url = new URL(href, baseUrl).toString(); } catch { return; }
        if (!isValidMinrepoUrl(url) || !isDayPageUrl(url)) return;
        const title = $(el).text().trim();
        const date = extractDateString(title) || (containerText ? extractDateString(containerText) : null);
        if (date) out.push({ date, url, title: title || date });
    };
    $('.table_wrap tr').each((_, tr) => {
        const a = $(tr).find('td a[href]').first();
        if (a.length) take(a);
    });
    if (out.length === 0) {
        $('a[href]').each((_, el) => take(el, $(el).closest('tr, li, article').text().trim()));
    }
    return out;
}

/**
 * ホールURL（タグ一覧ページ or 個別記事URL）から日別レポート記事一覧を取得する（新しい順）
 */
async function fetchHallArticleList(hallUrl, limit = 14) {
    if (!isValidMinrepoUrl(hallUrl)) {
        throw new Error('許可されていないURLです（min-repo.com のみ対応）。');
    }
    if (isCacheOnly()) {
        // 取得済みの日だけを一覧にする
        return (await db.getCachedArticles(hallUrl))
            .slice(0, limit)
            .map(a => ({ date: a.date, url: a.url, title: a.date }));
    }
    if (isDayPageUrl(hallUrl)) {
        // 日付ページそのものが登録されている
        const url = hallUrl.split('?')[0];
        const html = await withBrowser(tab => tab.get(url));
        const title = cheerio.load(html)('h1').first().text().trim() || 'レポート';
        return [{ date: extractDateString(title) || getJstNowParts().dateStr, url, title }];
    }

    const byDate = new Map();
    let html = await fetchListHtml(hallUrl);
    const pages = listPageUrls(html, hallUrl).filter(isValidMinrepoUrl).slice(0, MAX_LIST_PAGES);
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
    if (!isValidMinrepoUrl(dayUrl)) {
        throw new Error('許可されていないURLです（min-repo.com のみ対応）。');
    }
    const base = dayUrl.split('?')[0];
    return withBrowser(async tab => {
        const dayHtml = await tab.get(base);
        const links = findKishuLinks(dayHtml, base).filter(l => isValidMinrepoUrl(l.url));

        // 全台
        let units = [];
        try {
            const allHtml = await tab.get(`${base}?kishu=all`, { referer: base, wantTable: true });
            units = parseAllMachinesPage(allHtml).map(u => ({ ...u, bb: null, rb: null }));
            links.push(...findKishuLinks(allHtml, base).filter(l => isValidMinrepoUrl(l.url)));
        } catch (err) {
            console.warn(`[minrepo] 全台ページを読めませんでした: ${base} ${err.message}`);
        }
        if (units.length === 0) {
            // 日付ページの表（バラエティ表など）だけでも
            units = parseArticleUnits(dayHtml).units.map(u => ({ ...u }));
        }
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
            bb: u.bb ?? null,
            rb: u.rb ?? null,
            ...(u.diff === null ? { diffMissing: true } : {}),
            v: CACHE_VERSION
        })).sort((a, b) => Number(a.unitNumber) - Number(b.unitNumber));

        const missing = result.filter(u => u.diffMissing).length;
        console.log(`[minrepo] ${base}: ${result.length}台（BB・RB ${detailNames.length}機種` +
            `${recovered ? ` / 隠れた差枚 ${recovered}台を補完` : ''}${missing ? ` / 差枚不明 ${missing}台` : ''}）`);
        return result;
    });
}

/** 今の読み方で保存したキャッシュか（古い形式は取り直す） */
const isFreshCache = c => Boolean(c && Array.isArray(c.units_json) && c.units_json.length > 0
    && c.units_json[0].v === CACHE_VERSION);

/**
 * 指定ホール・指定日の全台データを取得する（DBキャッシュ優先）
 */
async function getHallUnitsForDate(hallUrl, targetDate, articleUrl = null, preloadedUnits = null) {
    const cached = await db.getDailyCache(hallUrl, targetDate);
    if (isFreshCache(cached) || (isCacheOnly() && cached && Array.isArray(cached.units_json))) {
        return {
            date: targetDate,
            articleUrl: cached.article_url,
            units: cached.units_json,
            fromCache: true
        };
    }
    if (isCacheOnly()) {
        // まだ取得されていない日（取得は Oracle Cloud 側の scripts/collect.js が毎時行う）
        return { date: targetDate, articleUrl: articleUrl || null, units: [], fromCache: false, notCollected: true };
    }

    if (preloadedUnits && preloadedUnits.length > 0 && preloadedUnits[0].v === CACHE_VERSION) {
        await db.saveDailyCache(hallUrl, targetDate, articleUrl || hallUrl, preloadedUnits);
        return { date: targetDate, articleUrl: articleUrl || hallUrl, units: preloadedUnits, fromCache: false };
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

    return {
        date: targetDate,
        articleUrl: resolvedUrl,
        units,
        fromCache: false
    };
}

/**
 * 直近 N 日分の全台データをまとめて取得する
 */
async function getRecentHallData(hallUrl, days = 3) {
    const articles = await fetchHallArticleList(hallUrl, Math.max(days, 7));
    const targetArticles = articles.slice(0, days);
    const results = [];

    for (let i = 0; i < targetArticles.length; i++) {
        const art = targetArticles[i];
        const data = await getHallUnitsForDate(hallUrl, art.date, art.url, art.preloadedUnits || null);
        results.push(data);
        if (!data.fromCache && i < targetArticles.length - 1) {
            await sleep(REQUEST_INTERVAL_MS);
        }
    }

    return results;
}

/**
 * 指定期間（startDate〜endDate、YYYY-MM-DD）のみんレポ記事を一括取得・DBキャッシュ保存する
 * 先にDBキャッシュを確認し、未キャッシュ分のみみんレポ一覧から補完（障害時もキャッシュ分は返却）
 */
async function collectHallDataByDateRange(hallUrl, startDate, endDate, maxDays = 14) {
    const sDate = startDate <= endDate ? startDate : endDate;
    const eDate = startDate <= endDate ? endDate : startDate;

    // 1. 期間内のDBキャッシュ済み日付を先に確認
    const cachedDates = (await db.getCachedDates(hallUrl))
        .filter(d => d >= sDate && d <= eDate);

    // 2. みんレポ一覧から期間内記事を取得（一時障害時はキャッシュのみへフォールバック）
    let liveArticles = [];
    try {
        liveArticles = (await fetchHallArticleList(hallUrl, 60))
            .filter(a => a.date >= sDate && a.date <= eDate);
    } catch (err) {
        console.warn('[collectHallDataByDateRange fallback to cache]', err.message);
    }

    // キャッシュ済み日付とライブ記事を日付キーで統合
    const dateEntryMap = new Map();
    for (const d of cachedDates) {
        dateEntryMap.set(d, { date: d, url: null, preloadedUnits: null });
    }
    for (const a of liveArticles) {
        dateEntryMap.set(a.date, { date: a.date, url: a.url, preloadedUnits: a.preloadedUnits || null });
    }

    const allMatched = Array.from(dateEntryMap.values()).sort((a, b) => b.date.localeCompare(a.date));
    const totalMatchedInRange = allMatched.length;
    const truncated = totalMatchedInRange > maxDays;
    const targetEntries = allMatched.slice(0, maxDays);

    const results = [];
    let fetchedNewCount = 0;
    let cachedCount = 0;

    for (let i = 0; i < targetEntries.length; i++) {
        const entry = targetEntries[i];
        const data = await getHallUnitsForDate(hallUrl, entry.date, entry.url, entry.preloadedUnits);
        results.push(data);
        if (data.fromCache) {
            cachedCount++;
        } else if (data.units && data.units.length > 0) {
            fetchedNewCount++;
            if (i < targetEntries.length - 1) {
                await sleep(REQUEST_INTERVAL_MS);
            }
        }
    }

    return {
        startDate: sDate,
        endDate: eDate,
        matchedCount: targetEntries.length,
        totalMatchedInRange,
        truncated,
        fetchedNewCount,
        cachedCount,
        dailyList: results
    };
}

/**
 * 起動時の接続確認（ログに出すだけ）。Render などのサーバーからみんレポが読めるかを調べる。
 * MINREPO_PROBE_ON_START=0 で行わない。
 */
async function probeMinrepo(url = 'https://min-repo.com/') {
    if (isCacheOnly()) {
        console.log('[minrepo] 取得モード: cache（みんレポには行かず、データベースの分だけで答えます。取得は scripts/collect.js）');
        return;
    }
    try {
        const t = Date.now();
        const html = await fetchHtml(url, { diagnose: true });
        const $ = cheerio.load(html);
        console.log(`[minrepo-probe] 普通の取得: ${html.length}文字 title="${$('title').text().trim().slice(0, 60)}" (${Date.now() - t}ms)`);
    } catch (err) {
        console.warn(`[minrepo-probe] 普通の取得に失敗: ${err.message}`);
    }
    try {
        const html = await withBrowser(tab => tab.get(url, { retries: 0 }));
        console.log(`[minrepo-probe] ブラウザ: ${html.length}文字 title="${cheerio.load(html)('title').text().trim().slice(0, 60)}"`);
    } catch (err) {
        console.warn(`[minrepo-probe] ブラウザで失敗: ${err.message}`);
    }
}

module.exports = {
    FETCH_MODE,
    isCacheOnly,
    probeMinrepo,
    extractDateString,
    parseArticleUnits,
    fetchHallArticleList,
    getHallUnitsForDate,
    getRecentHallData,
    collectHallDataByDateRange,
    scrapeDayUnits,
    isFreshCache,
    CACHE_VERSION
};
