/**
 * フロアマップの台の配置（デスクトップ版と同じ形式）
 *
 * 配置: { floors: [{ id, name, cells, labels, shapes, background }] }
 *   cells:  [{ num, x, y }]  … x, y はマス単位（1マス = 横60px・縦50px）。柱・使えない台は { blank: '柱' | '空き', x, y }
 *   labels: [{ text, x, y }]
 *   shapes: 島の形。四角 { t: 'rect', x, y, w, h } / 円卓・弧 { t: 'arc', cx, cy, r0, r1, a0, a1 }（px）
 *   background: 背景のマップ画像の位置 { x, y, scale, alpha, w, h, src? }
 */
const fs = require('node:fs');
const path = require('node:path');

const PRESET_DIR = path.join(__dirname, '..', 'data', 'floor-presets');
const CELL_W = 60;
const CELL_H = 50;

let presets = null;
function loadPresets() {
    if (presets) return presets;
    presets = [];
    try {
        for (const f of fs.readdirSync(PRESET_DIR)) {
            if (!f.endsWith('.json')) continue;
            try {
                presets.push(JSON.parse(fs.readFileSync(path.join(PRESET_DIR, f), 'utf8')));
            } catch (err) {
                console.warn('[floorLayout] 初期配置を読めません:', f, err.message);
            }
        }
    } catch {
        // フォルダが無ければ初期配置なし
    }
    return presets;
}

/** ホール名に合う初期配置（デスクトップ版で作った配置）。無ければ null */
function findPreset(hallName) {
    const name = String(hallName || '');
    const p = loadPresets().find(x => (x.match || []).some(m => name.includes(m)));
    return p ? JSON.parse(JSON.stringify(p.doc)) : null;
}

const num = (v, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);
const r1 = v => Math.round(num(v) * 10) / 10;
const r3 = v => Math.round(num(v) * 1000) / 1000;
const str = (v, max) => String(v ?? '').trim().slice(0, max);

function cleanBackground(bg) {
    if (!bg || typeof bg !== 'object') return null;
    const out = {
        x: r1(bg.x),
        y: r1(bg.y),
        scale: Math.min(100, Math.max(0.01, num(bg.scale, 1))),
        alpha: Math.min(1, Math.max(0, num(bg.alpha, 0.35))),
        w: Math.max(0, Math.round(num(bg.w))),
        h: Math.max(0, Math.round(num(bg.h)))
    };
    // 初期配置の画像（このサーバーの /floor-presets/ にあるもの）だけ、URL のまま持てる
    if (typeof bg.src === 'string' && /^\/floor-presets\/[\w.-]+\.(webp|png|jpe?g)$/i.test(bg.src)) out.src = bg.src;
    return out;
}

function cleanShape(s) {
    if (!s || typeof s !== 'object') return null;
    if (s.t === 'rect') {
        return { t: 'rect', x: r1(s.x), y: r1(s.y), w: Math.max(1, r1(s.w)), h: Math.max(1, r1(s.h)) };
    }
    if (s.t === 'arc') {
        const a = v => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : r1(v));
        return { t: 'arc', cx: r1(s.cx), cy: r1(s.cy), r0: r1(s.r0), r1: Math.max(1, r1(s.r1)), a0: a(s.a0), a1: a(s.a1) };
    }
    return null;
}

function cleanCell(c) {
    if (!c || typeof c !== 'object') return null;
    const x = r3(c.x), y = r3(c.y);
    if (Math.abs(x) > 5000 || Math.abs(y) > 5000) return null;
    if (c.blank) return { blank: c.blank === '空き' ? '空き' : '柱', x, y };
    const n = parseInt(c.num, 10);
    if (!Number.isFinite(n) || n < 0 || n > 999999) return null;
    return { num: n, x, y };
}

/** マップ画像から作ったときの列・円卓（もう一度「マップ画像から作る」を開いたときに使う）。座標は画像px */
function cleanBank(b) {
    if (!b || typeof b !== 'object' || (b.kind !== 'row' && b.kind !== 'round')) return null;
    const n = v => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : r1(v));
    const out = { kind: b.kind, model: str(b.model, 80), reverse: !!b.reverse };
    const c = parseInt(b.count, 10);
    out.count = Number.isFinite(c) && c > 0 && c < 1000 ? c : null;
    const keys = b.kind === 'row' ? ['x0', 'y0', 'x1', 'y1'] : ['cx', 'cy', 'r'];
    for (const k of keys) {
        const v = n(b[k]);
        if (v === null || Math.abs(v) > 100000) return null;
        out[k] = v;
    }
    if (b.kind === 'row') {
        [out.x0, out.x1] = [Math.min(out.x0, out.x1), Math.max(out.x0, out.x1)];
        [out.y0, out.y1] = [Math.min(out.y0, out.y1), Math.max(out.y0, out.y1)];
        if (out.x1 - out.x0 < 1 || out.y1 - out.y0 < 1) return null;
    }
    if (b.kind === 'round') {
        if (!(out.r > 0)) return null;
        out.a0 = n(b.a0);
        out.a1 = n(b.a1);
        if (out.a0 === null || out.a1 === null) out.a0 = out.a1 = null;
        const w = n(b.w);
        if (w !== null && w > 0) out.w = w;
    }
    return out;
}

/** 画面から送られてきた配置を、保存してよい形にそろえる。おかしければ null */
function sanitizeLayout(doc) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.floors)) return null;
    const floors = doc.floors.slice(0, 10).map((fl, i) => {
        const f = {
            id: str(fl?.id, 40).replace(/[^\w-]/g, '') || `f${i + 1}`,
            name: str(fl?.name, 20) || `${i + 1}F`,
            cells: (Array.isArray(fl?.cells) ? fl.cells : []).slice(0, 4000).map(cleanCell).filter(Boolean),
            labels: (Array.isArray(fl?.labels) ? fl.labels : []).slice(0, 300)
                .map(l => ({ text: str(l?.text, 40), x: r3(l?.x), y: r3(l?.y) })).filter(l => l.text),
            shapes: (Array.isArray(fl?.shapes) ? fl.shapes : []).slice(0, 800).map(cleanShape).filter(Boolean),
            background: cleanBackground(fl?.background)
        };
        const banks = (Array.isArray(fl?.banks) ? fl.banks : []).slice(0, 600).map(cleanBank).filter(Boolean);
        if (banks.length) {
            f.banks = banks;
            const o = fl.bank_options || {};
            f.bank_options = { bottom_up: o.bottom_up !== false, right_first: o.right_first !== false };
        }
        return f;
    });
    if (!floors.length) return null;
    // フロアの id が重なっていたら付け直す
    const seen = new Set();
    floors.forEach((f, i) => {
        const base = f.id.slice(0, 30);
        for (let k = 2; seen.has(f.id); k++) f.id = `${base}_${k}`;
        seen.add(f.id);
    });
    return { floors };
}

/** 以前の画面で作った台枠（画像の上の四角）を、マス単位の配置に直す */
function slotsToLayout(slots) {
    const list = (Array.isArray(slots) ? slots : []).filter(s => /^\d+$/.test(String(s.unitNumber || '')));
    if (!list.length) return null;
    const med = arr => { const a = [...arr].sort((p, q) => p - q); return a[Math.floor(a.length / 2)] || 1; };
    const mw = Math.max(5, med(list.map(s => num(s.w, 20))));
    const mh = Math.max(5, med(list.map(s => num(s.h, 20))));
    const cells = list.map(s => ({
        num: parseInt(s.unitNumber, 10),
        x: r3((num(s.x) + num(s.w) / 2) / mw - 0.5),
        y: r3((num(s.y) + num(s.h) / 2) / mh - 0.5)
    }));
    return { floors: [{ id: 'f1', name: '1F', cells, labels: [], shapes: [], background: null }] };
}

function emptyLayout() {
    return { floors: [{ id: 'f1', name: '1F', cells: [], labels: [], shapes: [], background: null }] };
}

module.exports = { CELL_W, CELL_H, findPreset, sanitizeLayout, slotsToLayout, emptyLayout };
