const cheerio = require('cheerio');
const db = require('../db');
const { isValidMinrepoUrl } = require('../utils/urlValidator');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const REQUEST_INTERVAL_MS = 800;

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
 * URLからHTMLを取得する（SSRF防止のため必ずみんレポドメインを検証）
 */
async function fetchHtml(url) {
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

/**
 * ホールURL（タグ一覧ページ or 個別記事URL）から日別レポート記事一覧を取得する
 */
async function fetchHallArticleList(hallUrl, limit = 14) {
    const html = await fetchHtml(hallUrl);
    const $ = cheerio.load(html);
    const articles = [];
    const seenDates = new Set();

    // 1. まず個別レポートページそのものかチェック
    const directParsed = parseArticleUnits(html);
    if (directParsed.units.length >= 5) {
        const dateStr = directParsed.date || getJstNowParts().dateStr;
        return [{
            date: dateStr,
            url: hallUrl,
            title: $('h1').first().text().trim() || 'レポート',
            preloadedUnits: directParsed.units
        }];
    }

    // 2. タグ・ホール一覧ページから個別記事へのリンクを抽出
    $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        const text = $(el).text().trim();
        if (!href) return;

        let fullUrl = href;
        try {
            fullUrl = new URL(href, hallUrl).toString();
        } catch {
            return;
        }
        if (!isValidMinrepoUrl(fullUrl)) return;
        if (!/\/\d{4,}\/?(\?.*)?$/.test(fullUrl)) return;

        // 広すぎるdivを避け、リンク自身→tr/li/article の順で日付を抽出
        const containerText = $(el).closest('tr, li, article').text().trim();
        const dateStr = extractDateString(text) || extractDateString(containerText);
        if (!dateStr || seenDates.has(dateStr)) return;

        seenDates.add(dateStr);
        articles.push({
            date: dateStr,
            url: fullUrl,
            title: text || dateStr
        });
    });

    articles.sort((a, b) => b.date.localeCompare(a.date));
    return articles.slice(0, limit);
}

/**
 * 指定ホール・指定日の全台データを取得する（DBキャッシュ優先）
 */
async function getHallUnitsForDate(hallUrl, targetDate, articleUrl = null, preloadedUnits = null) {
    const cached = await db.getDailyCache(hallUrl, targetDate);
    if (cached && Array.isArray(cached.units_json) && cached.units_json.length > 0) {
        return {
            date: targetDate,
            articleUrl: cached.article_url,
            units: cached.units_json,
            fromCache: true
        };
    }

    if (preloadedUnits && preloadedUnits.length > 0) {
        await db.saveDailyCache(hallUrl, targetDate, articleUrl || hallUrl, preloadedUnits);
        return {
            date: targetDate,
            articleUrl: articleUrl || hallUrl,
            units: preloadedUnits,
            fromCache: false
        };
    }

    let resolvedUrl = articleUrl;
    if (!resolvedUrl) {
        const list = await fetchHallArticleList(hallUrl, 31);
        const found = list.find(a => a.date === targetDate);
        if (!found) {
            return { date: targetDate, articleUrl: null, units: [], fromCache: false };
        }
        if (found.preloadedUnits) {
            await db.saveDailyCache(hallUrl, targetDate, found.url, found.preloadedUnits);
            return { date: targetDate, articleUrl: found.url, units: found.preloadedUnits, fromCache: false };
        }
        resolvedUrl = found.url;
    }

    const html = await fetchHtml(resolvedUrl);
    const parsed = parseArticleUnits(html);
    if (parsed.units.length > 0) {
        await db.saveDailyCache(hallUrl, targetDate, resolvedUrl, parsed.units);
    }

    return {
        date: targetDate,
        articleUrl: resolvedUrl,
        units: parsed.units,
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

module.exports = {
    extractDateString,
    parseArticleUnits,
    fetchHallArticleList,
    getHallUnitsForDate,
    getRecentHallData,
    collectHallDataByDateRange
};
