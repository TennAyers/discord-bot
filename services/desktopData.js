/**
 * デスクトップ版から送られた台データ（CSV / JSON）を読み、ボットの日別データに足す。
 *
 * 受け付ける形（列名・キーはどちらでも可）
 *   日付(date) / 台番号(unitNumber) / 機種名(machineName) / 差枚数(diff) / G数・回転数(games) / BB回数(bb) / RB回数(rb)
 *   - CSV: 1 行目が見出し。デスクトップ版の *_all_machines.csv・*_all_data.csv がそのまま使える
 *   - JSON: 上の項目を持つ行の配列、または { "dates": { "YYYY-MM-DD": [行, ...] } }
 *   - 日付は YYYY-MM-DD / YYYY/M/D / M/D（年なしは今日から見て過去の日付になる年）
 *
 * 足し方（すでにある分は書き換えない）
 *   - ボットにまだ無い日 … 送られた台をそのまま入れる。みんレポから取り直せるよう「取得済み」の印は付けない
 *     （Oracle の取得が次にその日を取りに行き、みんレポの全台データで置き換わる）
 *   - ボットにある日 … 無い台を足し、空の BB・RB・G数だけを埋める。差枚・機種名は変えない
 *
 * 外から来たデータなので、値はすべて形と範囲を確かめ、合わない行は捨てる。
 */
const db = require('../db');

const MAX_ROWS = 200000;
const MAX_DATES = 800;
const OLDEST_DAYS = 3 * 366;

const COLS = {
    date: ['日付', 'date'],
    unitNumber: ['台番号', '台番', 'unitnumber', 'unit'],
    machineName: ['機種名', '機種', 'machinename', 'machine'],
    diff: ['差枚数', '差枚', 'diff'],
    games: ['g数', '回転数', 'games'],
    bb: ['bb回数', 'bb'],
    rb: ['rb回数', 'rb']
};
const norm = s => String(s ?? '').normalize('NFKC').trim().toLowerCase();

/** RFC 4180 の CSV を行の配列（文字列の配列）にする */
function parseCsv(text) {
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
            } else field += c;
        } else if (c === '"') q = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            row.push(field); rows.push(row); row = []; field = '';
            if (rows.length > MAX_ROWS + 1) throw new Error(`行が多すぎます（${MAX_ROWS}行まで）`);
        } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim() !== ''));
}

function pick(obj, names) {
    for (const [k, v] of Object.entries(obj)) if (names.includes(norm(k))) return v;
    return undefined;
}

function toInt(v, min, max) {
    if (v === undefined || v === null) return null;
    const s = String(v).replace(/[,\s枚G]/gi, '');
    if (s === '' || s === '-') return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return undefined;          // 数字でない → 行ごと捨てる
    const r = Math.round(n);
    return r < min || r > max ? undefined : r;
}

function jstToday() {
    return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
}

function toIsoDate(v, today) {
    const s = norm(v);
    let y, m, d;
    let mt = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (mt) [, y, m, d] = mt.map(Number);
    else if ((mt = s.match(/^(\d{1,2})\/(\d{1,2})$/))) {
        [, m, d] = mt.map(Number);
        y = Number(today.slice(0, 4));
        if (`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` > today) y--;
    } else return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    const iso = dt.toISOString().slice(0, 10);
    const oldest = new Date(Date.parse(today) - OLDEST_DAYS * 86400e3).toISOString().slice(0, 10);
    return iso > today || iso < oldest ? null : iso;
}

/** 1 行（オブジェクト）を台データにする。使えなければ null */
function toUnit(row, today, fallbackDate) {
    const date = fallbackDate || toIsoDate(pick(row, COLS.date), today);
    const unitNumber = String(pick(row, COLS.unitNumber) ?? '').normalize('NFKC').trim();
    const machineName = String(pick(row, COLS.machineName) ?? '')
        .replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 80);
    if (!date || !/^\d{1,5}$/.test(unitNumber) || !machineName) return null;
    const diff = toInt(pick(row, COLS.diff), -100000, 100000);
    const games = toInt(pick(row, COLS.games), 0, 100000);
    const bb = toInt(pick(row, COLS.bb), 0, 3000);
    const rb = toInt(pick(row, COLS.rb), 0, 3000);
    if ([diff, games, bb, rb].includes(undefined)) return null;
    return {
        date,
        unit: {
            unitNumber: String(parseInt(unitNumber, 10)),
            machineName,
            diff,
            games: games ?? 0,
            bb,
            rb,
            ...(diff === null ? { diffMissing: true } : {}),
            src: 'desktop'
        }
    };
}

/** ファイルの中身を { 日付: Map(台番号 → 台) } にする */
function parseUpload(filename, content) {
    const today = jstToday();
    const byDate = new Map();
    let total = 0, bad = 0;
    const add = (r) => {
        total++;
        if (!r) { bad++; return; }
        if (!byDate.has(r.date)) {
            if (byDate.size >= MAX_DATES) throw new Error(`日付が多すぎます（${MAX_DATES}日分まで）`);
            byDate.set(r.date, new Map());
        }
        const m = byDate.get(r.date);
        const prev = m.get(r.unit.unitNumber);
        // 同じファイルに同じ台が 2 回あれば、空でない値を合わせる
        m.set(r.unit.unitNumber, prev ? fillBlanks(prev, r.unit) : r.unit);
    };

    const text = String(content || '').replace(/^﻿/, '');
    if (/\.json$/i.test(filename)) {
        let data;
        try { data = JSON.parse(text); } catch { throw new Error('JSON として読めません'); }
        if (Array.isArray(data)) {
            if (data.length > MAX_ROWS) throw new Error(`行が多すぎます（${MAX_ROWS}行まで）`);
            data.forEach(row => add(row && typeof row === 'object' ? toUnit(row, today) : null));
        } else if (data && typeof data.dates === 'object' && data.dates) {
            for (const [d, rows] of Object.entries(data.dates)) {
                const iso = toIsoDate(d, today);
                if (!Array.isArray(rows)) continue;
                if (rows.length > MAX_ROWS) throw new Error(`行が多すぎます（${MAX_ROWS}行まで）`);
                rows.forEach(row => add(iso && row && typeof row === 'object' ? toUnit(row, today, iso) : null));
            }
        } else {
            throw new Error('JSON の形が違います（行の配列か { "dates": { ... } }）');
        }
    } else if (/\.csv$/i.test(filename)) {
        const rows = parseCsv(text);
        if (rows.length < 2) throw new Error('CSV に行がありません');
        const head = rows[0];
        rows.slice(1).forEach(r => add(toUnit(Object.fromEntries(head.map((h, i) => [h, r[i]])), today)));
    } else {
        throw new Error('CSV か JSON のファイルだけ送れます');
    }
    if (byDate.size === 0) throw new Error('使える行がありませんでした（日付・台番号・機種名の列を確かめてください）');
    return { byDate, total, bad };
}

function fillBlanks(base, extra) {
    const out = { ...base };
    for (const k of ['bb', 'rb']) if (out[k] === null || out[k] === undefined) out[k] = extra[k] ?? null;
    if (!out.games && extra.games) out.games = extra.games;
    if (out.diff === null && extra.diff !== null && extra.machineName === out.machineName) {
        out.diff = extra.diff;
        delete out.diffMissing;
    }
    return out;
}

/** 読んだデータをボットの日別データに足す（すでにある値は書き換えない） */
async function mergeIntoCache(hallUrl, byDate) {
    let newDates = 0, addedUnits = 0, filledUnits = 0, unchangedDates = 0;
    for (const [date, units] of [...byDate.entries()].sort()) {
        const cached = await db.getDailyCache(hallUrl, date);
        const list = Array.isArray(cached?.units_json) ? cached.units_json : null;
        if (!list || list.length === 0) {
            const arr = [...units.values()].sort((a, b) => Number(a.unitNumber) - Number(b.unitNumber));
            await db.saveDailyCache(hallUrl, date, cached?.article_url || hallUrl, arr);
            newDates++;
            addedUnits += arr.length;
            continue;
        }
        let changed = false;
        const have = new Map(list.map(u => [String(u.unitNumber), u]));
        const merged = list.map(u => {
            const up = units.get(String(u.unitNumber));
            if (!up || up.machineName !== u.machineName) return u;
            const f = fillBlanks(u, up);
            if (JSON.stringify(f) !== JSON.stringify(u)) { changed = true; filledUnits++; }
            return f;
        });
        for (const [num, u] of units) {
            if (have.has(num)) continue;
            // みんレポから取った日（取得済みの印つき）に足す台は、取り直しで消えないよう同じ印を付ける
            merged.push(list[0]?.v !== undefined ? { ...u, v: list[0].v } : u);
            addedUnits++;
            changed = true;
        }
        if (changed) {
            merged.sort((a, b) => Number(a.unitNumber) - Number(b.unitNumber));
            await db.saveDailyCache(hallUrl, date, cached.article_url, merged);
        } else unchangedDates++;
    }
    return { newDates, addedUnits, filledUnits, unchangedDates };
}

const EXPORT_MAX_DAYS = 31;

/**
 * デスクトップ版へ返す日別の差枚データ（from〜to, YYYY-MM-DD, 最大 31 日）。
 * 返すのは表の値だけ: { 'YYYY-MM-DD': [{ n: 台番号, m: 機種名, d: 差枚|null, g: G数, bb, rb }, ...] }
 */
async function exportRange(hallUrl, from, to) {
    const a = new Date(`${from}T00:00:00Z`), b = new Date(`${to}T00:00:00Z`);
    if (!(a <= b)) throw new Error('期間の指定が正しくありません');
    if ((b - a) / 86400000 + 1 > EXPORT_MAX_DAYS) throw new Error(`期間は ${EXPORT_MAX_DAYS} 日以内にしてください`);
    const want = new Set((await db.getCachedDates(hallUrl)).filter(d => d >= from && d <= to));
    const out = {};
    for (const date of [...want].sort()) {
        const cached = await db.getDailyCache(hallUrl, date);
        const list = Array.isArray(cached?.units_json) ? cached.units_json : [];
        const units = list.map(u => ({
            n: String(u.unitNumber ?? ''),
            m: String(u.machineName ?? '').slice(0, 80),
            d: Number.isFinite(u.diff) && !u.diffMissing ? u.diff : null,
            g: Number.isFinite(u.games) ? u.games : null,
            bb: Number.isFinite(u.bb) ? u.bb : null,
            rb: Number.isFinite(u.rb) ? u.rb : null
        })).filter(u => /^\d{1,5}$/.test(u.n) && u.m);
        if (units.length) out[date] = units;
    }
    return out;
}

module.exports = { parseUpload, mergeIntoCache, parseCsv, toIsoDate, exportRange, EXPORT_MAX_DAYS };
