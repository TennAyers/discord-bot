const cheerio = require('cheerio');
const db = require('../db');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const REQUEST_INTERVAL_MS = 800;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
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

/**
 * URLからHTMLを取得する
 */
async function fetchHtml(url) {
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
        throw new Error(`HTTP ${res.status} (${url})`);
    }
    return await res.text();
}

/**
 * みんレポの日別レポート記事HTMLから全台データ（台番・機種名・差枚・G数・BB・RB）を抽出する
 */
function parseArticleUnits(html) {
    const $ = cheerio.load(html);
    const unitsMap = new Map();

    // 記事タイトル等から日付も取得
    const titleText = $('h1').first().text().trim() || $('title').text().trim();
    const pageDate = extractDateString(titleText);

    $('table').each((_, table) => {
        const $table = $(table);
        const rows = $table.find('tr');
        if (rows.length < 2) return;

        // ヘッダー行からカラム位置を動的特定
        const headerCells = $(rows[0]).find('th, td').map((__, el) => $(el).text().trim()).get();
        const colIdx = {
            machine: -1,
            unitNumber: -1,
            diff: -1,
            games: -1,
            bb: -1,
            rb: -1
        };

        headerCells.forEach((h, idx) => {
            if (h.includes('機種')) colIdx.machine = idx;
            else if (h.includes('台番')) colIdx.unitNumber = idx;
            else if (h.includes('差枚') || h.includes('差玉')) colIdx.diff = idx;
            else if (h.includes('G数') || h.includes('Ｇ数') || h.includes('回転')) colIdx.games = idx;
            else if (h === 'BB' || h === 'BIG' || h.includes('BB')) colIdx.bb = idx;
            else if (h === 'RB' || h === 'REG' || h.includes('RB')) colIdx.rb = idx;
        });

        // 台番と差枚がないテーブルは対象外（サマリー表など）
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

            const rawUnit = cells[colIdx.unitNumber];
            const unitMatch = String(rawUnit).match(/\d+/);
            if (!unitMatch) continue;
            const unitNumber = String(parseInt(unitMatch[0], 10));

            const machineName = colIdx.machine !== -1
                ? cells[colIdx.machine].trim()
                : fallbackMachine;
            if (!machineName || machineName === '平均' || machineName === '合計') continue;

            const diff = parseIntSafe(cells[colIdx.diff]);
            const games = colIdx.games !== -1 ? parseIntSafe(cells[colIdx.games]) : 0;
            const bb = colIdx.bb !== -1 ? parseIntSafe(cells[colIdx.bb]) : 0;
            const rb = colIdx.rb !== -1 ? parseIntSafe(cells[colIdx.rb]) : 0;

            // 全台テーブルと機種別テーブルで同じ台番が重複した場合は情報量が多い方を優先
            const existing = unitsMap.get(unitNumber);
            if (!existing || (games > existing.games) || (bb + rb > existing.bb + existing.rb)) {
                unitsMap.set(unitNumber, {
                    unitNumber,
                    machineName,
                    diff,
                    games,
                    bb,
                    rb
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
        const dateStr = directParsed.date || new Date().toISOString().slice(0, 10);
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

        // みんレポの個別記事は /123456/ のような数値パスが多い
        let fullUrl = href;
        try {
            fullUrl = new URL(href, hallUrl).toString();
        } catch {
            return;
        }
        if (!fullUrl.includes('min-repo.com')) return;
        if (!/\/\d{4,}\/?(\?.*)?$/.test(fullUrl)) return;

        // リンクテキストまたは親要素テキストから日付を抽出
        const parentText = $(el).closest('tr, li, article, div').text().trim();
        const dateStr = extractDateString(text) || extractDateString(parentText);
        if (!dateStr || seenDates.has(dateStr)) return;

        seenDates.add(dateStr);
        articles.push({
            date: dateStr,
            url: fullUrl,
            title: text || dateStr
        });
    });

    // 日付降順でソートして上限件数を返す
    articles.sort((a, b) => b.date.localeCompare(a.date));
    return articles.slice(0, limit);
}

/**
 * 指定ホール・指定日の全台データを取得する（DBキャッシュ優先）
 */
async function getHallUnitsForDate(hallUrl, targetDate, articleUrl = null, preloadedUnits = null) {
    // キャッシュ確認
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
        // キャッシュヒットしなかった場合のみ礼儀としてウェイトを入れる
        if (!data.fromCache && i < targetArticles.length - 1) {
            await sleep(REQUEST_INTERVAL_MS);
        }
    }

    return results;
}

module.exports = {
    extractDateString,
    parseArticleUnits,
    fetchHallArticleList,
    getHallUnitsForDate,
    getRecentHallData
};
