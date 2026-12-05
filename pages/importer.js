/* マップ画像から台の配置を作る（デスクトップ版の「マップ画像から作成」と同じ処理）
 *  1. ホールのフロアマップ画像を選ぶ（2枚に分かれていれば、右か下につなげる）
 *  2. 機種名の帯（列）・円卓を自動で読み取る（帯の検出＋文字認識）／クリックで追加／手で描く
 *  3. みんレポの全台データ（台番号・機種）から、機種ごとに台番号を割り当てて配置を作る
 * 文字認識は、デスクトップ版の Windows 標準OCR の代わりに、ブラウザの中で動く Tesseract.js（無料）を使う。 */
(() => {
"use strict";

const SVGNS = "http://www.w3.org/2000/svg";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sum = a => a.reduce((x, y) => x + y, 0);
const r1 = v => Math.round(v * 10) / 10;
const r3 = v => Math.round(v * 1000) / 1000;
const isNarrow = () => window.matchMedia("(max-width: 760px), (orientation: landscape) and (max-height: 500px)").matches;

const OTHER = "（その他・小さい枠）";
const CELL_W = 60, CELL_H = 50;

/* ================================================================ 機種名の照合 */

const PREFIXES = ["lパチスロ", "lスマスロ", "スマスロ", "パチスロ", "スロット", "l"];
const STRIP = new Set(Array.from(" 　・:：-‐‑–—~～!！?？()（）「」『』'’\"、。,."));

function normName(s) {
  const t = String(s ?? "").normalize("NFKC").toLowerCase();
  let o = "";
  for (const ch of t) if (!STRIP.has(ch)) o += ch;
  for (const p of PREFIXES) {
    if (o.startsWith(p) && Array.from(o).length > Array.from(p).length + 1) { o = o.slice(p.length); break; }
  }
  return o;
}

/* Python の difflib.SequenceMatcher と同じ考え方（一致する部分の長さの合計） */
function matchedLength(a, b) {
  a = Array.from(a); b = Array.from(b);
  let total = 0;
  const rec = (alo, ahi, blo, bhi) => {
    let bi = alo, bj = blo, size = 0;
    for (let i = alo; i < ahi; i++) {
      for (let j = blo; j < bhi; j++) {
        let k = 0;
        while (i + k < ahi && j + k < bhi && a[i + k] === b[j + k]) k++;
        if (k > size) { bi = i; bj = j; size = k; }
      }
    }
    if (!size) return;
    total += size;
    if (alo < bi && blo < bj) rec(alo, bi, blo, bj);
    if (bi + size < ahi && bj + size < bhi) rec(bi + size, ahi, bj + size, bhi);
  };
  rec(0, a.length, 0, b.length);
  return total;
}
function ratio(a, b) {
  const la = Array.from(a).length, lb = Array.from(b).length;
  return la + lb ? 2 * matchedLength(a, b) / (la + lb) : 0;
}

function matchModel(label, models) {
  if (!label || label === OTHER) return null;
  if (models.includes(label)) return label;
  const n = normName(label);
  if (!n) return null;
  const normed = new Map(models.map(m => [m, normName(m)]));
  const exact = models.filter(m => normed.get(m) === n);
  if (exact.length) return exact[0];
  const contain = models.filter(m => { const k = normed.get(m); return k && (n.includes(k) || k.includes(n)); });
  if (contain.length) return contain.reduce((a, b) => (normed.get(b).length > normed.get(a).length ? b : a));
  let best = null, score = 0;
  for (const m of models) {
    const r = ratio(n, normed.get(m));
    if (r > score) { best = m; score = r; }
  }
  return score >= 0.6 ? best : null;
}

/* 文字認識で読んだ文字（崩れていてもよい）と機種名の近さ 0〜1 */
/* 文字認識で取り違えやすい字（漢字の「八」とカタカナの「ハ」、小さい「ャ」と「ヤ」など）をそろえる */
const FOLD = { "八": "ハ", "力": "カ", "口": "ロ", "工": "エ", "夕": "タ", "卜": "ト", "二": "ニ", "一": "ー", "|": "ー", "1": "ー",
  "ァ": "ア", "ィ": "イ", "ゥ": "ウ", "ェ": "エ", "ォ": "オ", "ャ": "ヤ", "ュ": "ユ", "ョ": "ヨ", "ッ": "ツ", "ヵ": "カ", "ヶ": "ケ",
  "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "っ": "つ", "へ": "ヘ", "べ": "ベ", "ぺ": "ペ", "φ": "0", "o": "0" };
const fold = s => Array.from(s, ch => FOLD[ch] || ch).join("");
function ocrScore(text, model) {
  const t = fold(normName(text)), k = fold(normName(model));
  if (!t || !k) return 0;
  const lt = Array.from(t).length, lk = Array.from(k).length;
  let part = matchedLength(t, k) / lk;
  if (lt < lk * 0.4) part *= lt / (lk * 0.4);
  // 縦書きの2列（小さい字の列と大きい字の列）の読む順が入れ替わっても拾えるよう、順番を見ない一致も見る
  const bag = new Map();
  for (const ch of t) bag.set(ch, (bag.get(ch) || 0) + 1);
  let common = 0;
  for (const ch of k) { const c = bag.get(ch); if (c) { common++; bag.set(ch, c - 1); } }
  let loose = common / lk;
  if (lt > lk * 2.5) loose *= lk * 2.5 / lt;      // 長いごちゃごちゃした文字は、何にでも当たってしまうので割り引く
  return Math.max(ratio(t, k), part * 0.9, loose * 0.75);
}
const rankedModels = (text, models) => models.map(m => [m, ocrScore(text, m)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
function bestModelFromOcr(text, models, threshold = 0.5) {
  const t = normName(text);
  if (Array.from(t).length < 2 || !models.length) return null;
  if (t[0] === "e" || t[0] === "p" || t.startsWith("cr")) return null;      // パチンコ台（e機・P機・CR機）の表記
  const scored = models.map(m => [m, ocrScore(text, m)]).sort((a, b) => b[1] - a[1]);
  const [best, score] = scored[0];
  if (score < threshold) return null;
  // 「キングハナハナ」と「ニューキングハナハナV」のように、短い名前が長い名前に含まれるときは、
  // 点の近い候補の中から、読んだ文字全体といちばん似ているものを選ぶ
  const ft = fold(t);
  const close = scored.filter(([, s]) => s >= score - 0.15);
  if (close.length < 2) return best;
  return close.reduce((a, b) => (ratio(ft, fold(normName(b[0]))) > ratio(ft, fold(normName(a[0]))) ? b : a))[0];
}

/* ================================================================ 画像から帯（枠）を探す */

const DETECT_SIDE = 1000;     // 枠の検出は長辺をこの大きさに縮めて行う
const DETECT_TOL = 22;        // 同じ色とみなす差

function canvasOf(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
function scaled(src, w, h) {
  const c = canvasOf(w, h);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/* 縮めた画像の画素（RGB）と倍率。同じ画像なら覚えておいて使い回す */
let smallCache = null;
function smallArray(img) {
  if (smallCache && smallCache.img === img) return smallCache;
  const k = Math.min(1, DETECT_SIDE / Math.max(img.width, img.height));
  const c = k < 1 ? scaled(img, img.width * k, img.height * k) : img;
  const W = c.width, H = c.height;
  const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const a = new Int16Array(W * H * 3);
  for (let p = 0, q = 0; p < d.length; p += 4, q += 3) { a[q] = d[p]; a[q + 1] = d[p + 1]; a[q + 2] = d[p + 2]; }
  smallCache = { img, a, W, H, k };
  return smallCache;
}
function diffAt(a, p, q) {
  return Math.max(Math.abs(a[p * 3] - a[q * 3]), Math.abs(a[p * 3 + 1] - a[q * 3 + 1]), Math.abs(a[p * 3 + 2] - a[q * 3 + 2]));
}
function diffRGB(a, p, rgb) {
  return Math.max(Math.abs(a[p * 3] - rgb[0]), Math.abs(a[p * 3 + 1] - rgb[1]), Math.abs(a[p * 3 + 2] - rgb[2]));
}

/* (sx,sy) から同じ色が続く範囲を塗る。戻り値 [x0,y0,x1,y1,画素数] */
function flood(S, lab, queue, sx, sy, n, limit = 0) {
  const { a, W, H } = S;
  let head = 0, tail = 0;
  const start = sy * W + sx;
  queue[tail++] = start;
  lab[start] = n;
  let x0 = sx, x1 = sx, y0 = sy, y1 = sy, cnt = 0;
  while (head < tail) {
    const p = queue[head++];
    cnt++;
    if (limit && cnt > limit) break;
    const x = p % W, y = (p - x) / W;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (x + 1 < W && lab[p + 1] === -1 && diffAt(a, p, p + 1) <= DETECT_TOL) { lab[p + 1] = n; queue[tail++] = p + 1; }
    if (x > 0 && lab[p - 1] === -1 && diffAt(a, p, p - 1) <= DETECT_TOL) { lab[p - 1] = n; queue[tail++] = p - 1; }
    if (y + 1 < H && lab[p + W] === -1 && diffAt(a, p, p + W) <= DETECT_TOL) { lab[p + W] = n; queue[tail++] = p + W; }
    if (y > 0 && lab[p - W] === -1 && diffAt(a, p, p - W) <= DETECT_TOL) { lab[p - W] = n; queue[tail++] = p - W; }
  }
  return [x0, y0, x1, y1, cnt];
}

/* 単色で塗られた長方形の枠（機種名の帯）を探す。戻り値は元画像pxの [[x0,y0,x1,y1], ...] */
function findBoxes(img) {
  const S = smallArray(img);
  const { W, H, k } = S;
  const lab = new Int32Array(W * H).fill(-1);
  const queue = new Int32Array(W * H);
  const boxes = [];
  let n = 0;
  for (let sy = 0; sy < H; sy++) {
    for (let sx = 0; sx < W; sx++) {
      if (lab[sy * W + sx] !== -1) continue;
      const [x0, y0, x1, y1, cnt] = flood(S, lab, queue, sx, sy, n++);
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      const long = Math.max(w, h), short = Math.min(w, h);
      if (short < Math.max(5, H * 0.007) || short > Math.max(W, H) * 0.06) continue;
      if (long < short * 1.6 || long < W * 0.03 || long > W * 0.6) continue;
      if (cnt / (w * h) < 0.5 || x0 === 0 || y0 === 0 || x1 === W - 1 || y1 === H - 1) continue;
      boxes.push([x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k]);
    }
  }
  return boxes;
}

/* クリックした点の枠（同じ色が続く範囲）の外枠。見つからなければ null */
function regionAt(img, x, y) {
  const S = smallArray(img);
  const { a, W, H, k } = S;
  const sx = Math.floor(x * k), sy = Math.floor(y * k);
  if (!(sx >= 0 && sx < W && sy >= 0 && sy < H)) return null;
  const lab = new Int32Array(W * H).fill(-1);
  const queue = new Int32Array(W * H);
  const limit = Math.floor(W * H / 20);
  let best = null, n = 0;
  // 文字の上をクリックしても帯を拾えるよう、周りの点からも探して「クリック点を囲む一番大きい帯」を選ぶ
  const rad = Math.max(4, Math.floor(Math.min(W, H) * 0.012));
  const pts = [];
  for (let dx = -rad; dx <= rad; dx += 2) for (let dy = -rad; dy <= rad; dy += 2) pts.push([dx, dy]);
  pts.sort((p, q) => (p[0] * p[0] + p[1] * p[1]) - (q[0] * q[0] + q[1] * q[1]));
  for (const [dx, dy] of pts) {
    const px = sx + dx, py = sy + dy;
    if (!(px >= 0 && px < W && py >= 0 && py < H) || lab[py * W + px] !== -1) continue;
    const [x0, y0, x1, y1, cnt] = flood(S, lab, queue, px, py, n++, limit);
    if (cnt > limit || (x1 - x0) < 3 || (y1 - y0) < 3) continue;
    if (!(x0 <= sx && sx <= x1 && y0 <= sy && sy <= y1)) continue;
    if (!best || (x1 - x0) * (y1 - y0) > (best[2] - best[0]) * (best[3] - best[1])) best = [x0, y0, x1, y1];
  }
  if (!best) return null;
  let [x0, y0, x1, y1] = best;

  // 1台ずつの小さい枠をクリックした場合は、上下の枠線が続く所まで横に広げて1本の列にする
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (Math.max(w, h) < Math.max(W, H) * 0.03 && y0 >= 2 && y1 + 2 < H) {
    const ip = Math.floor((y0 + y1) / 2) * W + Math.floor((x0 + x1) / 2);
    const inner = [a[ip * 3], a[ip * 3 + 1], a[ip * 3 + 2]];
    const borderY = (yFrom, step) => {
      let yy = yFrom;
      for (let t = 0; t < Math.floor(Math.max(W, H) * 0.03); t++) {
        yy += step;
        if (!(yy >= 0 && yy < H)) return null;
        let c = 0;
        for (let xx = x0; xx <= x1; xx++) if (diffRGB(a, yy * W + xx, inner) > 60) c++;
        if (c / (x1 - x0 + 1) >= 0.8) return yy;
      }
      return null;
    };
    const ty = borderY(y0, -1), by = borderY(y1, 1);
    if (ty !== null && by !== null) {
      const mx = Math.floor((x0 + x1) / 2);
      const pix = p => [a[p * 3], a[p * 3 + 1], a[p * 3 + 2]];
      const topC = pix(ty * W + mx), botC = pix(by * W + mx);
      const onRow = xx => diffRGB(a, ty * W + xx, topC) <= 60 && diffRGB(a, by * W + xx, botC) <= 60;
      const isDivider = xx => {
        const len = by - ty - 1;
        if (len <= 0) return false;
        let c = 0;
        for (let yy = ty + 1; yy < by; yy++) if (diffRGB(a, yy * W + xx, inner) > 60) c++;
        return c / len >= 0.8;
      };
      const cellW = Math.max(w, by - ty);       // 1台分の幅の目安
      for (const step of [1, -1]) {
        let xx = step > 0 ? x1 : x0, miss = 0;
        let last = xx, lastDiv = xx;
        while (xx + step >= 0 && xx + step < W && miss <= 2) {
          xx += step;
          if (!onRow(xx)) { miss++; continue; }
          miss = 0;
          last = xx;
          if (isDivider(xx)) lastDiv = xx;
          else if (Math.abs(xx - lastDiv) > cellW * 2.2) { last = lastDiv; break; }   // 仕切りの無い長い帯に入った
        }
        if (step > 0) x1 = last; else x0 = last;
      }
      y0 = ty + 1; y1 = by - 1;
    }
  }
  return [x0 / k, y0 / k, (x1 + 1) / k, (y1 + 1) / k];
}

/* 背中合わせの2列がくっついて1つの枠になったもの（ふつうの帯の約2倍の太さ）を、1列ずつに分ける */
function splitDoubleBoxes(boxes) {
  const thick = b => Math.min(b[2] - b[0], b[3] - b[1]);
  if (boxes.length < 4) return boxes;
  const ths = boxes.map(thick).sort((p, q) => p - q);
  const med = ths[Math.floor(ths.length / 3)];
  const out = [];
  for (const b of boxes) {
    const [x0, y0, x1, y1] = b;
    const n = med ? Math.round(thick(b) / med) : 1;
    if (n >= 2 && thick(b) > med * 1.6 && Math.max(x1 - x0, y1 - y0) > thick(b) * 2) {
      if ((y1 - y0) > (x1 - x0)) {
        const step = (x1 - x0) / n;
        for (let i = 0; i < n; i++) out.push([x0 + step * i, y0, x0 + step * (i + 1), y1]);
      } else {
        const step = (y1 - y0) / n;
        for (let i = 0; i < n; i++) out.push([x0, y0 + step * i, x1, y0 + step * (i + 1)]);
      }
    } else out.push([x0, y0, x1, y1]);
  }
  return out;
}

/* ================================================================ 文字認識（Tesseract.js・ブラウザの中で動く） */

const TESS_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
let workerP = null, ocrProgress = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve();
    const s = document.createElement("script");
    s.src = src; s.async = true; s.crossOrigin = "anonymous";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("文字認識の部品を読み込めませんでした（インターネット接続を確認してください）"));
    document.head.appendChild(s);
  });
}
function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      await loadScript(TESS_URL);
      const w = await window.Tesseract.createWorker("jpn", 1, { logger: m => ocrProgress && ocrProgress(m) });
      await w.setParameters({ tessedit_pageseg_mode: "6" });    // 1つのまとまった文字の塊として読む
      return w;
    })().catch(err => { workerP = null; throw err; });
  }
  return workerP;
}

/* 画像（canvas）のリストを読む。画像ごとに [{t,x,y,w,h}, ...] を返す */
async function ocrImages(sheets, onStep) {
  const worker = await getWorker();
  const out = [];
  for (let i = 0; i < sheets.length; i++) {
    onStep && onStep(i, sheets.length);
    const { data } = await worker.recognize(sheets[i]);
    out.push((data.words || []).map(w => ({ t: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 })));
  }
  return out;
}

/* 白黒にして、文字が黒・背景が白になるようにそろえる（canvas を返す） */
function darkTextOnLight(src) {
  const c = canvasOf(src.width, src.height);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  const im = ctx.getImageData(0, 0, c.width, c.height), d = im.data;
  let total = 0, lo = 255, hi = 0;
  const g = new Uint8Array(c.width * c.height);
  for (let p = 0, q = 0; p < d.length; p += 4, q++) {
    const v = Math.round(d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114);
    g[q] = v; total += v;
  }
  const invert = total / g.length < 128;       // 暗い背景に白文字なら反転
  for (let q = 0; q < g.length; q++) { if (invert) g[q] = 255 - g[q]; if (g[q] < lo) lo = g[q]; if (g[q] > hi) hi = g[q]; }
  const span = hi - lo || 1;
  for (let p = 0, q = 0; p < d.length; p += 4, q++) {
    const v = Math.round((g[q] - lo) * 255 / span);
    d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}
function grayOf(c) {
  const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  const g = new Uint8Array(c.width * c.height);
  for (let p = 0, q = 0; p < d.length; p += 4, q++) g[q] = d[p];
  return g;
}

/* true が続く区間 [[始, 終]]。間が minGap 未満のすき間はつなげる */
function runs(flags, minGap, minLen) {
  const out = [];
  let start = null, last = null;
  flags.forEach((f, i) => {
    if (!f) return;
    if (start === null) start = i;
    else if (last !== null && i - last > minGap) { out.push([start, last + 1]); start = i; }
    last = i;
  });
  if (start !== null) out.push([start, last + 1]);
  return out.filter(r => r[1] - r[0] >= minLen);
}

/* 縦書きの帯を、1文字ずつ切り出して横1行に並べ直す（列は右から左の順に読む） */
function reflowVertical(gc, charH = 56) {
  const w = gc.width, h = gc.height;
  const g = grayOf(gc);
  const ink = i => g[i] < 110;
  const colInk = new Array(w).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(y * w + x)) colInk[x]++;
  const cols = runs(colInk.map(v => v > Math.max(1, h * 0.01)), Math.max(2, Math.floor(w / 25)), Math.max(2, Math.floor(w / 12)));
  if (!cols.length) return null;
  const pieces = [];
  for (const [cx0, cx1] of cols.slice().reverse()) {
    const cw = cx1 - cx0;
    const rowInk = new Array(h).fill(0);
    for (let y = 0; y < h; y++) for (let x = cx0; x < cx1; x++) if (ink(y * w + x)) rowInk[y]++;
    const segs = runs(rowInk.map(v => v > 0), Math.max(1, Math.floor(cw * 0.12)), Math.max(2, Math.floor(cw * 0.15)));
    const merged = [];
    for (const [s0, s1] of segs) {      // 「二」「ハ」など、分かれてしまう字をつなぐ
      const m = merged[merged.length - 1];
      if (m && (s1 - m[0]) <= cw * 1.15 && (m[1] - m[0]) < cw * 0.75) m[1] = s1;
      else merged.push([s0, s1]);
    }
    for (const [s0, s1] of merged) {
      const X0 = Math.max(0, cx0 - 2), Y0 = Math.max(0, s0 - 2), X1 = Math.min(w, cx1 + 2), Y1 = Math.min(h, s1 + 2);
      const k = charH / Math.max(Y1 - Y0, X1 - X0, 1);
      const ch = canvasOf((X1 - X0) * k, (Y1 - Y0) * k);
      const ctx = ch.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(gc, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, ch.width, ch.height);
      pieces.push(ch);
    }
    pieces.push(null);      // 列の区切り
  }
  pieces.pop();
  if (!pieces.some(p => p)) return null;
  const pad = Math.floor(charH / 6);
  const width = sum(pieces.map(p => (p ? p.width : Math.floor(charH / 2)) + pad)) + pad;
  const line = canvasOf(Math.max(1, width), charH + pad * 2);
  const ctx = line.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, line.width, line.height);
  let x = pad;
  for (const p of pieces) {
    if (!p) { x += Math.floor(charH / 2) + pad; continue; }
    ctx.drawImage(p, x, pad + Math.floor((charH - p.height) / 2));
    x += p.width + pad;
  }
  return line;
}

/* 各枠を拡大して縦に並べた画像を読み、枠ごとの文字列を返す。縦長の帯は縦書きとして読み直す */
async function ocrBoxes(img, boxes, onStep, tileH = 72, gap = 28, perSheet = 45) {
  const tiles = [];
  for (const [x0, y0, x1, y1] of boxes) {
    const X0 = Math.floor(x0) + 1, Y0 = Math.floor(y0) + 1;
    const cw = Math.max(Math.floor(x1) - 1, Math.floor(x0) + 2) - X0, chh = Math.max(Math.floor(y1) - 1, Math.floor(y0) + 2) - Y0;
    const crop = canvasOf(cw, chh);
    crop.getContext("2d").drawImage(img, X0, Y0, cw, chh, 0, 0, cw, chh);
    if (crop.height > crop.width * 1.6) {
      // 縦書き：読みやすい大きさ（列の幅 ≒ 90px）にしてから1文字ずつ横に並べる
      const k = Math.min(4, Math.max(1, 90 / Math.max(crop.width, 1)));
      const line = reflowVertical(darkTextOnLight(scaled(crop, crop.width * k, crop.height * k)));
      if (line) {
        const s = tileH / line.height;
        tiles.push(scaled(line, Math.max(1, Math.min(line.width * s, 2400)), tileH));
        continue;
      }
    }
    const s = tileH / Math.max(crop.height, 1);
    tiles.push(darkTextOnLight(scaled(crop, Math.max(1, Math.min(crop.width * s, 2400)), tileH)));
  }
  const sheets = [], layout = [];
  for (let start = 0; start < tiles.length; start += perSheet) {
    const chunk = tiles.slice(start, start + perSheet);
    const offs = [];
    let y = gap;
    for (let i = 0; i < chunk.length; i++) { offs.push(y); y += tileH + gap; }
    const sheet = canvasOf(Math.max(...chunk.map(t => t.width)) + gap * 2, y);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, sheet.width, sheet.height);
    chunk.forEach((t, i) => ctx.drawImage(t, gap, offs[i]));
    sheets.push(sheet);
    layout.push([start, offs]);
  }
  const texts = new Array(tiles.length).fill("");
  const words = await ocrImages(sheets, onStep);
  words.forEach((ws, si) => {
    const [start, offs] = layout[si];
    const found = offs.map(() => []);
    for (const w of ws) {
      const cy = w.y + w.h / 2;
      const i = offs.findIndex(oy => oy - gap / 2 <= cy && cy <= oy + tileH + gap / 2);
      if (i >= 0) found[i].push(w);
    }
    found.forEach((list, i) => {
      list.sort((p, q) => (Math.round(p.y / 20) - Math.round(q.y / 20)) || (p.x - q.x));
      texts[start + i] = list.map(w => w.t).join("");
    });
  });
  return texts;
}

/* ================================================================ 列・円卓（バンク） */

function arcSpan(b) {
  if (b.a0 == null || b.a1 == null) return 2 * Math.PI;
  return ((((b.a1 - b.a0) % 360) + 360) % 360 || 360) * Math.PI / 180;
}
const bankLength = b => (b.kind === "round" ? arcSpan(b) * b.r : Math.max(Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)));
const bankThickness = b => (b.kind === "round" ? b.r * 0.5 : Math.max(1, Math.min(Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0))));
const isVertical = b => b.kind === "row" && Math.abs(b.y1 - b.y0) > Math.abs(b.x1 - b.x0);
function bankCenter(b) {
  if (b.kind === "round") {
    if (b.a0 != null && b.a1 != null) {     // 弧なら、弧の真ん中の位置
      const mid = b.a0 * Math.PI / 180 + arcSpan(b) / 2;
      return [b.cx + b.r * Math.cos(mid), b.cy + b.r * Math.sin(mid)];
    }
    return [b.cx, b.cy];
  }
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}
function normalizeBank(b) {
  if (b.kind === "row") {
    [b.x0, b.x1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)];
    [b.y0, b.y1] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
  }
  return b;
}

/* idxs のバンクを台番号を振る順に並べる。同じ高さ（同じ列ライン）なら左右の向きで決める */
function orderBanks(banks, idxs, bottomUp = true, rightFirst = true) {
  if (!idxs.length) return [];
  const th = idxs.map(i => bankThickness(banks[i])).sort((p, q) => p - q)[Math.floor(idxs.length / 2)];
  const cy = i => bankCenter(banks[i])[1], cx = i => bankCenter(banks[i])[0];
  const items = idxs.slice().sort((p, q) => (bottomUp ? cy(q) - cy(p) : cy(p) - cy(q)));
  const lines = [];
  let cur = [], ref = null;
  for (const i of items) {
    const y = cy(i);
    if (ref === null || Math.abs(y - ref) <= th * 0.5) { cur.push(i); if (ref === null) ref = y; }
    else { lines.push(cur); cur = [i]; ref = y; }
  }
  lines.push(cur);
  const out = [];
  for (const line of lines) out.push(...line.slice().sort((p, q) => (rightFirst ? cx(q) - cx(p) : cx(p) - cx(q))));
  return out;
}

/* total 台を weights の比率で配分（最大剰余法、各バンク最低1台） */
function allocate(total, weights) {
  const n = weights.length;
  if (!n) return [];
  if (total <= 0) return new Array(n).fill(0);
  const w = weights.map(x => Math.max(x, 1e-6));
  const s = sum(w);
  const raw = w.map(x => total * x / s);
  let out = raw.map(r => Math.floor(r));
  if (total >= n) out = out.map(o => Math.max(1, o));
  while (sum(out) > total) {
    let i = 0;
    for (let k = 1; k < n; k++) if (out[k] - raw[k] > out[i] - raw[i]) i = k;
    out[i]--;
  }
  const rema = [...Array(n).keys()].sort((p, q) => (raw[q] - out[q]) - (raw[p] - out[p]));
  let i = 0;
  while (sum(out) < total) { out[rema[i % n]]++; i++; }
  return out;
}

/* 各バンクに台番号を割り当てる。machines: [[台番号, 機種名], ...]
 * 戻り値 { assign: {バンクindex: [台番号...]}, rest: 未配置の台番号, summary: [[機種, データ台数, 枠数]] } */
function assignNumbers(banks, machines, bottomUp = true, rightFirst = true) {
  const byModel = new Map();
  for (const [num, model] of machines) {
    if (!byModel.has(model)) byModel.set(model, []);
    byModel.get(model).push(+num);
  }
  for (const v of byModel.values()) v.sort((p, q) => p - q);
  const models = [...byModel.keys()];

  // 1台あたりの幅（画像px）の目安
  const pitches = banks.filter(b => b.count).map(b => bankLength(b) / b.count).sort((p, q) => p - q);
  let pitch;
  if (pitches.length) pitch = pitches[Math.floor(pitches.length / 2)];
  else {
    const ths = banks.filter(b => b.kind === "row").map(bankThickness).sort((p, q) => p - q);
    pitch = (ths.length ? ths[Math.floor(ths.length / 2)] : 20) * 0.55;
  }

  const groups = new Map();     // 機種 → バンク。null は「その他」（残りの台を入れる枠）。機種未設定の枠は使わない
  banks.forEach((b, i) => {
    const name = b.model || "";
    if (name === OTHER) { if (!groups.has(null)) groups.set(null, []); groups.get(null).push(i); return; }
    const m = matchModel(name, models);
    if (m !== null) { if (!groups.has(m)) groups.set(m, []); groups.get(m).push(i); }
  });

  const assign = {}, summary = [], used = new Set();
  for (const model of models) {
    const idxs = groups.get(model) || [];
    const nums = byModel.get(model);
    if (!idxs.length) continue;
    const order = orderBanks(banks, idxs, bottomUp, rightFirst);
    const counts = order.map(i => banks[i].count || 0);
    const caps = counts.every(Boolean) && sum(counts) === nums.length
      ? counts
      : allocate(nums.length, order.map((i, k) => counts[k] || bankLength(banks[i]) / pitch));
    let pos = 0;
    order.forEach((i, k) => { assign[i] = nums.slice(pos, pos + caps[k]); pos += caps[k]; });
    nums.forEach(n => used.add(n));
    summary.push([model, nums.length, sum(caps)]);
  }

  // 機種が決まっていない（その他の）バンクには、まだ置いていない台を番号順に入れる
  let rest = models.flatMap(m => byModel.get(m)).filter(n => !used.has(n)).sort((p, q) => p - q);
  const other = groups.get(null) || [];
  if (other.length && rest.length) {
    const order = orderBanks(banks, other, bottomUp, rightFirst);
    const counts = order.map(i => banks[i].count || 0);
    const caps = counts.every(Boolean) ? counts : allocate(rest.length, order.map((i, k) => counts[k] || bankLength(banks[i]) / pitch));
    let pos = 0;
    order.forEach((i, k) => { assign[i] = rest.slice(pos, pos + caps[k]); pos += caps[k]; });
    rest = rest.slice(pos);
  }
  banks.forEach((_, i) => { if (!assign[i]) assign[i] = []; });
  return { assign, rest, summary };
}

/* i の帯と、上下に接している同じ機種の帯をまとめて1つの円卓にする。新しい index を返す */
function mergeToRound(banks, i) {
  const b = banks[i];
  if (b.kind !== "row") return i;
  const group = new Set([i]);
  let changed = true;
  while (changed) {
    changed = false;
    banks.forEach((c, j) => {
      if (changed || group.has(j) || c.kind !== "row" || c.model !== b.model) return;
      for (const g of group) {
        const d = banks[g];
        const th = Math.min(bankThickness(c), bankThickness(d));
        const xOv = Math.min(c.x1, d.x1) - Math.max(c.x0, d.x0);
        const yGap = Math.max(c.y0, d.y0) - Math.min(c.y1, d.y1);
        if (xOv > 0.5 * Math.min(c.x1 - c.x0, d.x1 - d.x0) && yGap <= th * 0.6) { group.add(j); changed = true; break; }
      }
    });
  }
  const gs = [...group];
  const x0 = Math.min(...gs.map(g => banks[g].x0)), x1 = Math.max(...gs.map(g => banks[g].x1));
  const y0 = Math.min(...gs.map(g => banks[g].y0)), y1 = Math.max(...gs.map(g => banks[g].y1));
  const counts = gs.map(g => banks[g].count);
  const rnd = { kind: "round", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 * 0.75,
    model: b.model, count: counts.every(Boolean) ? sum(counts) : null, reverse: false };
  gs.sort((p, q) => q - p).forEach(g => banks.splice(g, 1));
  banks.push(rnd);
  return banks.length - 1;
}

/* セル同士がなるべく重ならない画像倍率を決める */
function chooseScale(banks, assign) {
  const need = [];
  banks.forEach((b, i) => {
    const n = (assign[i] || []).length;
    if (b.kind !== "row" || !n) return;
    const per = bankLength(b) / n;
    need.push((isVertical(b) ? CELL_H : CELL_W) / Math.max(per, 0.5));
  });
  if (!need.length) return 4;
  need.sort((p, q) => p - q);
  return Math.min(Math.max(need[need.length > 1 ? Math.floor(need.length * 0.75) : 0], 1), 20);
}

/* 円卓のセルを作る。cx, cy は中心（マス単位）。a0, a1（度。0=右, 90=下, 時計回り）を指定すると、その範囲の弧にだけ並べる */
function makeRound(cx, cy, nums, radiusPx = null, a0 = null, a1 = null) {
  const n = Math.max(nums.length, 1);
  let start, span, full;
  if (a0 == null || a1 == null) { start = Math.PI / 2; span = 2 * Math.PI; full = true; }
  else { start = a0 * Math.PI / 180; span = ((((a1 - a0) % 360) + 360) % 360 || 360) * Math.PI / 180; full = false; }
  const r = radiusPx == null ? Math.max(n * CELL_W * 1.15 / span, CELL_W) : Math.max(radiusPx, CELL_W * 0.8);
  return nums.map((num, i) => {
    const a = start + span * (full ? i / n : (i + 0.5) / n);
    return { num, x: r3(cx + r * Math.cos(a) / CELL_W - 0.5), y: r3(cy + r * Math.sin(a) / CELL_H - 0.5) };
  });
}

/* 割当結果からセル配置（マス単位）を作る。背景画像は (0,0)・倍率S で置く前提。
 * 台はいつも帯の真ん中の線に並べる。入りきらないときは帯の中で間隔を詰める（通路に台が出ないように） */
function buildCells(banks, assign, S) {
  const cw = CELL_W / S, ch = CELL_H / S;
  const cells = [];
  banks.forEach((b, i) => {
    const nums = assign[i] || [];
    if (!nums.length) return;
    if (b.kind === "round") {
      cells.push(...makeRound(b.cx * S / CELL_W, b.cy * S / CELL_H, b.reverse ? nums.slice().reverse() : nums, b.r * S, b.a0, b.a1));
      return;
    }
    const v = isVertical(b);
    const [lo, hi] = v ? [b.y0, b.y1] : [b.x0, b.x1];
    const line = v ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2;
    const size = v ? ch : cw;
    const n = nums.length;
    const step = (hi - lo) / n, mid = (lo + hi) / 2;
    let pts;
    if (step >= size) pts = nums.map((_, k) => lo + step * (k + 0.5));
    else {
      const avail = (hi - lo) + size;
      const sp = n * size <= avail ? size : avail / n;
      pts = nums.map((_, k) => mid + sp * (k - (n - 1) / 2));
    }
    if (b.reverse) pts.reverse();
    nums.forEach((num, k) => {
      const [x, y] = v ? [line, pts[k]] : [pts[k], line];
      cells.push({ num, x: r3(x * S / CELL_W - 0.5), y: r3(y * S / CELL_H - 0.5) });
    });
  });
  return cells;
}

const ARC_BAND = 1.45;
function shapesFromBanks(banks, S, ox = 0, oy = 0) {
  return banks.map(b => {
    if (b.kind === "row") return { t: "rect", x: r1(b.x0 * S + ox), y: r1(b.y0 * S + oy), w: r1((b.x1 - b.x0) * S), h: r1((b.y1 - b.y0) * S) };
    const band = b.w ? b.w * S : CELL_H * ARC_BAND;
    const r = b.r * S;
    return { t: "arc", cx: r1(b.cx * S + ox), cy: r1(b.cy * S + oy), r0: r1(Math.max(0, r - band / 2)), r1: r1(r + band / 2), a0: b.a0 ?? null, a1: b.a1 ?? null };
  });
}

function buildLayout(banks, machines, bottomUp, rightFirst) {
  const { assign, rest } = assignNumbers(banks, machines, bottomUp, rightFirst);
  const S = chooseScale(banks, assign);
  return { cells: buildCells(banks, assign, S), shapes: shapesFromBanks(banks, S), scale: Math.round(S * 1000) / 1000, rest };
}

/* ================================================================ 画像の読み込み・つなげる */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("画像を読み込めませんでした"));
    img.src = src;
  });
}
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("画像を読み込めませんでした"));
    fr.onload = () => loadImage(fr.result).then(resolve, reject);
    fr.readAsDataURL(file);
  });
}
/* 保存できる大きさ（長辺 maxSide・6MB 未満）の canvas と data URL にする */
function toStored(src, maxSide = 3600) {
  let w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  for (let side = maxSide; side >= 1000; side = Math.round(side * 0.8)) {
    const f = Math.min(1, side / Math.max(w, h));
    const c = canvasOf(w * f, h * f);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    let url = c.toDataURL("image/webp", 0.8);
    if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.85);
    if (url.length < 5.5 * 1024 * 1024) return { canvas: c, info: { url, w: c.width, h: c.height } };
  }
  throw new Error("画像が大きすぎます");
}
/* base の右（"right"）か下（"below"）に add をつなげる。add は接する辺の長さに合わせて拡大縮小する */
const MAX_PIXELS = 16e6;     // スマホ（iOS Safari など）で扱える canvas の大きさの上限の目安
function stitch(base, add, side) {
  const bw = add.naturalWidth || add.width, bh = add.naturalHeight || add.height;
  let aw = base.width, ah = base.height;
  const W0 = side === "right" ? aw + bw * ah / bh : aw, H0 = side === "right" ? ah : ah + bh * aw / bw;
  const g = Math.min(1, Math.sqrt(MAX_PIXELS / (W0 * H0)));     // 大きすぎるときは全体を縮めてつなげる
  aw = Math.max(1, Math.round(aw * g)); ah = Math.max(1, Math.round(ah * g));
  let c;
  if (side === "right") {
    const w2 = Math.max(1, Math.round(bw * ah / bh));
    c = canvasOf(aw + w2, ah);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(base, 0, 0, aw, ah);
    ctx.drawImage(add, aw, 0, w2, ah);
  } else {
    const h2 = Math.max(1, Math.round(bh * aw / bw));
    c = canvasOf(aw, ah + h2);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(base, 0, 0, aw, ah);
    ctx.drawImage(add, 0, ah, aw, h2);
  }
  c.baseScale = aw / base.width;
  return c;
}

/* ================================================================ 画面 */

const Importer = {
  banks: [], sel: null, canvas: null, info: null, tool: "select", k: 1, tx: 20, ty: 20, arcPts: [],
  assign: {}, summary: [], rest: [], models: [], machines: [], drag: null, pointers: new Map(), pinch: null,

  async open() {
    const F = window.Floor;
    if (!F || !F.isOwner) return;
    if (!F.date || !Object.keys(F.day).length) return F.toast("データのある日を選んでから開いてください（台番号と機種名を使います）");
    const root = $("#fmImport");
    root.hidden = false;
    document.body.classList.add("fm-noscroll");
    this.gen = (this.gen || 0) + 1;
    // ほかのフロアに置いてある台は除く（同じ台番号が2つのフロアに出ないように）
    const other = new Set(F.doc.floors.filter(f => f !== F.layout).flatMap(f => f.cells.filter(c => c.num != null).map(c => c.num)));
    this.machines = Object.entries(F.day).map(([n, v]) => [+n, v.m]).filter(([n, m]) => m && !other.has(n));
    const counts = new Map();
    for (const [, m] of this.machines) counts.set(m, (counts.get(m) || 0) + 1);
    this.models = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
    $("#impDate").textContent = `${F.doc.floors.length > 1 ? F.layout.name + "・" : ""}${F.date} の ${this.machines.length}台で割り当て${other.size ? `（ほかのフロアの${other.size}台を除く）` : ""}`;
    this.svg = $("#impSvg");
    this.world = $("#impWorld");
    this.layer = $("#impBanks");
    if (!this.bound) { this.bind(); this.bound = true; }
    this.banks = JSON.parse(JSON.stringify(F.layout.banks || []));
    const opt = F.layout.bank_options || {};
    $("#optBottomUp").checked = opt.bottom_up ?? true;
    $("#optRightFirst").checked = opt.right_first ?? true;
    this.sel = null;
    this.clearEraseUndo();
    this.canvas = null; this.src = null; this.ocrK = 1; this.info = null;
    this.render();
    const gen = this.gen;
    // 今の背景画像があれば、それから始める（台の位置とずれないよう、同じ画像の上で作り直す）
    const img = F.image, bg = F.layout.background;
    if (img && bg) {
      try {
        const el = await loadImage(img.url);
        if (gen !== this.gen || $("#fmImport").hidden) return;
        this.canvas = scaled(el, el.naturalWidth, el.naturalHeight); this.src = this.canvas; this.ocrK = 1; smallCache = null;
        this.info = img.url.startsWith("data:") ? { ...img } : null;
      } catch (e) { this.canvas = null; }
    }
    this.setTool("select");
    requestAnimationFrame(() => this.fit());
    this.status(this.canvas ? "「自動で読み取る」を押すか、道具で列や円卓を追加してください。"
      : "まず「マップ画像を選ぶ」で、ホールのフロアマップ画像（スクリーンショットなど）を選んでください。");
    this.refresh();
  },
  close() {
    this.gen = (this.gen || 0) + 1;
    $("#fmImport").hidden = true;
    // 大きい画像と文字認識の部品は、閉じたら手放す（文字認識のデータはブラウザに残るので、次は速く始まる）
    this.canvas = this.src = null; this.info = null; smallCache = null; this._url = null; this._urlFor = null;
    if (workerP) { const w = workerP; workerP = null; w.then(x => x.terminate()).catch(() => {}); }
    this.clearEraseUndo();
    if (!window.Floor.full) document.body.classList.remove("fm-noscroll");
  },
  status(t) { $("#impStatus").textContent = t; },
  clearEraseUndo() { this.eraseUndo = null; $("#impUndoErase").hidden = true; },

  fit() {
    if (!this.canvas) { this.render(); return; }
    const r = this.svg.getBoundingClientRect();
    this.k = Math.max(0.02, Math.min((r.width - 24) / this.canvas.width, (Math.max(r.height, 120) - 60) / this.canvas.height));
    this.tx = (r.width - this.canvas.width * this.k) / 2;
    this.ty = Math.max(50, (r.height - this.canvas.height * this.k) / 2);
    this.render();
  },
  toImg(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.tx) / this.k, y: (e.clientY - r.top - this.ty) / this.k, sx: e.clientX - r.left, sy: e.clientY - r.top };
  },
  refresh() {
    clearTimeout(this._t);
    this._t = setTimeout(() => {
      const res = this.banks.length ? assignNumbers(this.banks, this.machines, $("#optBottomUp").checked, $("#optRightFirst").checked)
        : { assign: {}, rest: [], summary: [] };
      this.assign = res.assign; this.summary = res.summary; this.rest = res.rest;
      this.render(); this.renderList(); this.renderSummary(); this.renderEditor();
    }, 80);
  },
  label(b, i) {
    const n = (this.assign[i] || []).length;
    if (!b.model) return "未設定";
    if (b.model === OTHER) return `その他 ${n}`;
    return `${String(b.model).replace(/^(Lスマスロ|Lパチスロ|スマスロ|パチスロ|スロット)/, "").slice(0, 7)} ${n}`;
  },

  render() {
    if (!this.world) return;
    const parts = [];
    // 背景の画像は1つの要素を使い回す（大きい画像を毎回読み直さない）
    const im = $("#impImg");
    if (this.canvas) {
      const url = this.imageUrl();
      if (im.getAttribute("href") !== url) im.setAttribute("href", url);
      im.setAttribute("width", this.canvas.width); im.setAttribute("height", this.canvas.height);
      im.style.display = "";
    } else { im.removeAttribute("href"); im.style.display = "none"; }
    const fs = 12 / this.k;
    this.banks.forEach((b, i) => {
      const cls = ["bank", !b.model ? "unset" : b.model === OTHER ? "other" : "", i === this.sel ? "sel" : ""].join(" ");
      if (b.kind === "round" && b.a0 != null && b.a1 != null) {
        const rad = d => d * Math.PI / 180;
        const span = ((b.a1 - b.a0) % 360 + 360) % 360 || 360;
        const p0 = [b.cx + b.r * Math.cos(rad(b.a0)), b.cy + b.r * Math.sin(rad(b.a0))];
        const p1 = [b.cx + b.r * Math.cos(rad(b.a0 + span)), b.cy + b.r * Math.sin(rad(b.a0 + span))];
        const mid = rad(b.a0 + span / 2);
        parts.push(`<g class="${cls}" data-b="${i}"><circle cx="${b.cx}" cy="${b.cy}" r="${b.r}" style="fill:transparent;stroke-opacity:.25"/>
          <path class="arcline" d="M${p0[0]} ${p0[1]} A${b.r} ${b.r} 0 ${span > 180 ? 1 : 0} 1 ${p1[0]} ${p1[1]}"/>
          <text x="${b.cx + b.r * 0.72 * Math.cos(mid)}" y="${b.cy + b.r * 0.72 * Math.sin(mid)}" font-size="${fs}">${esc(this.label(b, i))}</text></g>`);
      } else if (b.kind === "round") {
        parts.push(`<g class="${cls}" data-b="${i}"><circle cx="${b.cx}" cy="${b.cy}" r="${b.r}"/>
          <text x="${b.cx}" y="${b.cy}" font-size="${fs}">${esc(this.label(b, i))}</text></g>`);
      } else {
        const w = b.x1 - b.x0, h = b.y1 - b.y0, vert = h > w;
        let arrow = "";
        if ((this.assign[i] || []).length > 1) {
          const off = 3 / this.k;
          if (vert) {
            const [a, z] = b.reverse ? [b.y1 - off, b.y0 + off] : [b.y0 + off, b.y1 - off];
            const s = Math.sign(z - a);
            arrow = `<path class="arrow" d="M${b.x1 + off} ${a} L${b.x1 + off} ${z} M${b.x1} ${z - s * off * 1.5} L${b.x1 + off} ${z} L${b.x1 + 2 * off} ${z - s * off * 1.5}"/>`;
          } else {
            const [a, z] = b.reverse ? [b.x1 - off, b.x0 + off] : [b.x0 + off, b.x1 - off];
            const s = Math.sign(z - a);
            arrow = `<path class="arrow" d="M${a} ${b.y1 + off} L${z} ${b.y1 + off} M${z - s * off * 1.5} ${b.y1} L${z} ${b.y1 + off} L${z - s * off * 1.5} ${b.y1 + 2 * off}"/>`;
          }
        }
        parts.push(`<g class="${cls}" data-b="${i}"><rect x="${b.x0}" y="${b.y0}" width="${w}" height="${h}" rx="${2 / this.k}"/>${arrow}
          <text x="${b.x0 + w / 2}" y="${b.y0 + h / 2}" font-size="${Math.min(fs, h * 0.8)}">${esc(this.label(b, i))}</text></g>`);
      }
    });
    this.arcPts.forEach((p, k) => parts.push(`<circle class="arcpt" cx="${p.x}" cy="${p.y}" r="${7 / this.k}"/>
      <text x="${p.x + 10 / this.k}" y="${p.y - 10 / this.k}" font-size="${13 / this.k}" fill="#c23b3b" font-weight="700">${k + 1}</text>`));
    this.layer.innerHTML = parts.join("");
    this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    $("#bankCount").textContent = this.banks.length ? `${this.banks.length}個` : "";
    $("#impEmpty").hidden = !!this.canvas;
  },
  imageUrl() {
    if (!this._url || this._urlFor !== this.canvas) {
      this._url = this.info ? this.info.url : this.canvas.toDataURL("image/jpeg", 0.85);
      this._urlFor = this.canvas;
    }
    return this._url;
  },

  renderList() {
    $("#bankList").innerHTML = this.banks.map((b, i) => {
      const nums = this.assign[i] || [];
      const name = !b.model ? `<span class="unset">未設定</span>` : b.model === OTHER ? "その他" : esc(b.model);
      return `<li data-b="${i}" class="${i === this.sel ? "sel" : ""}"><span class="k">${b.kind === "round" ? "円卓" : "列"}</span>
        <span>${name}</span><span class="r">${nums.length ? `${nums[0]}〜 ${nums.length}台` : "-"}</span></li>`;
    }).join("") || `<li class="none">まだありません</li>`;
    $$("#bankList li[data-b]").forEach(li => li.onclick = () => this.select(+li.dataset.b, true));
  },
  renderSummary() {
    const placed = new Set(this.summary.map(s => s[0]));
    const items = this.summary.map(([m, n, cap]) =>
      `<li class="${n !== cap ? "bad" : ""}"><span>${esc(m)}</span><span class="n">${n} / ${cap}</span></li>`);
    const missing = this.models.filter(([m]) => !placed.has(m));
    if (missing.length) {
      items.push(`<li class="sub">列が無い機種（その他の枠に入るか未配置）</li>`,
        ...missing.map(([m, n]) => `<li><span>${esc(m)}</span><span class="n">${n}台</span></li>`));
    }
    if (this.rest.length) items.push(`<li class="bad"><span>未配置</span><span class="n">${this.rest.length}台</span></li>`);
    $("#impSummary").innerHTML = items.join("") || `<li class="sub">列や円卓を追加すると、ここに台数が出ます。</li>`;
    const placedN = this.machines.length - this.rest.length - sum(missing.map(m => m[1])) + 0;
    $("#impCountNote").textContent = this.banks.length ? `${Math.max(0, this.machines.length - this.unplacedCount())}／${this.machines.length}台を配置` : "";
    void placedN;
  },
  unplacedCount() {
    const inBanks = new Set(Object.values(this.assign).flat());
    return this.machines.filter(([n]) => !inBanks.has(n)).length;
  },
  renderEditor() {
    const b = this.banks[this.sel];
    $("#bankEdit").hidden = !b;
    $("#impSide").classList.toggle("has-sel", !!b);
    if (!b) return;
    let names = this.models.map(m => m[0]);
    if (b.ranked && b.ranked.length) names = [...b.ranked.filter(n => names.includes(n)), ...names.filter(n => !b.ranked.includes(n))];
    $("#bankModel").innerHTML = [`<option value="">（未設定）</option>`, `<option value="${esc(OTHER)}">（その他・小さい枠の並び）</option>`,
      ...names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`)].join("");
    if (b.model && b.model !== OTHER && !names.includes(b.model)) {
      $("#bankModel").insertAdjacentHTML("beforeend", `<option value="${esc(b.model)}">${esc(b.model)}（この日のデータに無い機種）</option>`);
    }
    $("#bankModel").value = b.model || "";
    $("#bankOcr").textContent = b.ocr ? `読み取った文字：${b.ocr}` : "";
    $("#bankCount2").value = b.count || "";
    $("#bankRev").checked = !!b.reverse;
    $("#bankRound").hidden = b.kind === "round";
    $("#arcBox").hidden = b.kind !== "round";
    $("#arcA0").value = b.a0 ?? "";
    $("#arcA1").value = b.a1 ?? "";
  },
  select(i, center = false) {
    this.sel = i;
    this.render(); this.renderList(); this.renderEditor();
    if (center && i != null) {
      const b = this.banks[i];
      const r = this.svg.getBoundingClientRect();
      const [cx, cy] = b.kind === "round" ? [b.cx, b.cy] : [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      this.tx = r.width / 2 - cx * this.k; this.ty = r.height / 2 - cy * this.k;
      this.render();
    }
  },
  addBank(b) {
    this.banks.push(b);
    this.sel = this.banks.length - 1;
    this.refresh();
  },
  del() {
    if (this.sel == null) return;
    this.banks.splice(this.sel, 1);
    this.sel = null;
    this.refresh();
  },
  setTool(t) {
    this.tool = t;
    this.arcPts = [];
    $$("#impTools button").forEach(x => x.setAttribute("aria-checked", x.dataset.tool === t));
    this.svg.classList.toggle("drawing", t !== "select");
    this.status({
      select: "列や円卓をタップで選び、ドラッグで動かせます。何もない所をドラッグすると画面が動きます（2本指で拡大縮小）。",
      click: "機種名が書かれた帯をクリック（タップ）すると、帯の大きさを自動で見つけて追加します。",
      row: "帯の左上から右下までドラッグして、列を描きます。",
      round: "円卓の中心からドラッグして、円を描きます。円卓の一部（弧）だけのときは、右の「台を並べる範囲」で上・下・左・右を選びます。",
      arc4: "弧の形の帯の4つの角（内側の2つと外側の2つ）を順にクリックすると、その弧に沿って台を並べます。",
      erase: "消したい所をドラッグで囲むと、中にある列・円卓をまとめて削除します（別レートのコーナーなどに）。",
    }[t]);
  },

  /* 表示・保存する画像（canvas）と、文字を読むための大きい画像（src。長辺 8000px まで）。ocrK は src ÷ canvas の倍率 */
  setSource(big, canvas, info) {
    const bw = big.naturalWidth || big.width, bh = big.naturalHeight || big.height;
    const g = Math.min(1, 8000 / Math.max(bw, bh), Math.sqrt(MAX_PIXELS / (bw * bh)));
    this.src = g < 1 ? scaled(big, bw * g, bh * g) : big;
    this.ocrK = (this.src.naturalWidth || this.src.width) / canvas.width;
    this.canvas = canvas; this.info = info; smallCache = null;
  },
  ocr(boxes, onStep) {
    const k = this.ocrK || 1;
    return ocrBoxes(this.src || this.canvas, boxes.map(b => b.map(v => v * k)), onStep);
  },

  /* 1枚目の画像 */
  async choose(file) {
    if (!file) return;
    if (this.banks.length && !(await window.Floor.confirm("画像を変える", "今の列・円卓をすべて消して、新しい画像で始めますか？", "始める", true))) return;
    try {
      this.status("画像を読み込んでいます…");
      const gen = ++this.gen;
      const img = await fileToImage(file);
      if (gen !== this.gen) return;
      this.clearEraseUndo();
      const { canvas, info } = toStored(img);
      this.setSource(img, canvas, info);
      this.banks = []; this.sel = null;
      this.fit(); this.refresh();
      this.status("「自動で読み取る」を押すか、道具で列や円卓を追加してください。同じフロアの続きの画像があれば「＋右に画像」「＋下に画像」でつなげます。");
    } catch (err) { this.status(`画像を読み込めませんでした：${err.message}`); }
  },
  /* 2枚目以降を右か下につなげる（同じフロアが2枚に分かれているとき）。今の列・円卓の位置はそのまま */
  async join(file, side) {
    if (!file) return;
    if (!this.canvas) return window.Floor.toast("先に1枚目のマップ画像を選んでください");
    try {
      this.status("画像をつなげています…");
      const gen = ++this.gen;
      const img = await fileToImage(file);
      if (gen !== this.gen) return;
      this.clearEraseUndo();
      // 文字を読むための大きい画像どうしをつなげる（保存する画像は、そこから縮めて作る）
      const joined = stitch(this.src, img, side);
      const { canvas, info } = toStored(joined);
      // 保存する画像の大きさが変わった分だけ、列・円卓の位置も合わせる
      const f = this.ocrK * joined.baseScale * canvas.width / joined.width;
      if (Math.abs(f - 1) > 0.001) for (const b of this.banks) {
        for (const k of ["x0", "y0", "x1", "y1", "cx", "cy", "r", "w"]) if (typeof b[k] === "number") b[k] *= f;
      }
      this.setSource(joined, canvas, info);
      this.fit(); this.refresh();
      this.status(`画像を${side === "right" ? "右" : "下"}につなげました（${canvas.width}×${canvas.height}px）。もう1枚あれば続けてつなげられます。`);
    } catch (err) { this.status(`画像をつなげられませんでした：${err.message}`); }
  },

  /* 自動で読み取る：帯を検出 → 文字認識 → 機種名と照合。機種が分かった帯だけ使う */
  async read() {
    if (!this.canvas) return window.Floor.toast("先にマップ画像を選んでください");
    if (this.banks.length && !(await window.Floor.confirm("自動で読み取る", "今の列・円卓を消して、読み取り結果に置き換えますか？", "置き換える", true))) return;
    const btn = $("#impRead");
    btn.disabled = true;
    try {
      this.status("機種名の帯を探しています…");
      await new Promise(r => setTimeout(r, 30));
      const boxes = splitDoubleBoxes(findBoxes(this.canvas));
      if (!boxes.length) { this.status("帯が見つかりませんでした。「帯をクリック」や「列を描く」で1本ずつ追加してください。"); return; }
      this.status(`${boxes.length}本の帯が見つかりました。文字認識の準備をしています（初回は部品の読み込みに少し時間がかかります）…`);
      ocrProgress = m => {
        if (m.status === "loading language traineddata" || m.status === "loading tesseract core") {
          this.status(`文字認識の準備をしています… ${Math.round((m.progress || 0) * 100)}%`);
        }
      };
      const gen = this.gen;
      const texts = await this.ocr(boxes, (i, n) => this.status(`${boxes.length}本の帯の文字を読んでいます…（${i + 1}／${n}）`));
      if (gen !== this.gen) return;
      this.clearEraseUndo();
      const models = this.models.map(m => m[0]);
      const banks = [];
      boxes.forEach(([x0, y0, x1, y1], i) => {
        const m = bestModelFromOcr(texts[i], models);
        if (m) banks.push(normalizeBank({ kind: "row", x0, y0, x1, y1, model: m, count: null, reverse: false, ocr: texts[i] }));
      });
      this.banks = banks; this.sel = null;
      this.status(`${boxes.length}本の帯のうち、${banks.length}本の機種を読み取りました。足りない帯は「帯をクリック」で追加、円卓は輪の中の帯を選んで「円卓にする」。右の台数が赤い所を確認してください。`);
      this.refresh();
    } catch (err) {
      this.status(`読み取れませんでした：${err.message}　道具で1本ずつ追加できます。`);
    } finally {
      ocrProgress = null;
      btn.disabled = false;
    }
  },
  async clickAdd(p) {
    this.status("帯を探しています…");
    const box = regionAt(this.canvas, p.x, p.y);
    if (!box) return this.status("帯が見つかりませんでした。「列を描く」でドラッグしてください。");
    const models = this.models.map(m => m[0]);
    const b = { kind: "row", x0: box[0], y0: box[1], x1: box[2], y1: box[3], model: "", count: null, reverse: false };
    this.addBank(b);
    this.status("帯を追加しました。機種名を読んでいます…");
    try {
      const gen = this.gen;
      const [text] = await this.ocr([box]);
      if (gen !== this.gen || !this.banks.includes(b)) return;
      b.ocr = text;
      b.ranked = text ? rankedModels(text, models).slice(0, 8) : [];
      b.model = bestModelFromOcr(text, models, 0.45) || b.model;
      this.refresh();
      this.status(b.model ? `「${b.model}」として追加しました。違っていたら「機種」で直してください。`
        : "追加しました。「機種」で機種を選んでください（読み取った文字に近い順です）。");
    } catch (err) {
      this.status("追加しました。「機種」で機種を選んでください。");
    }
  },

  async build() {
    if (!this.canvas) return window.Floor.toast("先にマップ画像を選んでください");
    if (!this.banks.length) return window.Floor.toast("列や円卓がまだありません");
    const unset = this.banks.filter(b => !b.model).length;
    if (unset && !(await window.Floor.confirm("機種が未設定の枠があります", `${unset}個の枠は機種が未設定のため使われません。このまま作りますか？`, "作る"))) return;
    const bottomUp = $("#optBottomUp").checked, rightFirst = $("#optRightFirst").checked;
    const res = buildLayout(this.banks, this.machines, bottomUp, rightFirst);
    if (!res.cells.length) return window.Floor.toast("台番号を割り当てられた枠がありません。枠の「機種」を選んでください");
    const F = window.Floor, now = F.layout.cells.length;
    if (now && !(await F.confirm("配置を作る", `今の配置（${now}台）を、この結果（${res.cells.length}台）で置き換えますか？（保存するまでは元に戻せます）`, "置き換える", true))) return;
    // 読み取りの途中の値（ocr・候補）は保存しない
    const banks = this.banks.map(b => {
      const o = { kind: b.kind, model: b.model || "", count: b.count || null, reverse: !!b.reverse };
      for (const k of ["x0", "y0", "x1", "y1", "cx", "cy", "r", "a0", "a1", "w"]) if (b[k] != null) o[k] = r1(b[k]);
      return o;
    });
    window.Floor.applyImport({ ...res, banks, options: { bottom_up: bottomUp, right_first: rightFirst } },
      this.info || { w: this.canvas.width, h: this.canvas.height });
    this.close();
    window.Floor.toast(`${res.cells.length}台を配置しました${res.rest.length ? `（未配置 ${res.rest.length}台）` : ""}。確認して「保存」してください`);
  },

  /* 弧の形の帯の4つの角（内側2つ・外側2つ）から、中心・半径・角度の範囲を出す */
  arcFromCorners(P) {
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const pairs = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    let best = null;
    for (const [s1, s2] of pairs) {
      const cost = d(P[s1[0]], P[s1[1]]) + d(P[s2[0]], P[s2[1]]);
      if (!best || cost < best.cost) best = { cost, s1, s2 };
    }
    const [a, b] = best.s1.map(i => P[i]), [c, e] = best.s2.map(i => P[i]);
    const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: e.x - c.x, y: e.y - c.y };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-6) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    const O = { x: a.x + t * r.x, y: a.y + t * r.y };
    const rad = P.reduce((acc, p) => acc + d(p, O), 0) / 4;
    const ang = p => (Math.atan2(p.y - O.y, p.x - O.x) * 180 / Math.PI + 360) % 360;
    const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, m2 = { x: (c.x + e.x) / 2, y: (c.y + e.y) / 2 };
    let a0 = ang(m1), a1 = ang(m2);
    let span = (a1 - a0 + 360) % 360;
    if (span > 180) { [a0, a1] = [a1, a0]; span = 360 - span; }
    if (rad > 20000 || span < 3) return null;
    return { cx: O.x, cy: O.y, r: rad, a0: Math.round(a0), a1: Math.round(a0 + span) };
  },

  zoomAt(f, sx, sy) {
    const r = this.svg.getBoundingClientRect();
    if (sx == null) { sx = r.width / 2; sy = r.height / 2; }
    const nk = Math.min(Math.max(this.k * f, 0.05), 12);
    this.tx = sx - (sx - this.tx) * (nk / this.k);
    this.ty = sy - (sy - this.ty) * (nk / this.k);
    this.k = nk;
    this.render();
  },

  bind() {
    const svg = this.svg;
    $("#impBack").onclick = () => this.close();
    $("#impFile").onchange = e => { this.choose(e.target.files[0]); e.target.value = ""; };
    $("#impFileRight").onchange = e => { this.join(e.target.files[0], "right"); e.target.value = ""; };
    $("#impFileBelow").onchange = e => { this.join(e.target.files[0], "below"); e.target.value = ""; };
    $("#impRead").onclick = () => this.read();
    $("#impBuild").onclick = () => this.build();
    $("#impFit").onclick = () => this.fit();
    $("#impZoomIn").onclick = () => this.zoomAt(1.3);
    $("#impZoomOut").onclick = () => this.zoomAt(1 / 1.3);
    $("#optBottomUp").onchange = $("#optRightFirst").onchange = () => this.refresh();
    $$("#impTools button").forEach(b => b.onclick = () => this.setTool(b.dataset.tool));
    $("#bankModel").onchange = () => { const b = this.banks[this.sel]; if (b) { b.model = $("#bankModel").value; this.refresh(); } };
    $("#bankCount2").onchange = () => { const b = this.banks[this.sel]; if (b) { const v = Math.floor(+$("#bankCount2").value); b.count = v > 0 && v < 1000 ? v : null; this.refresh(); } };
    $("#bankRev").onchange = () => { const b = this.banks[this.sel]; if (b) { b.reverse = $("#bankRev").checked; this.refresh(); } };
    $("#bankDel").onclick = () => this.del();
    $("#bankClose").onclick = () => this.select(null);
    const presets = { all: [null, null], top: [225, 315], right: [315, 45], bottom: [45, 135], left: [135, 225] };
    $$("#arcPre button").forEach(btn => btn.onclick = () => {
      const b = this.banks[this.sel];
      if (!b) return;
      [b.a0, b.a1] = presets[btn.dataset.a];
      this.refresh();
    });
    const onArc = () => {
      const b = this.banks[this.sel];
      if (!b) return;
      const a0 = $("#arcA0").value, a1 = $("#arcA1").value;
      if (a0 === "" || a1 === "") { b.a0 = b.a1 = null; } else { b.a0 = +a0; b.a1 = +a1; }
      this.refresh();
    };
    $("#arcA0").onchange = onArc;
    $("#arcA1").onchange = onArc;
    $("#bankRound").onclick = () => {
      if (this.sel == null) return;
      this.sel = mergeToRound(this.banks, this.sel);
      this.refresh();
      this.status("円卓にしました。大きさがずれていたら削除して「円卓を描く」で描き直せます。");
    };

    svg.addEventListener("wheel", e => {
      e.preventDefault();
      const p = this.toImg(e);
      this.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.sx, p.sy);
    }, { passive: false });

    svg.addEventListener("pointerdown", e => {
      if (!this.canvas) return;
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 指が離れた直後など */ }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        // 2本指：拡大縮小と移動
        if (this.drag && this.drag.el) this.drag.el.remove();
        if (this.drag && this.drag.mode === "move") Object.assign(this.banks[this.drag.i], this.drag.orig);
        this.drag = null;
        const [a, b] = [...this.pointers.values()];
        const r = svg.getBoundingClientRect();
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, k: this.k, tx: this.tx, ty: this.ty };
        this.render();
        return;
      }
      if (this.pointers.size > 2) return;
      const p = this.toImg(e);
      const g = e.target.closest(".bank");
      if (e.button === 1) { this.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, tx: this.tx, ty: this.ty }; return; }
      if (this.tool === "select") {
        if (g) {
          const i = +g.dataset.b;
          if (this.sel !== i) this.select(i);
          this.drag = { mode: "move", i, p, orig: { ...this.banks[i] }, moved: false };
        } else this.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, tx: this.tx, ty: this.ty, click: true };
      } else if (this.tool === "arc4" || this.tool === "click") {
        this.drag = { mode: "tap", sx: e.clientX, sy: e.clientY, p, g, tx: this.tx, ty: this.ty };
      } else {
        const el = document.createElementNS(SVGNS, this.tool === "round" ? "circle" : "rect");
        el.setAttribute("class", this.tool === "erase" ? "band erase" : "band");
        el.setAttribute("vector-effect", "non-scaling-stroke");
        this.world.appendChild(el);
        this.drag = { mode: this.tool, p, el };
      }
    });
    svg.addEventListener("pointermove", e => {
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const r = svg.getBoundingClientRect();
        const pc = this.pinch;
        const nk = Math.min(Math.max(pc.k * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(pc.d, 1), 0.05), 12);
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        this.k = nk;
        this.tx = mx - (pc.mx - pc.tx) * (nk / pc.k);
        this.ty = my - (pc.my - pc.ty) * (nk / pc.k);
        this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
        return;
      }
      const d = this.drag;
      if (!d) return;
      const p = this.toImg(e);
      if (d.mode === "pan" || d.mode === "tap") {
        if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) { d.click = false; if (d.mode === "tap") d.mode = "pan"; }
        if (d.mode === "pan") {
          this.tx = d.tx + (e.clientX - d.sx); this.ty = d.ty + (e.clientY - d.sy);
          this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
        }
      } else if (d.mode === "move") {
        const b = this.banks[d.i], o = d.orig, dx = p.x - d.p.x, dy = p.y - d.p.y;
        if (Math.abs(dx) + Math.abs(dy) > 3 / this.k) d.moved = true;
        if (!d.moved) return;
        for (const k of ["x0", "x1", "cx"]) if (k in o) b[k] = o[k] + dx;
        for (const k of ["y0", "y1", "cy"]) if (k in o) b[k] = o[k] + dy;
        this.render();
      } else if (d.mode === "row" || d.mode === "erase") {
        d.el.setAttribute("x", Math.min(p.x, d.p.x)); d.el.setAttribute("y", Math.min(p.y, d.p.y));
        d.el.setAttribute("width", Math.abs(p.x - d.p.x)); d.el.setAttribute("height", Math.abs(p.y - d.p.y));
      } else if (d.mode === "round") {
        d.el.setAttribute("cx", d.p.x); d.el.setAttribute("cy", d.p.y);
        d.el.setAttribute("r", Math.hypot(p.x - d.p.x, p.y - d.p.y));
      }
    });
    const end = e => {
      this.pointers.delete(e.pointerId);
      if (this.pinch) { if (this.pointers.size < 2) this.pinch = null; this.render(); return; }
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (e.type === "pointercancel") { if (d.el) d.el.remove(); this.render(); return; }
      const p = this.toImg(e);
      const prevModel = this.sel != null && this.banks[this.sel] ? this.banks[this.sel].model || "" : "";
      if (d.mode === "pan") { if (d.click) this.select(null); }
      else if (d.mode === "move") { if (d.moved) this.refresh(); }
      else if (d.mode === "tap") {
        if (this.tool === "click") {
          if (d.g) this.select(+d.g.dataset.b);
          else this.clickAdd(d.p);
        } else {
          this.arcPts.push({ x: d.p.x, y: d.p.y });
          if (this.arcPts.length < 4) {
            this.render();
            return this.status(`弧の角を${this.arcPts.length}つ置きました。残り${4 - this.arcPts.length}つ（帯の内側の2つの角と外側の2つの角。順番は自由）。`);
          }
          const arc = this.arcFromCorners(this.arcPts);
          this.arcPts = [];
          if (!arc) { this.render(); return this.status("弧として計算できませんでした。帯の4つの角をもう一度クリックしてください。"); }
          this.addBank({ kind: "round", ...arc, model: prevModel, count: null, reverse: false });
          this.status(`弧を追加しました（${arc.a0}°〜${arc.a1}°）。「機種」を選んでください。続けて次の弧の角をクリックできます。`);
        }
      } else if (d.mode === "erase") {
        d.el.remove();
        const x0 = Math.min(p.x, d.p.x), x1 = Math.max(p.x, d.p.x), y0 = Math.min(p.y, d.p.y), y1 = Math.max(p.y, d.p.y);
        const inside = b => { const [cx, cy] = b.kind === "round" ? [b.cx, b.cy] : [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1; };
        const n = this.banks.filter(inside).length;
        if (!n) return this.status("囲んだ中に列・円卓はありませんでした。");
        this.eraseUndo = JSON.parse(JSON.stringify(this.banks));
        this.banks = this.banks.filter(b => !inside(b));
        this.sel = null;
        this.refresh();
        this.status(`${n}個の列・円卓を削除しました。「削除を戻す」で戻せます。`);
        $("#impUndoErase").hidden = false;
      } else if (d.mode === "row") {
        d.el.remove();
        if (Math.abs(p.x - d.p.x) < 3 || Math.abs(p.y - d.p.y) < 2) return;
        this.addBank({ kind: "row", x0: Math.min(p.x, d.p.x), y0: Math.min(p.y, d.p.y), x1: Math.max(p.x, d.p.x), y1: Math.max(p.y, d.p.y),
          model: prevModel, count: null, reverse: false });
      } else if (d.mode === "round") {
        d.el.remove();
        const r = Math.hypot(p.x - d.p.x, p.y - d.p.y);
        if (r < 4) return;
        this.addBank({ kind: "round", cx: d.p.x, cy: d.p.y, r, model: prevModel, count: null, reverse: false });
      }
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    $("#impUndoErase").onclick = () => {
      if (!this.eraseUndo) return;
      this.banks = this.eraseUndo; this.eraseUndo = null; this.sel = null;
      $("#impUndoErase").hidden = true;
      this.refresh();
      this.status("削除を元に戻しました。");
    };
    document.addEventListener("keydown", e => {
      if ($("#fmImport").hidden || !$("#fmModal").hidden || e.target.matches("input, select, textarea")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && this.sel != null) { e.preventDefault(); this.del(); }
      if (e.key === "Escape") {
        if (this.arcPts.length) { this.arcPts = []; this.render(); this.status("角の指定をやり直します。"); }
        else if (this.sel != null) this.select(null);
      }
    });
    window.addEventListener("resize", () => { if (!$("#fmImport").hidden) this.render(); });
  },
};

window.Importer = Importer;
// テスト用（ブラウザのコンソールから確かめられるように）
window.FloorImportLib = { ocrBoxes, normName, matchModel, ocrScore, bestModelFromOcr, findBoxes, regionAt, splitDoubleBoxes, assignNumbers, buildLayout, allocate, orderBanks, makeRound };
})();
