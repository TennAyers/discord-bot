/**
 * みんレポのページ（HTML）から表を読み取る。minrepo_scraper（Python 版）の読み方を移したもの。
 *   - 列は位置ではなく見出し（台番・差枚・G数 …）で探す
 *   - 差枚が「-」で隠されている台（大きく負けた台など）は、
 *     機種ページの台ごとのスランプ一覧（ul.slump_list の小さな表）→ グラフ（Chart.js）のデータ の順に探して補う
 */
const cheerio = require('cheerio');

const DASHES = /[‐‑‒–—―−－\-_〜～~]/g;

/** 機種名の表記ゆれをそろえる（全角半角・ハイフン類・空白・大文字小文字）。 */
function normalizeName(s) {
    if (!s) return '';
    let t = String(s);
    try { t = decodeURIComponent(t); } catch { /* そのまま */ }
    return t.normalize('NFKC').replace(DASHES, '').replace(/\s+/g, '').toLowerCase();
}

/** "+1,234" "▲500" "-" → 数値。読めなければ null（0 にはしない）。 */
function toInt(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim()
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
        .replace(/[,，+＋]/g, '')
        .replace(/[▲▼−－ー―]/g, '-');
    const m = s.match(/^-?\d+(\.\d+)?/);
    return m ? Math.trunc(Number(m[0])) : null;
}

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const isEmpty = v => v === undefined || v === null || v === '' || v === '-';

function tablesWith($, required) {
    const out = [];
    $('table').each((_, t) => {
        const rows = $(t).find('tr').toArray();
        if (rows.length < 2) return;
        const hdrs = $(rows[0]).find('th, td').toArray().map(c => clean($(c).text()));
        if (required.every(h => hdrs.includes(h))) out.push({ hdrs, rows: rows.slice(1) });
    });
    return out;
}

function cellGetter($, tr, hdrs, names) {
    const cells = $(tr).find('td, th').toArray().map(c => clean($(c).text()));
    const idx = {};
    for (const n of names) if (hdrs.includes(n)) idx[n] = hdrs.indexOf(n);
    return n => (n in idx && idx[n] < cells.length && !isEmpty(cells[idx[n]])) ? cells[idx[n]] : '';
}

/** 機種ページの 台番 → 差枚（隠れた差枚を補うため）。スランプ一覧を優先し、無ければグラフの最後の値。 */
function recoverSamaiMap($) {
    const slump = {};
    const chart = {};
    const scripts = $('script').toArray().map(s => $(s).html() || '');
    $('ul.slump_list li').each((_, li) => {
        const a = $(li).find("a[href*='num=']").first();
        const dai = clean(a.text());
        if (!dai) return;
        const v = clean($(li).find('td.samai_cell').first().text());
        if (!isEmpty(v)) slump[dai] = v;
        const cid = $(li).find('canvas').attr('id');
        if (cid) {
            for (const txt of scripts) {
                if (!txt.includes(cid)) continue;
                const m = txt.match(/data:\s*\[([\s\S]*?)\]/);
                if (m) {
                    const nums = m[1].split(',').map(x => x.trim()).filter(Boolean);
                    if (nums.length) { chart[dai] = nums[nums.length - 1]; break; }
                }
            }
        }
    });
    return { ...chart, ...slump };
}

/**
 * 機種ページ（?kishu=機種名）の表 → [{ unitNumber, diff, games, bb, rb, diffRecovered }]
 * diff は隠れていて補えなかったとき null。
 */
function parseKishuPage(html) {
    const $ = cheerio.load(html);
    let recovered = null;
    for (const { hdrs, rows } of tablesWith($, ['台番', '差枚', 'BB', 'RB'])) {
        const out = [];
        for (const tr of rows) {
            if ($(tr).hasClass('avg_row')) continue;
            const get = cellGetter($, tr, hdrs, ['台番', '差枚', 'G数', 'BB', 'RB']);
            const dai = get('台番');
            if (!/^\d+$/.test(dai)) continue;
            let samai = get('差枚');
            let diffRecovered = false;
            if (!samai) {
                recovered = recovered || recoverSamaiMap($);
                if (recovered[dai] !== undefined) { samai = recovered[dai]; diffRecovered = true; }
            }
            out.push({
                unitNumber: String(parseInt(dai, 10)),
                diff: toInt(samai),
                games: toInt(get('G数')),
                bb: toInt(get('BB')),
                rb: toInt(get('RB')),
                diffRecovered
            });
        }
        if (out.length) return out;
    }
    return [];
}

/**
 * 全台ページ（?kishu=all）や日付ページのバラエティ表（機種, 台番, 差枚, G数）
 * → [{ unitNumber, machineName, diff, games }]
 */
function parseAllMachinesPage(html) {
    const $ = cheerio.load(html);
    const out = [];
    const seen = new Set();
    let recovered = null;
    for (const { hdrs, rows } of tablesWith($, ['機種', '台番', '差枚'])) {
        for (const tr of rows) {
            const get = cellGetter($, tr, hdrs, ['機種', '台番', '差枚', 'G数']);
            const dai = get('台番');
            if (!/^\d+$/.test(dai)) continue;
            const unitNumber = String(parseInt(dai, 10));
            if (seen.has(unitNumber)) continue;
            seen.add(unitNumber);
            let samai = get('差枚');
            if (!samai) {
                recovered = recovered || recoverSamaiMap($);
                samai = recovered[dai] || '';
            }
            out.push({ unitNumber, machineName: get('機種'), diff: toInt(samai), games: toInt(get('G数')) });
        }
    }
    return out;
}

/** ページ内の機種ページへのリンク → [{ name, href, url }]（全台・ランキング・地方は除く） */
function findKishuLinks(html, baseUrl) {
    const $ = cheerio.load(html);
    const out = [];
    const seen = new Set();
    $("a[href*='kishu=']").each((_, a) => {
        const href = $(a).attr('href') || '';
        if (/kishu=all|ranking|chihou=/.test(href)) return;
        let url;
        try { url = new URL(href, baseUrl).toString(); } catch { return; }
        let name = clean($(a).text());
        if (!name) {
            try { name = new URL(url).searchParams.get('kishu') || ''; } catch { /* そのまま */ }
        }
        if (!name || seen.has(url)) return;
        seen.add(url);
        out.push({ name, href, url });
    });
    return out;
}

/** 店舗タグページの 2 ページ目以降の URL（番号順）。 */
function listPageUrls(html, listUrl) {
    const $ = cheerio.load(html);
    const found = new Map();
    let template = null;
    $('a[href]').each((_, a) => {
        const href = $(a).attr('href');
        const m = href && href.match(/\/page\/(\d+)\//);
        if (!m) return;
        let u;
        try { u = new URL(href, listUrl).toString(); } catch { return; }
        found.set(Number(m[1]), u);
        template = template || u.replace(/\/page\/\d+\/?/, '/page/{}/');
    });
    if (!found.size) return [];
    const max = Math.max(...found.keys());
    const urls = [];
    for (let n = 2; n <= max; n++) urls.push(found.get(n) || template.replace('{}', n));
    return urls;
}

module.exports = {
    normalizeName,
    toInt,
    parseKishuPage,
    parseAllMachinesPage,
    findKishuLinks,
    listPageUrls,
    recoverSamaiMap
};
