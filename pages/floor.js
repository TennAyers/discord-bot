/* フロアマップ（デスクトップ版と同じ方式）：表示・拡大縮小・台の詳細・配置の編集
 * 台の配置は「マス」で持つ（1マス = 横60・縦50）。島の形（四角・円卓）と背景のマップ画像を重ねて表示する。 */
(() => {
"use strict";

const SVGNS = "http://www.w3.org/2000/svg";
const PREFIXES = ["Lスマスロ", "Lパチスロ", "スマスロ", "パチスロ", "スロット"];
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const LEVELS = [[3000, "#ff2a2a", "3000枚以上"], [1500, "#ff9a1f", "1500枚以上"], [750, "#ffef3a", "750枚以上"]];
const COLORS = { normal: "#cfe0f1", nodata: "#ffffff" };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDiff(v) { return v == null ? "-" : (v > 0 ? "+" : "") + Number(v).toLocaleString("ja-JP"); }
function fmtNum(v) { return v == null ? "-" : Number(v).toLocaleString("ja-JP"); }
function isoToDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function shortDate(iso) { const d = isoToDate(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : "--/--"; }
function shortName(n) {
  let s = String(n || "");
  for (const p of PREFIXES) if (s.startsWith(p) && s.length > p.length) { s = s.slice(p.length); break; }
  if (/^L./.test(s) && s.length > 2) s = s.slice(1);
  return s.replace(/^[\s　]+|[\s　]+$/g, "");
}
function seqFrom(start, count, skip49) {
  const out = [];
  for (let k = start; out.length < count && k < start + 100000; k++) {
    if (!(skip49 && /[49]/.test(String(k)))) out.push(k);
  }
  return out;
}
const isTouch = () => window.matchMedia("(pointer: coarse)").matches;
const isNarrow = () => window.matchMedia("(max-width: 760px), (orientation: landscape) and (max-height: 500px)").matches;

/* ---------- サーバーとのやりとり ---------- */
async function http(url, options = {}) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
const api = {
  load: id => http(`/api/halls/${id}/floor`),
  day: (id, date) => http(`/api/halls/${id}/floor/day?date=${encodeURIComponent(date)}`),
  history: (id, num, date) => http(`/api/halls/${id}/floor/history?num=${encodeURIComponent(num)}&date=${encodeURIComponent(date)}&n=10`),
  analyzed: (id, date) => http(`/api/halls/${id}/daily?date=${encodeURIComponent(date)}`),
  save: (id, doc) => http(`/api/halls/${id}/floor`, { method: "PUT", body: JSON.stringify({ doc }) }),
  image: (id, floorId, data) => http(`/api/halls/${id}/floor/image`, { method: "PUT", body: JSON.stringify({ floorId, image_data: data }) }),
};

/* ---------- お知らせ ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#fmToast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

/* ---------- ダイアログ（入力欄つき） ---------- */
function dialog({ title, body = "", fields = [], ok = "OK", cancel = "キャンセル", alt = null, danger = false }) {
  return new Promise(resolve => {
    const modal = $("#fmModal");
    $("#dlgTitle").textContent = title;
    const b = $("#dlgBody");
    b.innerHTML = body ? `<p style="margin:0">${body}</p>` : "";
    for (const f of fields) {
      const id = "f_" + f.name;
      if (f.type === "radio") {
        b.insertAdjacentHTML("beforeend", `<div class="seg" data-name="${f.name}">${f.options.map(o =>
          `<button type="button" role="radio" data-v="${esc(o[0])}" aria-checked="${o[0] === f.value}">${esc(o[1])}</button>`).join("")}</div>`);
      } else if (f.type === "select") {
        b.insertAdjacentHTML("beforeend", `<label>${esc(f.label)}<select id="${id}">${f.options.map(o =>
          `<option value="${esc(o[0])}" ${o[0] === f.value ? "selected" : ""}>${esc(o[1])}</option>`).join("")}</select></label>`);
      } else if (f.type === "checkbox") {
        b.insertAdjacentHTML("beforeend", `<label class="check"><input type="checkbox" id="${id}" ${f.value ? "checked" : ""}> ${esc(f.label)}</label>`);
      } else {
        b.insertAdjacentHTML("beforeend", `<label>${esc(f.label)}<input id="${id}" type="${f.type || "text"}" value="${esc(f.value ?? "")}" ${f.min != null ? `min="${f.min}"` : ""} ${f.type === "number" ? 'inputmode="numeric"' : ""}></label>`);
      }
    }
    $$(".seg[data-name] button", b).forEach(btn => btn.onclick = () => {
      $$("button", btn.parentElement).forEach(x => x.setAttribute("aria-checked", x === btn));
    });
    $("#dlgOk").textContent = ok;
    $("#dlgOk").classList.toggle("danger", danger);
    $("#dlgCancel").textContent = cancel || "";
    $("#dlgCancel").hidden = cancel === null;
    $("#dlgAlt").textContent = alt || "";
    $("#dlgAlt").hidden = !alt;
    modal.hidden = false;
    const first = b.querySelector("input:not([type=checkbox])");
    if (!isTouch()) setTimeout(() => (first || $("#dlgOk")).focus(), 30);
    const done = val => { modal.hidden = true; $("#fmDialog").onsubmit = null; $("#dlgCancel").onclick = null; $("#dlgAlt").onclick = null; resolve(val); };
    $("#dlgAlt").onclick = () => done("alt");
    $("#fmDialog").onsubmit = e => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        if (f.type === "radio") out[f.name] = $(`.seg[data-name="${f.name}"] [aria-checked="true"]`, b)?.dataset.v;
        else if (f.type === "checkbox") out[f.name] = $("#f_" + f.name).checked;
        else out[f.name] = $("#f_" + f.name).value;
      }
      done(out);
    };
    $("#dlgCancel").onclick = () => done(null);
    // Esc はダイアログを閉じるだけ（全画面の解除などには伝えない）
    modal.onkeydown = e => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
  });
}
const confirmBox = (title, body, ok = "OK", danger = false) => dialog({ title, body, ok, danger }).then(v => v !== null);

/* ---------- 読み込んだファイルの配置を、安全な形（数値と短い文字だけ）にそろえる ---------- */
const numOr = (v, d = 0) => (v !== null && v !== "" && Number.isFinite(+v) ? +v : d);
const validNum = v => /^\d{1,6}$/.test(String(v ?? "").trim());
function cleanShape(s) {
  if (!s || typeof s !== "object") return null;
  if (s.t === "rect") return { t: "rect", x: numOr(s.x), y: numOr(s.y), w: Math.max(1, numOr(s.w, 1)), h: Math.max(1, numOr(s.h, 1)) };
  if (s.t === "arc") {
    const a = v => (v == null || !Number.isFinite(+v) ? null : +v);
    return { t: "arc", cx: numOr(s.cx), cy: numOr(s.cy), r0: Math.max(0, numOr(s.r0)), r1: Math.max(1, numOr(s.r1, 1)), a0: a(s.a0), a1: a(s.a1) };
  }
  return null;
}
function cleanCell(c) {
  if (!c || typeof c !== "object") return null;
  const x = numOr(c.x, NaN), y = numOr(c.y, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 5000 || Math.abs(y) > 5000) return null;
  if (c.blank) return { blank: c.blank === "空き" ? "空き" : "柱", x, y };
  return validNum(c.num) ? { num: +c.num, x, y } : null;
}
function cleanFloor(f, i) {
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  return {
    id: String(f && f.id || "").replace(/[^\w-]/g, "").slice(0, 40) || `f${i + 1}`,
    name: String(f && f.name || "").trim().slice(0, 20) || `${i + 1}F`,
    cells: list(f && f.cells, 4000).map(cleanCell).filter(Boolean),
    labels: list(f && f.labels, 300).map(l => ({ text: String(l && l.text || "").trim().slice(0, 40), x: numOr(l && l.x), y: numOr(l && l.y) })).filter(l => l.text),
    shapes: list(f && f.shapes, 800).map(cleanShape).filter(Boolean),
  };
}

/* ---------- みんレポのデータから島を作る：番号が続いている台を1つの島に（長い列は機種の切れ目で20台前後に分ける） ---------- */
function groupIslands(nums, modelOf) {
  const runs = [];
  let cur = null;
  for (const n of nums) {
    // 4・9 を飛ばすホールもあるので、3つまでの飛びは同じ並びとみなす
    if (cur && n - cur[cur.length - 1] <= 3) cur.push(n);
    else { cur = [n]; runs.push(cur); }
  }
  const out = [];
  for (const run of runs) {
    let rest = run;
    while (rest.length > 26) {
      // 20台目の前後で機種が変わるところを探して切る
      let cut = 20;
      for (let d = 0; d <= 6; d++) {
        if (modelOf(rest[20 + d - 1]) !== modelOf(rest[20 + d])) { cut = 20 + d; break; }
        if (modelOf(rest[20 - d - 1]) !== modelOf(rest[20 - d])) { cut = 20 - d; break; }
      }
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    out.push(rest);
  }
  return out;
}

/* ---------- 画像を小さくして data URL にする ---------- */
function readImageFile(file, maxSide = 3000) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("画像を読み込めませんでした"));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("画像を読み込めませんでした"));
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        const f = Math.min(1, maxSide / Math.max(w, h));
        w = Math.round(w * f); h = Math.round(h * f);
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let url = cv.toDataURL("image/webp", 0.75);
        if (!url.startsWith("data:image/webp")) url = cv.toDataURL("image/jpeg", 0.8);
        // 大きすぎるときはもう少し小さくする
        if (url.length > 5.5 * 1024 * 1024 && maxSide > 1200) {
          readImageFile(file, Math.round(maxSide * 0.7)).then(resolve, reject);
          return;
        }
        resolve({ url, w, h });
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

const Floor = {
  CW: 60, CH: 50,
  hall: null, hallId: null, isOwner: false,
  doc: null, layout: { cells: [], labels: [], shapes: [], background: null }, images: {}, pendingData: {},
  /* 今のフロアの背景画像：読み込んだばかり（未保存）の画像か、保存済み・初期配置の画像 */
  get image() {
    const bg = this.layout && this.layout.background;
    if (!bg) return null;
    if (bg.pending) return this.pendingData[bg.pending] || null;
    return this.images[this.layout.id] || null;
  },
  dates: [], date: null, day: {}, totals: {}, analyzed: {},
  k: 1, tx: 24, ty: 24, mode: "both", edit: false,
  sel: new Set(), hilite: null, focusNum: null, dirty: false, undoStack: [], space: false, drag: null,
  calMonth: null, cellScale: 1, pick: null, floorIdx: 0, loadSeq: 0,
  pointers: new Map(), pinch: null,

  pref(key, def) { try { const v = localStorage.getItem("fm." + key); return v == null ? def : +v; } catch (e) { return def; } },
  setPref(key, v) { try { localStorage.setItem("fm." + key, v); } catch (e) { /* 保存できなくても動く */ } },

  /* ---------------- 起動・データ ---------------- */
  init() {
    if (this.svg) return;
    this.svg = $("#floor");
    this.world = $("#world");
    this.mode = ["both", "name", "diff"][this.pref("mode", 0)] || "both";
    $$("#showMode button").forEach(x => x.setAttribute("aria-checked", x.dataset.mode === this.mode));
    this.renderLegend();
    this.bindUI();
    this.renderEmpty();
  },

  /* ホールを開く（app.js の selectHall から呼ばれる） */
  async loadHall(hall) {
    this.init();
    const seq = ++this.loadSeq;
    this.hall = hall; this.hallId = hall.id;
    // 読み込みが終わるまでは、前のホールの「配置を編集」を出さない
    this.isOwner = false;
    $("#editToggle").hidden = true;
    this.pendingData = {}; this.rev = 0; this.baseDoc = null; this.baseImages = {};
    this.doc = null; this.layout = { cells: [], labels: [], shapes: [], background: null };
    this.day = {}; this.dates = []; this.date = null; this.analyzed = {}; this.totals = {};
    this.dirty = false; this.undoStack = []; this.sel.clear(); this.hilite = null; this.focusNum = null;
    if (this.edit) this.setEdit(false);
    this.closeDetail();
    this.status("読み込み中…");
    this.render();
    let r;
    try {
      r = await api.load(hall.id);
    } catch (err) {
      if (seq !== this.loadSeq) return;
      this.status("");
      this.renderEmpty(`フロアマップを読み込めませんでした：${esc(err.message)}`);
      return;
    }
    if (seq !== this.loadSeq) return;
    this.status("");
    this.isOwner = !!r.isOwner;
    $("#editToggle").hidden = !this.isOwner;
    if (r.cell) [this.CW, this.CH] = r.cell;
    this.doc = r.doc;
    this.source = r.source;
    this.images = r.images || {};
    this.dates = r.dates || [];
    this.totals = r.totals || {};
    this.date = this.dates[0] || null;
    this.useFloor(0, false);
    // 島の形が無い配置（以前の画面の台枠から変換したものなど）は、台の並びから作っておく
    for (const fl of this.doc.floors) if (fl.cells.length && !(fl.shapes && fl.shapes.length)) fl.shapes = shapesFromCells(fl.cells, this.CW, this.CH);
    this.markBase();
    this.scrollMapIntoView();
    await this.loadDay();
    if (seq !== this.loadSeq) return;
    this.fit(this.pref("zoom", this.defaultZoom()));
    if (this.source === "old" && this.isOwner) toast("以前の画面で作った台枠を変換して表示しています。「配置を編集」で整えて保存してください");
    if (this.source === "empty" && this.isOwner && Object.keys(this.day).length) this.renderEmpty();
  },
  defaultZoom() { return isNarrow() ? 1.05 : 1.1; },
  /* 「保存せずに終える」で戻す先（最後に読み込んだ・保存した配置） */
  markBase() {
    this.baseDoc = JSON.stringify(this.doc.floors);
    this.baseImages = { ...this.images };
  },
  revertEdit() {
    if (!this.baseDoc) return;
    this.doc.floors = JSON.parse(this.baseDoc);
    this.images = { ...this.baseImages };
    this.pendingData = {};
    this.dirty = false;
    this.useFloor(Math.min(this.floorIdx, this.doc.floors.length - 1), false);
    this.render();
  },
  async toggleEdit() {
    if (!this.edit) return this.setEdit(true);
    if (this.dirty) {
      const v = await dialog({ title: "編集を終える", body: "保存していない変更があります。", ok: "保存して終える", alt: "保存せずに終える", cancel: "編集を続ける" });
      if (v === null) return;
      if (v === "alt") this.revertEdit();
      else { await this.save(); if (this.dirty) return; }
    }
    this.setEdit(false);
  },

  status(msg) { const s = $("#fmStatus"); s.textContent = msg || ""; s.hidden = !msg; },

  async loadDay() {
    const hallId = this.hallId, date = this.date, seq = this.loadSeq;
    if (date) {
      this.status(`${shortDate(date)} のデータを読み込み中…`);
      try {
        const r = await api.day(hallId, date);
        if (seq !== this.loadSeq || date !== this.date) return;
        this.day = r.units || {};
      } catch (err) {
        if (seq !== this.loadSeq || date !== this.date) return;
        this.day = {};
        toast(`データを読み込めませんでした：${err.message}`);
      }
      this.status("");
    } else this.day = {};
    const d = isoToDate(this.date);
    $("#dateBig").textContent = this.date ? shortDate(this.date) : "--/--";
    const wd = $("#dateWd");
    wd.textContent = d ? "（" + "日月火水木金土"[d.getDay()] + "）" : "";
    wd.className = "date-wd" + (d && d.getDay() === 6 ? " sat" : d && d.getDay() === 0 ? " sun" : "");
    $("#prevDay").disabled = !this.date || this.dates.indexOf(this.date) >= this.dates.length - 1;
    $("#nextDay").disabled = !this.date || this.dates.indexOf(this.date) <= 0;
    this.render();
    if (this.focusNum != null) this.openDetail(this.focusNum);
  },

  stepDate(dir) {   // dir: -1 = 前日, +1 = 翌日（dates は新しい順）
    const i = this.dates.indexOf(this.date);
    const j = i - dir;
    if (i < 0 || j < 0 || j >= this.dates.length) return;
    this.date = this.dates[j];
    this.loadDay();
  },

  /* ---------------- 表示 ---------------- */
  setMode(mode) {
    this.mode = mode;
    this.setPref("mode", ["both", "name", "diff"].indexOf(mode));
    $$("#showMode button").forEach(x => x.setAttribute("aria-checked", x.dataset.mode === mode));
    this.render();
  },
  heat(diff) {
    if (diff == null) return COLORS.normal;
    for (const [th, color] of LEVELS) if (diff >= th) return color;
    return COLORS.normal;
  },

  renderLegend() {
    const items = LEVELS.map(([, c, l]) => `<span class="sw"><i style="background:${c}"></i>${esc(l)}</span>`);
    items.push(`<span class="sw"><i style="background:${COLORS.normal}"></i>750枚未満</span>`);
    items.push(`<span class="sw"><i style="background:${COLORS.nodata}"></i>データなし</span>`);
    items.push(`<span class="sw chg"><i></i>機種が入れ替わった台</span>`);
    items.push(`<span class="hl-note" id="hlNote" hidden></span>`);
    $("#legend").innerHTML = items.join("");
  },

  render() {
    if (!this.world) return;
    const { CW, CH } = this;
    const L = this.layout;
    const parts = [];
    const bg = L.background;
    if (bg && this.image && $("#showBg").checked) {
      parts.push(`<image href="${esc(this.image.url)}" x="${bg.x || 0}" y="${bg.y || 0}" width="${(this.image.w || bg.w) * (bg.scale || 1)}"
        height="${(this.image.h || bg.h) * (bg.scale || 1)}" opacity="${(bg.alpha ?? 0.35) * (this.edit ? 1 : 0.55)}" preserveAspectRatio="none" id="bgImg"/>`);
    }
    parts.push(`<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      `<rect width="8" height="8" fill="#eef1f5"/><line x1="0" y1="0" x2="0" y2="8" stroke="#c9d0da" stroke-width="3"/></pattern></defs>`);
    const shapeMode = this.edit && this.editTool === "shape";
    if (($("#showShapes").checked || shapeMode) && L.shapes) L.shapes.forEach((sh, i) => parts.push(this.shapeSvg(sh, i)));
    const counts = {};
    for (const c of L.cells) if (!c.blank) counts[c.num] = (counts[c.num] || 0) + 1;
    const hasDay = Object.keys(this.day).length > 0;
    L.cells.forEach((c, i) => {
      if (c.blank) {
        let b = `<rect class="box" x="1.5" y="1.5" width="${CW - 3}" height="${CH - 3}" rx="4" fill="url(#hatch)"/>` +
          `<text class="blankt" x="${CW / 2}" y="${CH / 2 + 5}">${c.blank === "柱" ? "柱" : "×"}</text>`;
        if (this.cellScale !== 1) b = `<g transform="translate(${CW / 2} ${CH / 2}) scale(${this.cellScale}) translate(${-CW / 2} ${-CH / 2})">${b}</g>`;
        parts.push(`<g class="cell blank${this.sel.has(i) ? " sel" : ""}" data-i="${i}" transform="translate(${c.x * CW} ${c.y * CH})">${b}</g>`);
        return;
      }
      const rec = this.day[c.num];
      const fill = rec ? this.heat(rec.d) : (hasDay ? COLORS.nodata : COLORS.normal);
      const cls = ["cell"];
      if (fill === LEVELS[0][1]) cls.push("hot");
      if (this.sel.has(i) || (!this.edit && this.focusNum === c.num)) cls.push("sel");
      if (counts[c.num] > 1) cls.push("dup");
      if (this.hilite && rec && rec.m === this.hilite) cls.push("same");
      if (this.pick && this.pick.start === i) cls.push("picking");
      let inner = `<rect class="box" x="1.5" y="1.5" width="${CW - 3}" height="${CH - 3}" rx="4" fill="${fill}"/>`;
      inner += `<text class="num" x="${CW / 2}" y="17">${c.num}</text>`;
      if (rec) {
        const nm = shortName(rec.m);
        if (this.mode === "both") {
          inner += `<text class="name" x="${CW / 2}" y="31">${esc(nm.slice(0, 5))}</text>`;
          inner += `<text class="diff" x="${CW / 2}" y="${CH - 6}">${rec.d == null ? "" : fmtDiff(rec.d)}</text>`;
        } else if (this.mode === "name") {
          inner += `<text class="name" x="${CW / 2}" y="31">${esc(nm.slice(0, 5))}</text>`;
          inner += `<text class="name" x="${CW / 2}" y="${CH - 6}">${esc(nm.slice(5, 10))}</text>`;
        } else {
          inner += `<text class="diffbig" x="${CW / 2}" y="${CH - 10}">${rec.d == null ? "" : fmtDiff(rec.d)}</text>`;
        }
        if (rec.prev || rec.new) inner += `<path class="chg" d="M${CW - 13.5} 1.5 H${CW - 3.5} Q${CW - 1.5} 1.5 ${CW - 1.5} 3.5 V13.5 Z"/>`;
      } else if (hasDay) {
        cls.push("nodata-named");
        inner += `<text class="name" x="${CW / 2}" y="${CH - 8}">データなし</text>`;
      }
      const s = this.cellScale;
      if (s !== 1) inner = `<g transform="translate(${CW / 2} ${CH / 2}) scale(${s}) translate(${-CW / 2} ${-CH / 2})">${inner}</g>`;
      parts.push(`<g class="${cls.join(" ")}" data-i="${i}" transform="translate(${c.x * CW} ${c.y * CH})">${inner}</g>`);
    });
    (L.labels || []).forEach((lb, i) => {
      parts.push(`<text class="label-t" data-l="${i}" x="${lb.x * CW}" y="${lb.y * CH + CH / 2}" dominant-baseline="central">${esc(lb.text)}</text>`);
    });
    if (this.preview) this.preview.forEach((i, k) => {
      const c = L.cells[i];
      if (c) parts.push(`<g class="order-tag" transform="translate(${c.x * CW + CW - 4} ${c.y * CH + 4})"><circle r="10"/><text y="4">${k + 1}</text></g>`);
    });
    if (shapeMode && this.shapeSel != null && L.shapes && L.shapes[this.shapeSel]) {
      parts.push(`<g id="shapeHandles">${this.handlesSvg(L.shapes[this.shapeSel])}</g>`);
    }
    this.world.innerHTML = parts.join("");
    this.svg.classList.toggle("hl", !!this.hilite);
    this.applyTransform();
    this.renderStats();
    this.renderEmpty();
    this.updateEditInfo();
  },

  /* 島の形（四角・弧・円卓）を SVG にする */
  spanOf(sh) { return sh.a0 == null || sh.a1 == null ? 360 : (((sh.a1 - sh.a0) % 360 + 360) % 360 || 360); },
  arcPath(sh) {
    const { cx, cy } = sh, r0 = Math.max(0, sh.r0), r1 = sh.r1;
    if (sh.a0 == null || sh.a1 == null) {
      return `M${cx + r1} ${cy} A${r1} ${r1} 0 1 1 ${cx - r1} ${cy} A${r1} ${r1} 0 1 1 ${cx + r1} ${cy} Z ` +
        (r0 > 0 ? `M${cx + r0} ${cy} A${r0} ${r0} 0 1 0 ${cx - r0} ${cy} A${r0} ${r0} 0 1 0 ${cx + r0} ${cy} Z` : "");
    }
    const rad = d => d * Math.PI / 180;
    const span = this.spanOf(sh);
    const a0 = rad(sh.a0), a1 = rad(sh.a0 + span), big = span > 180 ? 1 : 0;
    const P = (r, a) => `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
    return `M${P(r1, a0)} A${r1} ${r1} 0 ${big} 1 ${P(r1, a1)} L${P(r0, a1)} A${r0} ${r0} 0 ${big} 0 ${P(r0, a0)} Z`;
  },
  shapeSvg(sh, i = -1) {
    const cls = "island" + (this.edit && this.editTool === "shape" && i === this.shapeSel ? " ssel" : "");
    if (sh.t === "rect") return `<rect class="${cls}" data-s="${i}" x="${sh.x}" y="${sh.y}" width="${sh.w}" height="${sh.h}" rx="8"/>`;
    return `<path class="${cls}" data-s="${i}" fill-rule="evenodd" d="${this.arcPath(sh)}"/>`;
  },
  shapeHandles(sh) {
    if (sh.t === "rect") return [["nw", sh.x, sh.y], ["ne", sh.x + sh.w, sh.y], ["sw", sh.x, sh.y + sh.h], ["se", sh.x + sh.w, sh.y + sh.h]];
    const span = this.spanOf(sh);
    const mid = sh.a0 == null ? -90 : sh.a0 + span / 2;
    const P = (r, a) => [sh.cx + r * Math.cos(a * Math.PI / 180), sh.cy + r * Math.sin(a * Math.PI / 180)];
    const out = [["r1", ...P(sh.r1, mid)], ["r0", ...P(Math.max(0, sh.r0), mid)]];
    if (sh.a0 != null && sh.a1 != null) {
      const rm = (Math.max(0, sh.r0) + sh.r1) / 2;
      out.push(["a0", ...P(rm, sh.a0)], ["a1", ...P(rm, sh.a0 + span)]);
    }
    return out;
  },
  handlesSvg(sh) {
    const r = (isTouch() ? 12 : 7) / this.k;
    return this.shapeHandles(sh).map(([h, x, y]) => `<circle class="shandle" data-h="${h}" cx="${x}" cy="${y}" r="${r}" stroke-width="${2 / this.k}"/>`).join("");
  },
  redrawShape() {
    const sh = this.layout.shapes[this.shapeSel];
    const el = this.world.querySelector(`.island[data-s="${this.shapeSel}"]`);
    if (!sh || !el) return;
    if (sh.t === "rect") { el.setAttribute("x", sh.x); el.setAttribute("y", sh.y); el.setAttribute("width", sh.w); el.setAttribute("height", sh.h); }
    else el.setAttribute("d", this.arcPath(sh));
    const g = $("#shapeHandles");
    if (g) g.innerHTML = this.handlesSvg(sh);
  },
  cellInShape(sh, c) {
    const x = (c.x + 0.5) * this.CW, y = (c.y + 0.5) * this.CH, m = 4;
    if (sh.t === "rect") return x >= sh.x - m && x <= sh.x + sh.w + m && y >= sh.y - m && y <= sh.y + sh.h + m;
    const d = Math.hypot(x - sh.cx, y - sh.cy);
    if (d < Math.max(0, sh.r0) - m || d > sh.r1 + m) return false;
    if (sh.a0 == null || sh.a1 == null) return true;
    const a = ((Math.atan2(y - sh.cy, x - sh.cx) * 180 / Math.PI - sh.a0) % 360 + 360) % 360;
    return a <= this.spanOf(sh) + 2 || a >= 358;
  },
  shapeCenter(sh) { return sh.t === "rect" ? [sh.x + sh.w / 2, sh.y + sh.h / 2] : [sh.cx, sh.cy]; },
  moveShape(sh, dx, dy) {
    if (sh.t === "rect") { sh.x = +(sh.x + dx).toFixed(1); sh.y = +(sh.y + dy).toFixed(1); }
    else { sh.cx = +(sh.cx + dx).toFixed(1); sh.cy = +(sh.cy + dy).toFixed(1); }
  },
  selShape() {
    const sh = this.shapeSel != null && this.layout.shapes ? this.layout.shapes[this.shapeSel] : null;
    if (!sh) toast("先に「島の形」モードで島をタップして選んでください");
    return sh;
  },
  shapeCells(sh) {
    if (!$("#shapeWithCells").checked) return [];
    return this.cellsOfShape(this.layout.shapes.indexOf(sh));
  },
  /* ---------------- 台を島の形にそろえる ---------------- */
  cpx(c) { return [(c.x + 0.5) * this.CW, (c.y + 0.5) * this.CH]; },
  setCpx(c, x, y) { c.x = +(x / this.CW - 0.5).toFixed(3); c.y = +(y / this.CH - 0.5).toFixed(3); },
  shapeArea(sh) {
    return sh.t === "rect" ? sh.w * sh.h : this.spanOf(sh) / 360 * Math.PI * (sh.r1 * sh.r1 - Math.max(0, sh.r0) ** 2);
  },
  bestShape(c) {
    let best = -1, ba = Infinity;
    (this.layout.shapes || []).forEach((sh, i) => {
      if (!this.cellInShape(sh, c)) return;
      const a = this.shapeArea(sh);
      if (a < ba) { ba = a; best = i; }
    });
    return best;
  },
  cellsOfShape(si) {
    if (si < 0) return [];
    return this.layout.cells.map((c, i) => i).filter(i => this.bestShape(this.layout.cells[i]) === si);
  },
  cluster(idx, val, gap) {
    const s = [...idx].sort((p, q) => val(p) - val(q));
    const out = [];
    for (const i of s) {
      const last = out[out.length - 1];
      if (last && val(i) - val(last[last.length - 1]) <= gap) last.push(i); else out.push([i]);
    }
    return out;
  },
  fitShape(si, idx = null) {
    const sh = this.layout.shapes[si], C = this.layout.cells;
    idx = idx || this.cellsOfShape(si);
    if (!sh || !idx.length) return 0;
    const mean = a => a.reduce((t, v) => t + v, 0) / a.length;
    if (sh.t === "rect") {
      const horiz = sh.w >= sh.h;
      const along = i => this.cpx(C[i])[horiz ? 0 : 1], perp = i => this.cpx(C[i])[horiz ? 1 : 0];
      const lo = horiz ? sh.x : sh.y, len = horiz ? sh.w : sh.h, plo = horiz ? sh.y : sh.x, plen = horiz ? sh.h : sh.w;
      const size = horiz ? this.CH : this.CW;
      const rows = this.cluster(idx, perp, size * 0.5);
      const maxN = Math.max(...rows.map(r => r.length));
      const step = Math.max(len / maxN, (horiz ? this.CW : this.CH) * 0.98);
      const lo0 = lo + len / 2 - step * maxN / 2;
      rows.forEach((r, k) => {
        const pc = rows.length * size <= plen + 2 ? plo + plen * (k + 0.5) / rows.length : mean(r.map(perp));
        r.sort((p, q) => along(p) - along(q));
        const n = r.length;
        const slot = r.map(i => Math.min(maxN - 1, Math.max(0, Math.round((along(i) - lo0) / step - 0.5))));
        for (let j = 1; j < n; j++) slot[j] = Math.max(slot[j], slot[j - 1] + 1);
        for (let j = n - 1; j >= 0; j--) slot[j] = Math.min(slot[j], maxN - n + j);
        r.forEach((i, j) => {
          const a = lo0 + step * (slot[j] + 0.5);
          if (horiz) this.setCpx(C[i], a, pc); else this.setCpx(C[i], pc, a);
        });
      });
      return idx.length;
    }
    const ring = sh.a0 == null || sh.a1 == null, span = this.spanOf(sh);
    const ang = i => { const [x, y] = this.cpx(C[i]); return (Math.atan2(y - sh.cy, x - sh.cx) * 180 / Math.PI + 360) % 360; };
    const rad = i => { const [x, y] = this.cpx(C[i]); return Math.hypot(x - sh.cx, y - sh.cy); };
    const r0 = Math.max(0, sh.r0), band = sh.r1 - r0;
    const rings = this.cluster(idx, rad, this.CH * 0.5);
    rings.forEach((r, k) => {
      const rr = rings.length * this.CH * 0.9 <= band + 2 ? r0 + band * (k + 0.5) / rings.length : mean(r.map(rad));
      const n = r.length;
      let angs;
      if (ring) {
        r.sort((p, q) => ang(p) - ang(q));
        let sx = 0, sy = 0;
        r.forEach((i, j) => { const t = (ang(i) - 360 * j / n) * Math.PI / 180; sx += Math.cos(t); sy += Math.sin(t); });
        const ph = Math.atan2(sy, sx) * 180 / Math.PI;
        angs = r.map((_, j) => ph + 360 * j / n);
      } else {
        const rel = i => { const t = ((ang(i) - sh.a0) % 360 + 360) % 360; return t > span + (360 - span) / 2 ? t - 360 : t; };
        r.sort((p, q) => rel(p) - rel(q));
        const st = Math.max(span / n, this.CW * 0.98 / Math.max(rr, 1) * 180 / Math.PI);
        angs = r.map((_, j) => sh.a0 + span / 2 + st * (j - (n - 1) / 2));
      }
      r.forEach((i, j) => {
        const t = angs[j] * Math.PI / 180;
        this.setCpx(C[i], sh.cx + rr * Math.cos(t), sh.cy + rr * Math.sin(t));
      });
    });
    return idx.length;
  },
  fitAll() {
    const S = this.layout.shapes || [];
    if (!S.length) return toast("島の形がありません。先に「島の形」の「すべて作り直す」で作ってください");
    this.snapshot();
    const groups = {};
    this.layout.cells.forEach((c, i) => { const s = this.bestShape(c); if (s >= 0) (groups[s] = groups[s] || []).push(i); });
    this.snapEdges();
    let n = 0;
    for (const [s, idx] of Object.entries(groups)) n += this.fitShape(+s, idx);
    this.alignLines(groups);
    this.changed();
    toast(`${Object.keys(groups).length}個の島の${n}台を、島の形に合わせてそろえました（元に戻せます）`);
  },
  fitSel() {
    if (this.editTool === "shape" && this.shapeSel != null) {
      this.snapshot();
      const n = this.fitShape(this.shapeSel);
      this.changed();
      return toast(`この島の${n}台をそろえました`);
    }
    if (!this.sel.size) return this.fitAll();
    this.snapshot();
    const groups = {};
    for (const i of this.sel) { const s = this.bestShape(this.layout.cells[i]); if (s >= 0) groups[s] = 1; }
    let n = 0;
    for (const s of Object.keys(groups)) n += this.fitShape(+s);
    this.changed();
    toast(n ? `選んだ台がある島の${n}台をそろえました` : "選んだ台は島の形の中にありません");
  },
  snapEdges(tol = 10) {
    const R = (this.layout.shapes || []).filter(s => s.t === "rect");
    for (const ax of ["x", "y"]) {
      const sz = ax === "x" ? "w" : "h";
      const edges = [];
      R.forEach(s => { edges.push({ s, end: 0, v: s[ax] }); edges.push({ s, end: 1, v: s[ax] + s[sz] }); });
      edges.sort((a, b) => a.v - b.v);
      const groups = [];
      for (const e of edges) { const g = groups[groups.length - 1]; if (g && e.v - g[0].v <= tol) g.push(e); else groups.push([e]); }
      const nv = new Map();
      for (const g of groups) { const m = +(g.reduce((t, e) => t + e.v, 0) / g.length).toFixed(1); for (const e of g) nv.set(e, m); }
      for (const s of R) {
        const [e0, e1] = edges.filter(e => e.s === s).sort((a, b) => a.end - b.end);
        const a = nv.get(e0), b = nv.get(e1);
        if (b - a > 12) { s[ax] = a; s[sz] = +(b - a).toFixed(1); }
      }
    }
  },
  alignLines(groups, tol = 10) {
    const C = this.layout.cells, S = this.layout.shapes;
    for (const vert of [true, false]) {
      const idx = [];
      for (const [s, ids] of Object.entries(groups)) {
        const sh = S[+s];
        if (sh.t === "rect" && (sh.h > sh.w) === vert) idx.push(...ids);
      }
      const val = i => this.cpx(C[i])[vert ? 0 : 1];
      for (const g of this.cluster(idx, val, tol)) {
        if (g.length < 2) continue;
        const m = g.reduce((t, i) => t + val(i), 0) / g.length;
        for (const i of g) { const [x, y] = this.cpx(C[i]); if (vert) this.setCpx(C[i], m, y); else this.setCpx(C[i], x, m); }
      }
    }
  },
  autoFit() { return $("#autoFit").checked; },
  selectIsland(i) {
    const s = this.bestShape(this.layout.cells[i]);
    if (s < 0) return toast("この台は島の形の中にありません");
    this.sel = new Set(this.cellsOfShape(s));
    this.render();
  },

  /* ---------------- 円卓・弧の並び ---------------- */
  circleInfo(idx) {
    const C = this.layout.cells, S = this.layout.shapes || [];
    const cnt = {};
    for (const i of idx) { const s = this.bestShape(C[i]); if (s >= 0) cnt[s] = (cnt[s] || 0) + 1; }
    const keys = Object.keys(cnt).map(Number);
    if (keys.length) {
      const top = keys.sort((a, b) => cnt[b] - cnt[a])[0], sh = S[top];
      if (sh.t !== "arc") return null;
      if (!keys.every(k => S[k].t === "arc" && Math.hypot(S[k].cx - sh.cx, S[k].cy - sh.cy) < 40)) return null;
      return { sh, si: top, sis: keys, ring: keys.every(k => S[k].a0 == null || S[k].a1 == null) };
    }
    if (idx.length < 4) return null;
    const pts = idx.map(i => this.cpx(C[i]));
    const cx = pts.reduce((t, p) => t + p[0], 0) / pts.length, cy = pts.reduce((t, p) => t + p[1], 0) / pts.length;
    const rs = pts.map(p => Math.hypot(p[0] - cx, p[1] - cy));
    const mr = rs.reduce((t, v) => t + v, 0) / rs.length;
    if (!(mr > 0 && Math.max(...rs.map(r => Math.abs(r - mr))) / mr < 0.18)) return null;
    return { sh: { t: "arc", cx, cy, r0: mr - this.CH / 2, r1: mr + this.CH / 2, a0: null, a1: null }, si: -1, sis: [], ring: true };
  },
  circleCand(info, a, b) {
    const C = this.layout.cells, { sh } = info;
    const rad = i => { const [x, y] = this.cpx(C[i]); return Math.hypot(x - sh.cx, y - sh.cy); };
    const lo = Math.min(rad(a), rad(b)) - this.CH * 0.5, hi = Math.max(rad(a), rad(b)) + this.CH * 0.5;
    return C.map((c, i) => i).filter(i => {
      const r = rad(i);
      if (r < lo || r > hi) return false;
      if (info.si < 0) return true;
      const s = this.bestShape(C[i]);
      return s >= 0 && this.layout.shapes[s].t === "arc" && Math.hypot(this.layout.shapes[s].cx - sh.cx, this.layout.shapes[s].cy - sh.cy) < 40;
    });
  },
  circleOrder(info, idx, a = null, b = null, rev = false, snake = false) {
    const C = this.layout.cells, { sh } = info;
    const ang = i => { const [x, y] = this.cpx(C[i]); return (Math.atan2(y - sh.cy, x - sh.cx) * 180 / Math.PI + 360) % 360; };
    const rad = i => { const [x, y] = this.cpx(C[i]); return Math.hypot(x - sh.cx, y - sh.cy); };
    let base, dir = 1;
    if (a != null) {
      base = ang(a);
      if (b != null) {
        if (info.ring) dir = ((ang(b) - base) % 360 + 360) % 360 <= 180 ? 1 : -1;
        else { const ta = ((ang(a) - sh.a0) % 360 + 360) % 360, tb = ((ang(b) - sh.a0) % 360 + 360) % 360; dir = tb >= ta ? 1 : -1; }
      }
    } else if (info.ring) {
      const nums = idx.filter(i => !C[i].blank);
      const m = nums.length ? nums.reduce((p, q) => C[q].num < C[p].num ? q : p) : idx[0];
      base = ang(m);
    } else base = sh.a0;
    if (rev) {
      dir = -dir;
      if (a == null && !info.ring) base = sh.a0 + this.spanOf(sh);
    }
    const rel = i => ((((ang(i) - base) * dir) % 360) + 360 + 3) % 360 - 3;
    const limit = a != null && b != null ? rel(b) + 3 : Infinity;
    let rings = this.cluster(idx, rad, this.CH * 0.5);
    if (a != null && b != null) {
      const ia = rings.findIndex(r => r.includes(a)), ib = rings.findIndex(r => r.includes(b));
      rings = ia <= ib ? rings.slice(ia, ib + 1) : rings.slice(ib, ia + 1).reverse();
    }
    const order = [];
    rings.forEach((r, k) => {
      const items = r.filter(i => rel(i) <= limit).sort((p, q) => rel(p) - rel(q));
      if (snake && k % 2 === 1) items.reverse();
      order.push(...items);
    });
    return order;
  },
  addShape(kind) {
    const r = this.svg.getBoundingClientRect();
    const cx = (r.width / 2 - this.tx) / this.k, cy = (r.height / 2 - this.ty) / this.k;
    const sh = kind === "rect"
      ? { t: "rect", x: +(cx - this.CW * 5).toFixed(1), y: +(cy - this.CH - 6).toFixed(1), w: this.CW * 10, h: this.CH * 2 + 12 }
      : { t: "arc", cx: +cx.toFixed(1), cy: +cy.toFixed(1), r0: +(this.CW * 1.4).toFixed(1), r1: +(this.CW * 2.4).toFixed(1), a0: null, a1: null };
    this.snapshot();
    this.layout.shapes = this.layout.shapes || [];
    this.layout.shapes.push(sh);
    this.shapeSel = this.layout.shapes.length - 1;
    this.setEditTool("shape");
    this.changed();
    toast("島の形を追加しました。ドラッグで動かし、丸をドラッグで大きさを変えてください");
  },
  dupShape() {
    const sh = this.selShape();
    if (!sh) return;
    const c = JSON.parse(JSON.stringify(sh));
    this.moveShape(c, 30, 30);
    this.snapshot();
    this.layout.shapes.push(c);
    this.shapeSel = this.layout.shapes.length - 1;
    this.changed();
  },
  rotShape() {
    const sh = this.selShape();
    if (!sh) return;
    const [cx, cy] = this.shapeCenter(sh);
    const inside = this.shapeCells(sh);
    const deg = sh.t === "rect" ? 90 : 15;
    this.snapshot();
    if (sh.t === "rect") { const w = sh.w; sh.w = sh.h; sh.h = w; sh.x = +(cx - sh.w / 2).toFixed(1); sh.y = +(cy - sh.h / 2).toFixed(1); }
    else if (sh.a0 != null && sh.a1 != null) { sh.a0 = (sh.a0 + deg) % 360; sh.a1 = sh.a0 + this.spanOf({ a0: sh.a0 - deg, a1: sh.a1 }); }
    const a = deg * Math.PI / 180;
    for (const i of inside) {
      const c = this.layout.cells[i];
      const x = (c.x + 0.5) * this.CW - cx, y = (c.y + 0.5) * this.CH - cy;
      c.x = +((cx + x * Math.cos(a) - y * Math.sin(a)) / this.CW - 0.5).toFixed(3);
      c.y = +((cy + x * Math.sin(a) + y * Math.cos(a)) / this.CH - 0.5).toFixed(3);
    }
    if (this.autoFit() && inside.length) this.fitShape(this.shapeSel, inside);
    this.changed();
  },
  delShape() {
    const sh = this.selShape();
    if (!sh) return;
    this.snapshot();
    this.layout.shapes.splice(this.shapeSel, 1);
    this.shapeSel = null;
    this.changed();
    toast("島の形を削除しました（台はそのままです。元に戻せます）");
  },
  dragHandle(d, w) {
    const sh = this.layout.shapes[this.shapeSel], o = d.orig, MIN = 12;
    if (sh.t === "rect") {
      let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
      if (d.h.includes("w")) x0 = Math.min(w.x, x1 - MIN); else x1 = Math.max(w.x, x0 + MIN);
      if (d.h.includes("n")) y0 = Math.min(w.y, y1 - MIN); else y1 = Math.max(w.y, y0 + MIN);
      Object.assign(sh, { x: +x0.toFixed(1), y: +y0.toFixed(1), w: +(x1 - x0).toFixed(1), h: +(y1 - y0).toFixed(1) });
      return;
    }
    const dist = Math.hypot(w.x - sh.cx, w.y - sh.cy);
    const ang = Math.atan2(w.y - sh.cy, w.x - sh.cx) * 180 / Math.PI;
    if (d.h === "r1") sh.r1 = +Math.max(Math.max(0, o.r0) + MIN, dist).toFixed(1);
    else if (d.h === "r0") sh.r0 = +Math.max(0, Math.min(o.r1 - MIN, dist)).toFixed(1);
    else if (d.h === "a0") { const end = o.a0 + this.spanOf(o); sh.a0 = +((ang % 360 + 360) % 360).toFixed(1); sh.a1 = +(sh.a0 + (((end - sh.a0) % 360 + 360) % 360 || 360)).toFixed(1); }
    else if (d.h === "a1") { sh.a1 = +(sh.a0 + (((ang - sh.a0) % 360 + 360) % 360 || 360)).toFixed(1); }
  },

  /* ---------------- 空白マス（柱・使えない台） ---------------- */
  addBlank(at) {
    const p = at || this.viewCenterGrid();
    this.addCells([{ blank: "柱", x: p.x, y: p.y }]);
    toast("空白マスを追加しました（選択中）。ドラッグで柱の位置に置いてください");
  },
  async blankSel() {
    const idx = [...this.sel].filter(i => !this.layout.cells[i].blank);
    if (!idx.length) return toast("空白にしたい台を選んでください");
    const v = await dialog({ title: "空白にする", ok: "空白にする",
      body: `選んだ${idx.length}台を空白マスにします。その台番号は未配置になります。`,
      fields: [{ name: "k", type: "radio", value: "柱", options: [["柱", "柱"], ["空き", "使えない台・空き"]] }] });
    if (!v) return;
    this.snapshot();
    for (const i of idx) { const c = this.layout.cells[i]; this.layout.cells[i] = { blank: v.k, x: c.x, y: c.y }; }
    this.changed();
  },
  insertBlank() {
    const C = this.layout.cells;
    const sel = [...this.sel].filter(i => !C[i].blank);
    if (sel.length !== 1) return toast("空白を入れたい場所の台を1台だけ選んでください");
    const i = sel[0], base = C[i];
    const model = k => (this.day[C[k].num] || {}).m || null;
    const m0 = model(i);
    const P = k => [(C[k].x + 0.5) * this.CW, (C[k].y + 0.5) * this.CH];
    const cand = C.map((c, k) => k).filter(k => !C[k].blank && C[k].num >= base.num && (!m0 || model(k) === m0)).sort((a, b) => C[a].num - C[b].num);
    const chain = [];
    for (const k of cand) {
      if (chain.length) { const [x0, y0] = P(chain[chain.length - 1]), [x1, y1] = P(k); if (Math.hypot(x1 - x0, y1 - y0) > this.CW * 2.2) break; }
      chain.push(k);
    }
    this.snapshot();
    const vals = chain.map(k => ({ num: C[k].num }));
    for (let j = chain.length - 1; j >= 1; j--) Object.assign(C[chain[j]], vals[j - 1]);
    C[i] = { blank: "柱", x: base.x, y: base.y };
    const last = vals[vals.length - 1];
    let msg = `${base.num} の場所を空白にして、${chain.length}台の番号を1台ずつ後ろへ送りました`;
    if (chain.length >= 2) {
      const a = C[chain[chain.length - 2]], b = C[chain[chain.length - 1]];
      const nx = +(b.x + (b.x - a.x)).toFixed(3), ny = +(b.y + (b.y - a.y)).toFixed(3);
      const free = !C.some(c => Math.abs(c.x - nx) < 0.6 && Math.abs(c.y - ny) < 0.6);
      if (free) { C.push({ num: last.num, x: nx, y: ny }); msg += `。最後の ${last.num} は並びの先に置きました`; }
      else msg += `。最後の ${last.num} は置く場所がないので未配置になりました`;
    } else msg += `。${last.num} は未配置になりました`;
    this.sel.clear();
    this.changed();
    toast(msg + "（元に戻せます）");
  },
  async editBlank(i) {
    const c = this.layout.cells[i];
    const v = await dialog({ title: "空白マス", ok: "変更", fields: [
      { name: "k", type: "radio", value: c.blank, options: [["柱", "柱"], ["空き", "使えない台・空き"], ["num", "台に戻す"]] },
      { name: "n", label: "台に戻すときの台番号", type: "number", value: "" }] });
    if (!v) return;
    if (v.k === "num" && !validNum(v.n)) return toast("台番号を 0〜999999 の整数で入れてください");
    this.snapshot();
    if (v.k === "num") this.layout.cells[i] = { num: +v.n, x: c.x, y: c.y };
    else c.blank = v.k;
    this.changed();
  },
  remakeShapes() {
    const sh = shapesFromCells(this.layout.cells, this.CW, this.CH);
    this.snapshot();
    this.layout.shapes = sh;
    this.changed();
    toast(`台の並びから島の形を${sh.length}個作りました`);
  },
  clearShapes() {
    if (!this.layout.shapes || !this.layout.shapes.length) return;
    this.snapshot();
    this.layout.shapes = [];
    this.changed();
  },
  applyTransform() {
    this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    this.svg.classList.toggle("tiny", this.k * this.CW < 40);
    $("#zoomPct").textContent = Math.round(this.k * 100) + "%";
  },

  renderStats() {
    const vals = Object.values(this.day);
    const dl = $("#dayStats");
    if (!vals.length) {
      dl.innerHTML = this.hallId && this.layout.cells.length
        ? `<div><dt>差枚データ</dt><dd class="nodata">${this.dates.length ? "この日のデータがありません" : "まだ取り込まれていません（毎時自動で取り込みます）"}</dd></div>`
        : "";
    } else {
      const ds = vals.map(v => v.d).filter(v => v != null);
      const tot = ds.reduce((a, b) => a + b, 0);
      const plus = ds.filter(v => v > 0).length;
      const chg = vals.filter(v => v.prev || v.new).length;
      const cls = v => v > 0 ? "plus" : v < 0 ? "minus" : "";
      const avg = ds.length ? Math.round(tot / ds.length) : 0;
      dl.innerHTML = `<div><dt>総差枚</dt><dd class="${cls(tot)}">${fmtDiff(tot)}</dd></div>
        <div><dt>平均差枚</dt><dd class="${cls(avg)}">${fmtDiff(avg)}</dd></div>
        <div><dt>プラスの台</dt><dd>${plus}<small> / ${ds.length}</small></dd></div>
        ${chg ? `<div><dt>入替</dt><dd class="chgd">${chg}台</dd></div>` : ""}`;
      // データはあるのにマップに無い台（増台・番号違いなど）
      const placed = new Set(this.allCells().filter(c => !c.blank).map(c => c.num));
      const miss = this.layout.cells.length ? Object.keys(this.day).map(Number).filter(n => !placed.has(n)) : [];
      if (miss.length) {
        dl.insertAdjacentHTML("beforeend", `<div><dt>マップにない台</dt><dd><button type="button" class="linkbtn" id="missBtn">${miss.length}台</button></dd></div>`);
        $("#missBtn").onclick = () => this.showMissing(miss.sort((a, b) => a - b));
      }
    }
    const note = $("#hlNote");
    if (note) {
      if (this.hilite) {
        const ds = vals.filter(v => v.m === this.hilite).map(v => v.d).filter(v => v != null);
        const tot = ds.reduce((a, b) => a + b, 0);
        note.hidden = false;
        note.innerHTML = `${esc(shortName(this.hilite))}：${ds.length}台　総差枚 ${fmtDiff(tot)}　平均 ${fmtDiff(ds.length ? Math.round(tot / ds.length) : 0)} <button type="button" class="linkbtn" id="hlOff">強調をやめる</button>`;
        $("#hlOff").onclick = () => this.toggleHilite(this.hilite);
      } else note.hidden = true;
    }
  },

  async showMissing(miss) {
    const list = miss.slice(0, 40).map(n => `${n}　${esc(shortName(this.day[n] && this.day[n].m))}　${fmtDiff(this.day[n] && this.day[n].d)}`).join("<br>");
    const more = miss.length > 40 ? `<br>ほか${miss.length - 40}台` : "";
    const v = await dialog({
      title: `マップにない台（${miss.length}台）`,
      body: `この日のデータはあるのに、配置に無い台です。<br><span class="muted">${list}${more}</span>`,
      ok: this.isOwner ? "配置の下に追加する" : "閉じる", cancel: this.isOwner ? "閉じる" : null,
    });
    if (v && this.isOwner) { if (!this.edit) this.setEdit(true); this.addUnplaced(); }
  },
  renderEmpty(errorHtml) {
    const e = $("#floorEmpty");
    if (!e) return;
    if (errorHtml) { e.hidden = false; e.innerHTML = `<strong>${errorHtml}</strong>`; return; }
    const noCells = !this.layout.cells.length;
    if (!this.hallId || !this.doc) { e.hidden = true; return; }
    if (noCells && !this.edit) {
      e.hidden = false;
      const hasDay = Object.keys(this.day).length > 0;
      const multi = this.doc.floors.length > 1 ? "・" + esc(this.layout.name) : "";
      if (!this.isOwner) {
        e.innerHTML = `<strong>${esc(this.hall.hall_name)}${multi} の台の配置がまだありません</strong><span>ホールを登録した人が配置を作ると、ここに表示されます。</span>`;
      } else if (hasDay) {
        e.innerHTML = `<strong>${esc(this.hall.hall_name)}${multi} の台の配置がまだありません</strong>
          <span>ホールのフロアマップ画像（2枚に分かれていてもOK）から、実際の並びどおりに作れます。<br>画像が無ければ、みんレポのデータから機種ごとの島に並べて、あとで動かして合わせます。</span>
          <div class="row"><button class="btn primary" id="emptyImage">マップ画像から作る</button><button class="btn" id="emptyAuto">データから自動で並べる</button><button class="btn" id="emptyEdit">自分で作る</button></div>`;
        $("#emptyImage").onclick = () => this.openImport();
        $("#emptyAuto").onclick = () => { this.setEdit(true); this.autoArrange(); };
        $("#emptyEdit").onclick = () => this.setEdit(true);
      } else {
        e.innerHTML = `<strong>${esc(this.hall.hall_name)}${multi} の台の配置がまだありません</strong>
          <span>データが取り込まれると、機種ごとの島に自動で並べられるようになります（毎時自動で取り込みます）。</span>
          <div class="row"><button class="btn" id="emptyEdit">自分で作る</button></div>`;
        $("#emptyEdit").onclick = () => this.setEdit(true);
      }
    } else e.hidden = true;
  },

  /* ---------------- 拡大縮小・移動 ---------------- */
  bounds() {
    const cs = this.layout.cells;
    if (!cs.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cs) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + 1); y1 = Math.max(y1, c.y + 1); }
    return { x0: x0 * this.CW, y0: y0 * this.CH, x1: x1 * this.CW, y1: y1 * this.CH };
  },
  /* 編集中は左の「配置の編集」パネルの分だけ、マップの見える場所が狭い（パソコン） */
  leftInset() {
    if (!this.edit || isNarrow()) return 0;
    const t = $("#editTools");
    return t && !t.hidden && !t.classList.contains("collapsed") ? t.getBoundingClientRect().width + 12 : 0;
  },
  fitK() {
    const b = this.bounds();
    const r = this.svg.getBoundingClientRect();
    if (!b || !r.width) return 1;
    const pad = isNarrow() ? 16 : 40;
    return Math.min((r.width - this.leftInset() - pad * 2) / (b.x1 - b.x0), (r.height - pad * 2) / (b.y1 - b.y0));
  },
  fit(minK = 0) {
    const b = this.bounds();
    if (!b) { this.k = 1; this.tx = 24 + this.leftInset(); this.ty = 24; this.applyTransform(); return; }
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) { this.pendingFit = minK; return; }
    this.pendingFit = null;
    const pad = isNarrow() ? 16 : 40;
    const left = this.leftInset();
    const fitK = this.fitK();
    this.k = Math.min(Math.max(Math.max(fitK, minK), 0.15), 4);
    if (this.k > fitK) {
      // 全体が入らない倍率のときは、左上の角にいちばん近い台から表示する
      let best = null, bd = Infinity;
      for (const c of this.layout.cells) {
        const d = Math.hypot(c.x * this.CW - b.x0, c.y * this.CH - b.y0);
        if (d < bd) { bd = d; best = c; }
      }
      this.tx = pad + left - best.x * this.CW * this.k;
      this.ty = pad - best.y * this.CH * this.k;
    } else {
      this.tx = left + (r.width - left - (b.x1 - b.x0) * this.k) / 2 - b.x0 * this.k;
      this.ty = (r.height - (b.y1 - b.y0) * this.k) / 2 - b.y0 * this.k;
    }
    this.applyTransform();
  },
  zoomAt(f, sx, sy, remember = true) {
    const r = this.svg.getBoundingClientRect();
    if (sx == null) { sx = r.width / 2; sy = r.height / 2; }
    const nk = Math.min(Math.max(this.k * f, 0.15), 4);
    f = nk / this.k;
    this.tx = sx - (sx - this.tx) * f;
    this.ty = sy - (sy - this.ty) * f;
    this.k = nk;
    if (remember) this.setPref("zoom", nk);
    this.applyTransform();
  },
  toWorld(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.tx) / this.k, y: (e.clientY - r.top - this.ty) / this.k, sx: e.clientX - r.left, sy: e.clientY - r.top };
  },

  /* ---------------- 台の詳細 ---------------- */
  async openDetail(num) {
    this.focusNum = num;
    const rec = this.day[num];
    $("#detail").hidden = false;
    $("#fmWrapRoot").classList.add("detail-open");
    $("#dNum").textContent = num;
    $("#dDate").textContent = this.date ? `${shortDate(this.date)}（${"日月火水木金土"[isoToDate(this.date).getDay()]}）` : "";
    $("#dModel").textContent = rec ? rec.m : "この日のデータがありません";
    const ch = $("#dChanged");
    if (rec && rec.prev) { ch.hidden = false; ch.textContent = `入替：前回のデータでは「${rec.prev}」でした。`; }
    else if (rec && rec.new) { ch.hidden = false; ch.textContent = "前回のデータには無かった台です（増台・新台）。"; }
    else ch.hidden = true;
    const dd = $("#dDiff");
    dd.className = "d-diff" + (rec && rec.d > 0 ? " plus" : rec && rec.d < 0 ? " minus" : "");
    dd.innerHTML = rec ? `${fmtDiff(rec.d)}<small>枚</small>` : "";
    const meta = [];
    if (rec) {
      meta.push(`<dt>回転数</dt><dd>${fmtNum(rec.g)} G</dd>`, `<dt>出率</dt><dd>${esc(rec.r || "-")}</dd>`);
      // AT機など、ボーナスの回数が無い台は BB・RB を出さない
      if ((rec.bb != null || rec.rb != null) && (rec.bb || rec.rb)) {
        const prob = n => (n && rec.g ? ` <small>1/${Math.round(rec.g / n)}</small>` : "");
        meta.push(`<dt>BB</dt><dd>${fmtNum(rec.bb)}${prob(rec.bb)}</dd>`, `<dt>RB</dt><dd>${fmtNum(rec.rb)}${prob(rec.rb)}</dd>`);
        if (rec.bb != null && rec.rb != null) meta.push(`<dt>合算</dt><dd>${prob(rec.bb + rec.rb) ? prob(rec.bb + rec.rb).replace(/<\/?small>/g, "") : "-"}</dd>`);
      }
    }
    $("#dMeta").innerHTML = meta.join("");
    $("#dHilite").hidden = !rec;
    $("#dHilite").textContent = this.hilite && rec && this.hilite === rec.m ? "強調をやめる" : "同じ機種の台を強調";
    $("#dAnalysis").innerHTML = "";
    $("#dHist").innerHTML = `<span class="muted">読み込み中…</span>`;
    this.render();
    requestAnimationFrame(() => this.revealCell(num));
    const hallId = this.hallId, date = this.date;
    if (rec && date) this.loadAnalysis(num, hallId, date);
    if (!date) { $("#dHist").innerHTML = `<span class="muted">データがありません</span>`; return; }
    let hist = [];
    try { hist = (await api.history(hallId, num, date)).history || []; } catch (e) { hist = []; }
    if (this.focusNum !== num || this.hallId !== hallId || this.date !== date) return;
    const max = Math.max(1, ...hist.map(h => Math.abs(h.d || 0)));
    const rows = [];
    hist.forEach((h, i) => {
      const v = h.d;
      const w = v == null ? 0 : Math.abs(v) / max * 50;
      const color = v == null ? "transparent" : v >= 0 ? this.heat(Math.max(v, 1)) : "#8fb3dc";
      const bar = v == null ? "" : `<span style="${v >= 0 ? "left:50%" : "right:50%"};width:${w}%;background:${color === COLORS.normal ? "#9fc3e0" : color}"></span>`;
      rows.push(`<div class="hrow ${i === 0 ? "cur" : ""}"><span class="hd">${esc(shortDate(h.date))}</span><span class="hbar">${bar}</span><span class="hv">${v == null ? "-" : fmtDiff(v)}</span></div>`);
      const older = hist[i + 1];
      if (older && older.m && h.m && older.m !== h.m) rows.push(`<div class="hrow"><span class="hm">↑ ここで入替（${esc(shortName(older.m))} → ${esc(shortName(h.m))}）</span></div>`);
    });
    $("#dHist").innerHTML = rows.join("") || `<span class="muted">データがありません</span>`;
    // 中身が入ってパネルが大きくなったので、もう一度台が隠れていないか確かめる
    requestAnimationFrame(() => this.revealCell(num));
  },
  /* 詳細パネルに隠れないよう、選んだ台が見える位置までマップを動かす */
  revealCell(num) {
    const c = this.layout.cells.find(x => !x.blank && x.num === num);
    const panel = $("#detail");
    if (!c || !panel || panel.hidden) return;
    const r = this.svg.getBoundingClientRect(), p = panel.getBoundingClientRect();
    const x0 = r.left + this.tx + c.x * this.CW * this.k, x1 = x0 + this.CW * this.k;
    const y0 = r.top + this.ty + c.y * this.CH * this.k, y1 = y0 + this.CH * this.k;
    const m = 12;
    let dx = 0, dy = 0;
    if (p.top > r.top + 40 && p.width >= r.width - 4) {
      // 下から出るパネル（スマホ）：パネルより上に見えるように
      const bottom = Math.min(p.top, r.bottom) - m, top = r.top + m;
      if (y1 > bottom) dy = bottom - y1;
      if (y0 + dy < top) dy = top - y0;
    } else {
      // 右側のパネル（パソコン）：パネルより左に見えるように
      const right = Math.min(p.left, r.right) - m, left = r.left + m;
      if (x1 > right) dx = right - x1;
      if (x0 + dx < left) dx = left - x0;
      if (y1 > r.bottom - m) dy = r.bottom - m - y1;
      if (y0 + dy < r.top + m) dy = r.top + m - y0;
    }
    if (!dx && !dy) return;
    this.tx += dx; this.ty += dy;
    this.world.style.transition = "transform .2s";
    this.applyTransform();
    setTimeout(() => { this.world.style.transition = ""; }, 250);
  },
  /* ジャグラー・ハナハナなどは、小役の逆算と設定の推定も出す */
  async loadAnalysis(num, hallId, date) {
    const key = `${hallId}:${date}`;
    let units = this.analyzed[key];
    if (!units) {
      try {
        const r = await api.analyzed(hallId, date);
        units = new Map((r.units || []).map(u => [String(u.unitNumber), u]));
        this.analyzed = { [key]: units };
      } catch (e) { return; }
    }
    if (this.focusNum !== num || this.hallId !== hallId || this.date !== date) return;
    const u = units.get(String(num));
    if (!u) return;
    const out = [];
    if (u.grape) out.push(`<div class="d-box">🍇 <b>ぶどう逆算</b>　適当押し ${esc(u.grape.label)}${u.grape.prob ? `（約${Number(u.grape.count)}回）` : ""}${u.grape.perfect?.prob ? `<br>完全攻略 ${esc(u.grape.perfect.label)}` : ""}</div>`);
    if (u.hanahanaBell) {
      const hb = u.hanahanaBell;
      out.push(`<div class="d-box">🔔 <b>ベル逆算</b>（ベル${Number(hb.bellPayout)}枚・スイカ${Number(hb.watermelonPayout)}枚）<br>
        適当押し <b>${esc(hb.loose.label)}</b><br>チェリー狙い <b>${esc(hb.cherry.label)}</b><br>完全攻略 <b>${esc(hb.perfect.label)}</b></div>`);
    }
    if (u.settingEstimation) {
      const se = u.settingEstimation;
      const dist = (se.distribution || []).map(d => {
        const p = Number(d.probability) || 0;
        return `<div class="srow"><span>設定${esc(d.setting)}</span><span class="sbar"><i style="width:${Math.min(100, p)}%"></i></span><span class="sv">${p}%</span></div>`;
      }).join("");
      const g = Number(u.games ?? (this.day[num] && this.day[num].g)) || 0;
      const few = g && g < 4000 ? `<div class="d-warn">回転数が少ない（${g.toLocaleString("ja-JP")}G）ので、あまりあてになりません</div>` : "";
      out.push(`<div class="d-box">⭐ <b>推定設定 ${esc(se.estimatedSetting)}</b>（${Number(se.topProbability)}%・${(se.settingLevels || []).length}段階）${few}<div class="sdist">${dist}</div></div>`);
    }
    $("#dAnalysis").innerHTML = out.join("");
  },
  closeDetail() {
    this.focusNum = null;
    const d = $("#detail");
    if (d) d.hidden = true;
    $("#fmWrapRoot")?.classList.remove("detail-open");
  },
  toggleHilite(model) {
    this.hilite = this.hilite === model ? null : model;
    this.render();
    if (this.focusNum != null) $("#dHilite").textContent = this.hilite ? "強調をやめる" : "同じ機種の台を強調";
    if (this.hilite && isNarrow()) { this.closeDetail(); this.render(); }
  },

  showTip(e, num) {
    if (e.pointerType === "touch") return;
    const rec = this.day[num];
    const t = $("#tip");
    const r = $("#floorWrap").getBoundingClientRect();
    t.innerHTML = rec
      ? `<b>${num}</b>　${esc(rec.m)}<br>差枚 <b>${fmtDiff(rec.d)}</b>　${fmtNum(rec.g)}G　出率 ${esc(rec.r || "-")}` +
        (rec.prev ? `<br><span class="chg">入替（前回: ${esc(rec.prev)}）</span>` : rec.new ? `<br><span class="chg">増台・新台</span>` : "")
      : `<b>${num}</b>　この日のデータなし`;
    t.hidden = false;
    let x = e.clientX - r.left + 16, y = e.clientY - r.top + 18;
    if (x + t.offsetWidth > r.width - 8) x = e.clientX - r.left - t.offsetWidth - 12;
    if (y + t.offsetHeight > r.height - 8) y = e.clientY - r.top - t.offsetHeight - 12;
    t.style.left = x + "px"; t.style.top = y + "px";
  },
  hideTip() { const t = $("#tip"); if (t) t.hidden = true; },

  /* ---------------- 編集 ---------------- */
  setEdit(on) {
    if (on && !this.isOwner) return toast("配置を変えられるのは、ホールを登録した本人だけです");
    this.edit = on;
    $("#editToggle").setAttribute("aria-pressed", on);
    $("#editToggle").lastChild.textContent = on ? "編集を終える" : "配置を編集";
    $("#editTools").hidden = !on;
    $("#fmWrapRoot").classList.toggle("editing", on);
    this.svg.classList.toggle("editing", on);
    this.svg.classList.toggle("shapemode", on && this.editTool === "shape");
    this.shapeSel = null;
    this.sel.clear();
    if (on) { this.closeDetail(); this.hilite = null; }
    const bg = this.layout.background;
    $("#bgScale").value = Math.log2((bg && bg.scale) || 1);
    $("#bgAlpha").value = (bg && bg.alpha) ?? 0.35;
    if (on && isNarrow()) { this.setEditTool("pan"); this.scrollMapIntoView(); }
    this.renderFloorTabs();
    this.render();
  },
  snapState() {
    return JSON.stringify({ cells: this.layout.cells, labels: this.layout.labels, background: this.layout.background, shapes: this.layout.shapes || [],
      banks: this.layout.banks || null, bank_options: this.layout.bank_options || null });
  },
  snapshot(state) {
    this.undoStack.push(state || this.snapState());
    if (this.undoStack.length > 60) this.undoStack.shift();
  },
  changed() { this.dirty = true; this.rev = (this.rev || 0) + 1; this.render(); },
  undo() {
    const s = this.undoStack.pop();
    if (!s) return toast("元に戻せる操作はありません");
    Object.assign(this.layout, JSON.parse(s));
    for (const k of ["banks", "bank_options"]) if (this.layout[k] == null) delete this.layout[k];
    this.sel.clear();
    this.changed();
    // 最後に保存した状態まで戻したら「未保存」を消す
    if (this.baseDoc && JSON.stringify(this.doc.floors) === this.baseDoc) { this.dirty = false; this.updateEditInfo(); }
  },
  updateEditInfo() {
    $("#unsaved").hidden = !this.dirty;
    $("#selCount").textContent = this.sel.size ? `${this.sel.size}台` : "";
    const placed = new Set(this.allCells().map(c => c.num));
    const missing = Object.keys(this.day).filter(n => !placed.has(+n)).length;
    $("#unplacedCount").textContent = missing ? `（${missing}台）` : "";
    $("#undoBtn").disabled = !this.undoStack.length;
    $("#editSelBar").hidden = !(this.edit && this.sel.size);
    $("#editSelBar .n").textContent = `${this.sel.size}台を選択中`;
  },
  viewCenterGrid() {
    const r = this.svg.getBoundingClientRect();
    return { x: Math.round(((r.width / 2 - this.tx) / this.k) / this.CW), y: Math.round(((r.height / 2 - this.ty) / this.k) / this.CH) };
  },
  addCells(cells) {
    this.snapshot();
    const start = this.layout.cells.length;
    this.layout.cells.push(...cells);
    this.sel = new Set(cells.map((_, i) => start + i));
    this.changed();
  },
  makeIsland(x0, y0, nums, vertical, rows, uturn) {
    const cells = [];
    if (rows === 1) { nums.forEach((n, i) => cells.push({ num: n, x: x0 + (vertical ? 0 : i), y: y0 + (vertical ? i : 0) })); return cells; }
    const half = Math.ceil(nums.length / 2);
    nums.slice(0, half).forEach((n, i) => cells.push({ num: n, x: x0 + (vertical ? 0 : i), y: y0 + (vertical ? i : 0) }));
    nums.slice(half).forEach((n, j) => {
      const k = uturn ? half - 1 - j : j;
      cells.push({ num: n, x: x0 + (vertical ? 1 : k), y: y0 + (vertical ? k : 1) });
    });
    return cells;
  },
  makeRound(cx, cy, nums) {
    const n = Math.max(nums.length, 1);
    const r = Math.max(n * this.CW * 1.15 / (2 * Math.PI), this.CW);
    return nums.map((num, i) => {
      const a = Math.PI / 2 + 2 * Math.PI * i / n;
      return { num, x: +(cx + r * Math.cos(a) / this.CW - 0.5).toFixed(3), y: +(cy + r * Math.sin(a) / this.CH - 0.5).toFixed(3) };
    });
  },
  /* 4・9 を飛ばすか：このホールのデータに 4・9 を含む番号があれば飛ばさない */
  skips49() {
    const nums = Object.keys(this.day).length ? Object.keys(this.day) : this.allCells().filter(c => !c.blank).map(c => String(c.num));
    return nums.length ? !nums.some(n => /[49]/.test(n)) : false;
  },
  /* 今の配置の下の空いている場所（マス単位） */
  freeSpot() {
    const cs = this.layout.cells;
    if (!cs.length) return this.viewCenterGrid();
    return { x: Math.floor(Math.min(...cs.map(c => c.x))), y: Math.ceil(Math.max(...cs.map(c => c.y))) + 2 };
  },
  async addIsland(at) {
    const placed = this.allCells().filter(c => !c.blank).map(c => c.num);
    const next = placed.length ? Math.max(...placed) + 1 : 1;
    const v = await dialog({
      title: "島・円卓を追加", ok: "追加", fields: [
        { name: "start", label: "最初の台番号", type: "number", value: next, min: 0 },
        { name: "count", label: "台数", type: "number", value: 20, min: 1 },
        { name: "shape", type: "radio", value: "2", options: [["2", "背中合わせ2列"], ["1", "1列"], ["0", "円卓"]] },
        { name: "vertical", type: "checkbox", label: "縦向きに並べる", value: false },
        { name: "uturn", type: "checkbox", label: "2列目は折り返して逆順（U字）", value: true },
        { name: "skip", type: "checkbox", label: "4・9 を含む番号を飛ばす", value: this.skips49() },
      ],
    });
    if (!v) return;
    if (!validNum(v.start)) return toast("最初の台番号は 0〜999999 の整数で入れてください");
    const nums = seqFrom(+v.start, Math.max(1, Math.min(200, Math.floor(+v.count) || 1)), v.skip);
    const warn = [];
    if (nums[0] !== +v.start) warn.push(`${v.start} は 4・9 を含むので、${nums[0]} から振ります。`);
    const dup = nums.filter(n => placed.includes(n));
    if (dup.length) warn.push(`${dup.slice(0, 5).join("・")}${dup.length > 5 ? ` ほか${dup.length - 5}台` : ""} はもう配置にあります（同じ番号が2つになります）。`);
    if (warn.length && !(await confirmBox("島・円卓を追加", warn.map(esc).join("<br>") + "<br>このまま追加しますか？", "追加する"))) return;
    const p = at || this.freeSpot();
    let cells;
    if (v.shape === "0") {
      const r = Math.max(nums.length * this.CW * 1.15 / (2 * Math.PI), this.CW);
      cells = this.makeRound(p.x + r / this.CW, p.y + r / this.CH, nums);
    } else cells = this.makeIsland(p.x, p.y, nums, v.vertical, +v.shape, v.uturn);
    this.addCells(cells);
    // 島の形も一緒に作る
    const sh = shapesFromCells(cells, this.CW, this.CH);
    this.layout.shapes = (this.layout.shapes || []).concat(sh);
    this.changed();
    if (!at) this.panToCells(cells);
    toast("追加しました。ドラッグで位置を合わせてください");
  },
  /* 指定した台が画面の真ん中あたりに来るよう動かす（倍率はそのまま） */
  panToCells(cells) {
    if (!cells.length) return;
    const r = this.svg.getBoundingClientRect();
    const xs = cells.map(c => (c.x + 0.5) * this.CW), ys = cells.map(c => (c.y + 0.5) * this.CH);
    const mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
    const left = this.leftInset();
    this.tx = left + (r.width - left) / 2 - mx * this.k;
    this.ty = r.height / 2 - my * this.k;
    this.applyTransform();
  },
  addUnplaced() {
    const placed = new Set(this.allCells().map(c => c.num));
    const miss = Object.keys(this.day).map(Number).filter(n => !placed.has(n)).sort((a, b) => a - b);
    if (!miss.length) return toast("この日のデータで、配置にない台はありません");
    const maxY = Math.max(-2, ...this.layout.cells.map(c => c.y));
    const per = isNarrow() ? 10 : 20;
    this.addCells(miss.map((n, i) => ({ num: n, x: i % per, y: Math.ceil(maxY) + 2 + Math.floor(i / per) })));
    const b = this.bounds();
    this.ty = this.svg.getBoundingClientRect().height - 80 - b.y1 * this.k;
    this.applyTransform();
    toast(`${miss.length}台を下に追加しました（選択中）。ドラッグで並べてください`);
  },
  /* みんレポのデータから、機種ごとの島に並べる（実際の並びとは違うので、あとで直してもらう） */
  async autoArrange() {
    const nums = Object.keys(this.day).map(Number).sort((a, b) => a - b);
    if (!nums.length) return toast("この日のデータがありません。データのある日を選んでください");
    if (this.layout.cells.length && !(await confirmBox("データから自動で並べる", `今の配置（${this.layout.cells.length}台）を消して、機種ごとの島に並べ直しますか？（保存するまでは元に戻せます）`, "並べ直す", true))) return;
    const blocks = groupIslands(nums, n => this.day[n] && this.day[n].m).map(list => ({ nums: list }));
    const maxW = isNarrow() ? 22 : 34;
    const cells = [], labels = [];
    let x = 0, y = 0, rowH = 0;
    for (const b of blocks) {
      const two = b.nums.length >= 6;
      const w = two ? Math.ceil(b.nums.length / 2) : b.nums.length;
      const h = two ? 2 : 1;
      if (x > 0 && x + w > maxW) { x = 0; y += rowH + 1.6; rowH = 0; }
      cells.push(...this.makeIsland(x, y, b.nums, false, two ? 2 : 1, true));
      x += w + 1;
      rowH = Math.max(rowH, h);
    }
    this.snapshot();
    this.layout.cells = cells;
    this.layout.labels = labels;
    this.layout.shapes = shapesFromCells(cells, this.CW, this.CH);
    this.sel.clear();
    this.changed();
    this.fit(this.pref("zoom", this.defaultZoom()));
    toast(`${blocks.length}個の島・${cells.length}台を並べました。実際の並びに合わせて動かし、保存してください`);
  },
  async addLabel(at) {
    const v = await dialog({ title: "文字を追加", ok: "追加", fields: [{ name: "t", label: "表示する文字（例: ジャグラー島）", value: "" }] });
    if (!v || !v.t.trim()) return;
    const p = at || this.viewCenterGrid();
    this.snapshot();
    this.layout.labels.push({ text: v.t.trim().slice(0, 40), x: p.x, y: p.y });
    this.changed();
  },
  async editNumber(i) {
    const c = this.layout.cells[i];
    if (c.blank) return this.editBlank(i);
    const v = await dialog({ title: "台番号を変更", ok: "変更", fields: [{ name: "n", label: "台番号", type: "number", value: c.num }] });
    if (!v || v.n === "") return;
    if (!validNum(v.n)) return toast("台番号は 0〜999999 の整数で入れてください");
    this.snapshot();
    c.num = +v.n;
    this.changed();
  },
  async shiftNums() {
    if (!this.sel.size) return toast("先に台を選んでください");
    const v = await dialog({ title: "番号をずらす", body: `選んだ${this.sel.size}台の番号に足す数（マイナスも可）`, ok: "ずらす", fields: [{ name: "n", label: "足す数", type: "number", value: 1 }] });
    if (!v || !+v.n) return;
    if (!/^-?\d{1,6}$/.test(String(v.n).trim())) return toast("足す数は整数で入れてください");
    this.snapshot();
    for (const i of this.sel) if (!this.layout.cells[i].blank) this.layout.cells[i].num += +v.n;
    this.changed();
  },
  async renumber() {
    if (!this.sel.size) return toast("先に台を選んでください");
    const idx = [...this.sel].filter(i => !this.layout.cells[i].blank).sort((a, b) => a - b);
    if (!idx.length) return toast("番号のある台を選んでください");
    const v = await dialog({
      title: "連番にする", body: `選んだ${idx.length}台を、並び順に連番で振り直します。`, ok: "振り直す",
      fields: [{ name: "n", label: "最初の番号", type: "number", value: this.layout.cells[idx[0]].num },
               { name: "skip", type: "checkbox", label: "4・9 を含む番号を飛ばす", value: true }],
    });
    if (!v) return;
    if (!validNum(v.n)) return toast("最初の番号は 0〜999999 の整数で入れてください");
    this.snapshot();
    const nums = seqFrom(+v.n, idx.length, v.skip);
    idx.forEach((i, k) => this.layout.cells[i].num = nums[k]);
    this.changed();
  },
  deleteSel() {
    if (!this.sel.size) return toast("先に台を選んでください");
    this.snapshot();
    this.layout.cells = this.layout.cells.filter((_, i) => !this.sel.has(i));
    const n = this.sel.size;
    this.sel.clear();
    this.changed();
    toast(`${n}台を削除しました（元に戻せます）`);
  },
  async save() {
    if (!this.isOwner || !this.doc) return;
    if (this.saving) return;
    const btn = $("#saveBtn");
    btn.disabled = true;
    this.saving = true;
    const hallId = this.hallId, seq = this.loadSeq, rev = this.rev;
    try {
      // 画面だけで使う値は送らない
      // 送る時点のフロアと画像を覚えておく（保存中にホールを切り替えても混ざらないように）
      const floors = this.doc.floors.slice();
      const images = this.images, pending = this.pendingData;
      // 画面だけで使う値（読み込んだだけの画像の印 pending）は送らない
      const bgOut = bg => { if (!bg) return null; const { pending: _p, ...rest } = bg; return rest; };
      const doc = { floors: floors.map(f => ({ id: f.id, name: f.name, cells: f.cells, labels: f.labels || [], shapes: f.shapes || [], background: bgOut(f.background),
        ...(f.banks ? { banks: f.banks, bank_options: f.bank_options } : {}) })) };
      const res = await api.save(hallId, doc);
      // サーバーがフロアの id を付け直したときは、それに合わせる（古い id → 新しい id を一度に置き換える）
      const saved = res && res.doc && Array.isArray(res.doc.floors) ? res.doc.floors : null;
      if (saved && saved.length === floors.length) {
        const old = { ...images };
        for (const k of Object.keys(images)) delete images[k];
        floors.forEach((f, i) => {
          if (old[f.id]) images[saved[i].id] = old[f.id];
          f.id = saved[i].id;
        });
      }
      // 背景画像は、配置を保存したあとで送る（配置にあるフロアにだけ付けられるため）。最後の状態から決める
      let failed = false;
      for (const f of floors) {
        const bg = f.background;
        if (bg && bg.pending) {
          const tok = bg.pending;
          const info = pending[tok];
          if (info) {
            try {
              await api.image(hallId, f.id, info.url);
            } catch (err) {
              // 配置は保存済みなので、サーバーと画面がずれている。「未保存」のままにして、もう一度保存してもらう
              failed = true;
              if (seq === this.loadSeq && await confirmBox("背景の画像を保存できませんでした", `${esc(f.name)}：${esc(err.message)}<br>配置は保存しました。この画像を外しますか？（外したら、もう一度「保存」してください）`, "画像を外す")) {
                f.background = null;
                this.render();
              }
              continue;
            }
            images[f.id] = info;
            // 送った画像は、元に戻す履歴の中でも「保存済み」として扱う（同じ画像を何度も送らない）
            const mark = `,"pending":"${tok}"`;
            if (seq === this.loadSeq) this.undoStack = this.undoStack.map(s => s.split(mark).join(""));
            delete pending[tok];
          }
          delete bg.pending;
        } else if (!bg && images[f.id] && !String(images[f.id].url).startsWith("/floor-presets/")) {
          // サーバーにある画像（読み込んで保存した画像も含む）を消す
          await api.image(hallId, f.id, null);
          delete images[f.id];
        }
      }
      if (seq !== this.loadSeq) return;
      if (failed) this.dirty = true;
      else if (this.rev === rev) {
        this.dirty = false;
        this.markBase();
      }
      this.source = "saved";
      this.updateEditInfo();
      toast("配置を保存しました");
    } catch (err) {
      toast(`保存できませんでした：${err.message}`);
    } finally {
      this.saving = false;
      btn.disabled = false;
    }
  },
  async resetLayout() {
    const seq = this.loadSeq, layout = this.layout;
    const fresh = await api.load(this.hallId).catch(() => null);
    if (seq !== this.loadSeq || layout !== this.layout) return;
    if (!fresh) return toast("読み込めませんでした");
    const saved = fresh.source === "saved";
    if (!(await confirmBox(saved ? "保存した配置に戻す" : "初期配置に戻す", `今の変更を消して、${saved ? "最後に保存した配置" : "初期配置"}に戻しますか？`, "戻す", true))) return;
    if (seq !== this.loadSeq || layout !== this.layout) return;
    const fl = fresh.doc.floors.find(f => f.id === layout.id) || fresh.doc.floors[0];
    this.snapshot();
    Object.assign(layout, { cells: fl.cells, labels: fl.labels || [], shapes: fl.shapes || [], background: fl.background });
    if (fl.banks) Object.assign(layout, { banks: fl.banks, bank_options: fl.bank_options });
    else { delete layout.banks; delete layout.bank_options; }
    if (fresh.images[fl.id]) this.images[layout.id] = fresh.images[fl.id];
    this.sel.clear();
    this.changed();
    this.fit(this.pref("zoom", this.defaultZoom()));
  },
  async chooseBg(file) {
    if (!file) return;
    const seq = this.loadSeq, layout = this.layout;
    try {
      toast("画像を読み込んでいます…");
      const info = await readImageFile(file);
      if (seq !== this.loadSeq || layout !== this.layout) return;
      // サーバーへは「保存」のときに送る。背景に印（pending）を付けておくので、元に戻すと画像も戻る
      const token = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      this.pendingData[token] = info;
      this.snapshot();
      const old = this.layout.background || {};
      this.layout.background = { x: old.x || 0, y: old.y || 0, scale: old.src ? 1 : (old.scale || 1), alpha: old.alpha ?? 0.35, w: info.w, h: info.h, pending: token };
      $("#showBg").checked = true;
      $("#bgScale").value = Math.log2(this.layout.background.scale);
      this.changed();
      toast("背景の画像を読み込みました。台に合わせて動かし、「保存」してください");
    } catch (err) {
      toast(`画像を読み込めませんでした：${err.message}`);
    }
  },
  /* 「マップ画像から作る」の結果を今のフロアに入れる。info は新しく選んだ画像（data URL）。null なら今の背景画像のまま */
  applyImport(res, info) {
    if (!this.isOwner || !this.doc) return;
    if (!(info && info.url) && !this.image) return toast("背景の画像が見つかりません。もう一度「マップ画像から作る」で画像を選んでください");
    this.snapshot();
    const L = this.layout;
    L.cells = res.cells;
    L.labels = [];
    L.shapes = res.shapes;
    L.banks = res.banks;
    L.bank_options = res.options;
    const old = L.background || {};
    if (info && info.url) {
      const token = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      this.pendingData[token] = info;
      L.background = { x: 0, y: 0, scale: res.scale, alpha: 0.3, w: info.w, h: info.h, pending: token };
    } else {
      // 今の背景画像の上で作り直したとき。台の位置は画像の実際の大きさ（info.w, info.h）に合わせてある
      L.background = { ...old, x: 0, y: 0, scale: res.scale, alpha: old.alpha ?? 0.3, w: info.w, h: info.h };
      if (!old.pending && this.images[L.id]) this.images[L.id] = { ...this.images[L.id], w: info.w, h: info.h };
      else if (old.pending && this.pendingData[old.pending]) this.pendingData[old.pending] = { ...this.pendingData[old.pending], w: info.w, h: info.h };
    }
    $("#showBg").checked = true;
    $("#bgScale").value = Math.log2(L.background.scale);
    this.sel.clear();
    if (!this.edit) this.setEdit(true);
    this.changed();
    this.fit();
  },
  openImport() {
    if (!window.Importer) return toast("読み込み中です。少し待ってからもう一度押してください");
    window.Importer.open();
  },
  confirm: (title, body, ok, danger) => confirmBox(title, esc(body), ok, danger),
  toast: msg => toast(msg),
  clearBg() {
    if (!this.layout.background) return;
    this.snapshot();
    // サーバーの画像は「保存」のとき、背景が無いままなら消す（元に戻せば消さない）
    this.layout.background = null;
    this.changed();
    toast("背景の画像を外しました（保存するまでは元に戻せます）");
  },
  exportJson() {
    const doc = { floors: this.doc.floors.map(f => ({ id: f.id, name: f.name, cells: f.cells, labels: f.labels || [], shapes: f.shapes || [] })) };
    const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(this.hall.hall_name || "floor").replace(/[\\/:*?"<>|]/g, "")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  async importJson(file) {
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch (e) { return toast("配置のファイルを読めませんでした"); }
    const floors = Array.isArray(data.floors) ? data.floors : (Array.isArray(data.cells) ? [data] : null);
    if (!floors || !floors.length) return toast("台の配置が入っていないファイルです");
    if (!(await confirmBox("配置を読み込む", `ファイルの配置（${floors.length}フロア・${floors.reduce((t, f) => t + (f.cells || []).length, 0)}台）で、今の配置を置き換えますか？（保存するまでは元に戻せません）`, "読み込む", true))) return;
    // ファイルの中身は数値と短い文字だけにそろえる（ほかの人からもらったファイルでも安全に）
    const seen = new Set();
    this.doc.floors = floors.slice(0, 10).map((f, i) => {
      const fl = cleanFloor(f, i);
      // 今あるフロアの id と背景はそのまま引き継ぐ
      const old = this.doc.floors[i];
      if (old) fl.id = old.id;
      const base = fl.id.slice(0, 30);
      for (let k = 2; seen.has(fl.id); k++) fl.id = `${base}_${k}`;
      seen.add(fl.id);
      fl.background = old ? old.background : null;
      if (!fl.shapes.length) fl.shapes = shapesFromCells(fl.cells, this.CW, this.CH);
      return fl;
    });
    this.dirty = true;
    this.rev = (this.rev || 0) + 1;
    this.useFloor(0);
    toast("配置を読み込みました。よければ保存してください");
  },

  showMenu(e, i) {
    const m = $("#ctxmenu");
    const w = this.toWorld(e);
    const at = { x: Math.floor(w.x / this.CW), y: Math.floor(w.y / this.CH) };
    const items = [];
    if (i != null) items.push([this.layout.cells[i].blank ? "空白マスを変更" : "台番号を変更", () => this.editNumber(i)]);
    if (i != null && !this.layout.cells[i].blank && this.sel.size === 1) items.push(["ここに空白を入れて後ろへ送る", () => this.insertBlank()]);
    if (i != null && this.bestShape(this.layout.cells[i]) >= 0) items.push(["この島の台をすべて選ぶ", () => this.selectIsland(i)]);
    if (this.sel.size) items.push(["並び順を整える", () => this.sortSel()], ["島の形にそろえる", () => this.fitSel()]);
    if (this.sel.size) items.push(["空白にする（柱・使えない台）", () => this.blankSel()], ["番号をずらす", () => this.shiftNums()], ["連番にする", () => this.renumber()], ["削除", () => this.deleteSel()], null);
    items.push(["ここに島・円卓を追加", () => this.addIsland(at)], ["ここに空白マス（柱）を追加", () => this.addBlank(at)], ["ここに文字を追加", () => this.addLabel(at)]);
    m.innerHTML = "";
    for (const it of items) {
      if (!it) { m.appendChild(document.createElement("hr")); continue; }
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = it[0];
      b.onclick = () => { m.hidden = true; it[1](); };
      m.appendChild(b);
    }
    const r = $("#floorWrap").getBoundingClientRect();
    m.hidden = false;
    let x = e.clientX - r.left, y = e.clientY - r.top;
    if (x + m.offsetWidth > r.width - 6) x = Math.max(6, r.width - m.offsetWidth - 6);
    if (y + m.offsetHeight > r.height - 6) y = Math.max(6, r.height - m.offsetHeight - 6);
    m.style.left = x + "px";
    m.style.top = y + "px";
  },

  /* ---------------- マウス・指・キー操作 ---------------- */
  bindUI() {
    const svg = this.svg;
    $("#prevDay").onclick = () => this.stepDate(-1);
    $("#nextDay").onclick = () => this.stepDate(1);
    $$("#showMode button").forEach(b => b.onclick = () => this.setMode(b.dataset.mode));
    $("#editToggle").onclick = () => this.toggleEdit();
    $("#dateBtn").onclick = e => { e.stopPropagation(); this.openCal(); };
    $("#calPrev").onclick = e => { e.stopPropagation(); this.calMonth.setMonth(this.calMonth.getMonth() - 1); this.renderCal(); };
    $("#calNext").onclick = e => { e.stopPropagation(); this.calMonth.setMonth(this.calMonth.getMonth() + 1); this.renderCal(); };
    $("#calPop").onclick = e => e.stopPropagation();
    $("#calClose").onclick = () => { $("#calPop").hidden = true; };
    document.addEventListener("click", () => { $("#calPop").hidden = true; });
    $("#rotL").onclick = () => this.rotate(-1);
    $("#rotR").onclick = () => this.rotate(1);
    $("#renameFloor").onclick = () => this.renameFloor();
    $("#delFloor").onclick = () => this.deleteFloor();
    $("#rangeNum").onclick = () => this.startPick();
    $("#sortSel").onclick = () => this.sortSel();
    $("#copySel").onclick = () => this.copySel();
    $("#pasteSel").onclick = () => this.paste();
    $("#selAll").onclick = () => this.selectAll();
    $$("#editMode button").forEach(b => b.onclick = () => this.setEditTool(b.dataset.t));
    this.editTool = "select";
    this.cellScale = this.pref("cell", 1);
    $("#cellScale").value = this.cellScale;
    $("#cellScale2").value = this.cellScale;
    const onCell = el => () => {
      this.cellScale = +el.value; $("#cellScale").value = this.cellScale; $("#cellScale2").value = this.cellScale;
      this.setPref("cell", this.cellScale); this.render();
    };
    $("#cellScale").oninput = onCell($("#cellScale"));
    $("#cellScale2").oninput = onCell($("#cellScale2"));
    $("#zoomIn").onclick = () => this.zoomAt(1.25);
    $("#zoomOut").onclick = () => this.zoomAt(1 / 1.25);
    $("#zoomFit").onclick = () => this.fit();
    $("#fullBtn").onclick = () => this.toggleFull();
    $("#showBg").checked = this.pref("bgOn", 0) === 1;
    $("#showBg").onchange = () => { this.setPref("bgOn", $("#showBg").checked ? 1 : 0); this.render(); };
    $("#showShapes").onchange = () => this.render();
    $("#remakeShapes").onclick = () => this.remakeShapes();
    $("#clearShapes").onclick = () => this.clearShapes();
    $("#addRectShape").onclick = () => this.addShape("rect");
    $("#addRingShape").onclick = () => this.addShape("arc");
    $("#dupShape").onclick = () => this.dupShape();
    $("#rotShape").onclick = () => this.rotShape();
    $("#delShape").onclick = () => this.delShape();
    $("#addBlank").onclick = () => this.addBlank();
    $("#fitAll").onclick = () => this.fitAll();
    $("#fitSel").onclick = () => this.fitSel();
    $("#autoFit").checked = this.pref("autofit", 1) === 1;
    $("#autoFit").onchange = () => this.setPref("autofit", $("#autoFit").checked ? 1 : 0);
    $("#blankSel").onclick = () => this.blankSel();
    $("#insertBlank").onclick = () => this.insertBlank();
    $("#detailClose").onclick = () => { this.closeDetail(); this.render(); };
    $("#dHilite").onclick = () => { const r = this.day[this.focusNum]; if (r) this.toggleHilite(r.m); };
    $("#autoArrange").onclick = () => this.autoArrange();
    $("#fromImage").onclick = () => this.openImport();
    $("#addIsland").onclick = () => this.addIsland();
    $("#addUnplaced").onclick = () => this.addUnplaced();
    $("#addLabel").onclick = () => this.addLabel();
    $("#shiftNums").onclick = () => this.shiftNums();
    $("#renumber").onclick = () => this.renumber();
    $("#delSel").onclick = () => this.deleteSel();
    $("#saveBtn").onclick = () => this.save();
    $("#undoBtn").onclick = () => this.undo();
    $("#resetLayout").onclick = () => this.resetLayout();
    $("#bgFile").onchange = e => { this.chooseBg(e.target.files[0]); e.target.value = ""; };
    $("#clearBg").onclick = () => this.clearBg();
    $("#exportJson").onclick = () => this.exportJson();
    $("#importFile").onchange = e => { this.importJson(e.target.files[0]); e.target.value = ""; };
    $("#etCollapse").onclick = () => $("#editTools").classList.toggle("collapsed");
    // 選んだ台の操作（スマホでは右クリックの代わり）
    $("#selMenuBtn").onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); this.showMenu({ clientX: r.left, clientY: r.top - 10 }, this.sel.size === 1 ? [...this.sel][0] : null); };
    $("#selClear").onclick = () => { this.sel.clear(); this.render(); };
    let sliderSnap = false;
    const onSlider = () => {
      const bg = this.layout.background;
      if (!bg) return;
      if (!sliderSnap) { this.snapshot(); sliderSnap = true; }
      bg.scale = +(2 ** +$("#bgScale").value).toFixed(4);
      bg.alpha = +$("#bgAlpha").value;
      this.dirty = true; this.rev = (this.rev || 0) + 1;
      const img = $("#bgImg");
      if (img && this.image) {
        img.setAttribute("width", (this.image.w || bg.w) * bg.scale);
        img.setAttribute("height", (this.image.h || bg.h) * bg.scale);
        img.setAttribute("opacity", bg.alpha);
      }
      this.updateEditInfo();
    };
    $("#bgScale").oninput = onSlider;
    $("#bgAlpha").oninput = onSlider;
    $("#bgScale").onchange = $("#bgAlpha").onchange = () => { sliderSnap = false; };

    svg.addEventListener("wheel", e => {
      e.preventDefault();
      const w = this.toWorld(e);
      const f = e.ctrlKey ? Math.exp(-e.deltaY / 100) : (e.deltaY < 0 ? 1.15 : 1 / 1.15);
      this.zoomAt(f, w.sx, w.sy);
    }, { passive: false });

    svg.addEventListener("pointerdown", e => {
      $("#ctxmenu").hidden = true;
      if (e.button === 2) return;
      this.hideTip();
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 指が離れた直後など */ }
      // 2本指：拡大縮小と移動（編集中でも）
      if (this.pointers.size === 2) {
        this.cancelDrag();
        const [a, b] = [...this.pointers.values()];
        const r = svg.getBoundingClientRect();
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, k: this.k, tx: this.tx, ty: this.ty };
        return;
      }
      if (this.pointers.size > 2) return;
      const w = this.toWorld(e);
      const cellEl = e.target.closest(".cell");
      const labelEl = e.target.closest(".label-t");
      const pan = !this.edit || this.space || e.button === 1 || this.editTool === "pan";
      if (this.pick && this.edit && cellEl) {
        const i = +cellEl.dataset.i;
        if (this.pick.start == null) { this.pick.start = i; this.render(); toast("終点（最後の番号にしたい台）をタップしてください"); }
        else this.finishPick(i);
        return;
      }
      if (pan) {
        this.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, tx: this.tx, ty: this.ty, moved: false, cellEl, t: Date.now() };
        return;
      }
      if ($("#moveBg").checked && this.layout.background) {
        this.drag = { mode: "bg", w, snap: this.snapState(), bx: this.layout.background.x || 0, by: this.layout.background.y || 0 };
        return;
      }
      if (this.editTool === "shape") {
        const hEl = e.target.closest(".shandle");
        if (hEl && this.shapeSel != null) {
          this.drag = { mode: "shandle", snap: this.snapState(), h: hEl.dataset.h, orig: { ...this.layout.shapes[this.shapeSel] }, cells: this.cellsOfShape(this.shapeSel) };
          return;
        }
        const sEl = e.target.closest(".island");
        if (sEl) {
          const si = +sEl.dataset.s;
          if (this.shapeSel !== si) { this.shapeSel = si; this.render(); }
          const sh = this.layout.shapes[si];
          const inside = this.shapeCells(sh);
          this.drag = { mode: "shape", w, si, el: this.world.querySelector(`.island[data-s="${si}"]`),
            els: inside.map(k => [k, this.world.querySelector(`.cell[data-i="${k}"]`)]) };
          return;
        }
        if (this.shapeSel != null) { this.shapeSel = null; this.render(); }
        const band = document.createElementNS(SVGNS, "rect");
        band.setAttribute("class", "band");
        this.world.appendChild(band);
        this.drag = { mode: "newshape", w, band };
        return;
      }
      if (labelEl) {
        const i = +labelEl.dataset.l;
        this.drag = { mode: "label", snap: this.snapState(), i, w, ox: this.layout.labels[i].x, oy: this.layout.labels[i].y, el: labelEl };
        return;
      }
      if (cellEl && e.altKey) { this.selectIsland(+cellEl.dataset.i); return; }
      if (cellEl) {
        const i = +cellEl.dataset.i;
        // タッチや Shift・Ctrl は、選ぶ・外すだけ（タッチで動かすのは選んである台）
        if (e.shiftKey || e.ctrlKey || (e.pointerType === "touch" && !this.sel.has(i))) {
          this.sel.has(i) ? this.sel.delete(i) : this.sel.add(i);
          this.render();
          return;
        }
        if (!this.sel.has(i)) { this.sel = new Set([i]); this.render(); }
        this.drag = { mode: "move", w, sx: e.clientX, sy: e.clientY, tapIdx: i, els: [...this.sel].map(k => [k, this.world.querySelector(`.cell[data-i="${k}"]`)]) };
        if (this.drag.els.length === 1) this.drag.els[0][1].classList.add("dragging");
        return;
      }
      if (!(e.shiftKey || e.ctrlKey) && e.pointerType !== "touch") { this.sel.clear(); this.render(); }
      const band = document.createElementNS(SVGNS, "rect");
      band.setAttribute("class", "band");
      this.world.appendChild(band);
      this.drag = { mode: "band", w, band, add: e.shiftKey || e.ctrlKey || e.pointerType === "touch" };
    });

    svg.addEventListener("pointermove", e => {
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const r = svg.getBoundingClientRect();
        const p = this.pinch;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const nk = Math.min(Math.max(p.k * d / Math.max(p.d, 1), 0.15), 4);
        const f = nk / p.k;
        this.k = nk;
        this.tx = mx - (p.mx - p.tx) * f;
        this.ty = my - (p.my - p.ty) * f;
        this.applyTransform();
        return;
      }
      const d = this.drag;
      if (!d) {
        const cellEl = e.target.closest(".cell");
        const cc = cellEl && this.layout.cells[+cellEl.dataset.i];
        if (cc && !cc.blank) this.showTip(e, cc.num); else this.hideTip();
        return;
      }
      const w = this.toWorld(e);
      if (d.mode === "pan") {
        const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
        if (Math.abs(dx) + Math.abs(dy) > (e.pointerType === "touch" ? 8 : 4)) { d.moved = true; svg.classList.add("panning"); }
        if (d.moved) { this.tx = d.tx + dx; this.ty = d.ty + dy; this.applyTransform(); }
      } else if (d.mode === "move") {
        if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 4) return;
        d.moved = true;
        if (d.els.length === 1) {
          const under = document.elementFromPoint(e.clientX, e.clientY);
          const t = under && under.closest(".cell");
          if (d.target && d.target !== t) d.target.classList.remove("droptarget");
          d.target = t && +t.dataset.i !== d.els[0][0] ? t : null;
          if (d.target) d.target.classList.add("droptarget");
        }
        const dx = w.x - d.w.x, dy = w.y - d.w.y;
        for (const [k, el] of d.els) {
          const c = this.layout.cells[k];
          if (el) el.setAttribute("transform", `translate(${c.x * this.CW + dx} ${c.y * this.CH + dy})`);
        }
      } else if (d.mode === "shape") {
        const dx = w.x - d.w.x, dy = w.y - d.w.y;
        const tr = `translate(${dx} ${dy})`;
        if (d.el) d.el.setAttribute("transform", tr);
        const g = $("#shapeHandles");
        if (g) g.setAttribute("transform", tr);
        for (const [k, el] of d.els) {
          const c = this.layout.cells[k];
          if (el) el.setAttribute("transform", `translate(${c.x * this.CW + dx} ${c.y * this.CH + dy})`);
        }
      } else if (d.mode === "shandle") {
        this.dragHandle(d, w);
        this.redrawShape();
      } else if (d.mode === "band" || d.mode === "newshape") {
        const x = Math.min(w.x, d.w.x), y = Math.min(w.y, d.w.y);
        d.band.setAttribute("x", x); d.band.setAttribute("y", y);
        d.band.setAttribute("width", Math.abs(w.x - d.w.x)); d.band.setAttribute("height", Math.abs(w.y - d.w.y));
      } else if (d.mode === "bg") {
        const bg = this.layout.background;
        bg.x = d.bx + (w.x - d.w.x); bg.y = d.by + (w.y - d.w.y);
        const img = $("#bgImg");
        if (img) { img.setAttribute("x", bg.x); img.setAttribute("y", bg.y); }
      } else if (d.mode === "label") {
        d.el.setAttribute("x", d.ox * this.CW + (w.x - d.w.x));
        d.el.setAttribute("y", d.oy * this.CH + this.CH / 2 + (w.y - d.w.y));
      }
    });

    const endPointer = e => {
      this.pointers.delete(e.pointerId);
      if (this.pinch) {
        if (this.pointers.size < 2) { this.pinch = null; this.setPref("zoom", this.k); }
        return;
      }
      const d = this.drag;
      this.drag = null;
      svg.classList.remove("panning");
      if (!d) return;
      if (e.type === "pointercancel") { this.drag = d; this.cancelDrag(); return; }
      const w = this.toWorld(e);
      const q = v => Math.round(v * 4) / 4;
      if (d.mode === "pan") {
        if (!d.moved && !this.edit) {
          const cc = d.cellEl && this.layout.cells[+d.cellEl.dataset.i];
          if (cc && !cc.blank) { if (this.focusNum === cc.num) { this.closeDetail(); this.render(); } else this.openDetail(cc.num); }
          else if (this.focusNum != null) { this.closeDetail(); this.render(); }
        } else if (!d.moved && this.edit && d.cellEl && e.pointerType === "touch") {
          // 画面移動モードで台をタップしたら、その台を選ぶ
          const i = +d.cellEl.dataset.i;
          this.sel.has(i) ? this.sel.delete(i) : this.sel.add(i);
          this.render();
        }
      } else if (d.mode === "move" && !d.moved) {
        if (e.pointerType === "touch") { this.sel.delete(d.tapIdx); }
        this.render();
      } else if (d.mode === "move" && d.target) {
        const a = this.layout.cells[d.els[0][0]], b = this.layout.cells[+d.target.dataset.i];
        this.snapshot();
        [a.x, b.x] = [b.x, a.x]; [a.y, b.y] = [b.y, a.y];
        this.changed();
        toast(`${a.num ?? "空白"} と ${b.num ?? "空白"} の位置を入れ替えました`);
      } else if (d.mode === "move") {
        const gx = q((w.x - d.w.x) / this.CW), gy = q((w.y - d.w.y) / this.CH);
        if (gx || gy) {
          this.snapshot();
          for (const [k] of d.els) {
            const c = this.layout.cells[k];
            c.x = +(c.x + gx).toFixed(3); c.y = +(c.y + gy).toFixed(3);
          }
          if (this.autoFit()) {
            const ss = new Set(d.els.map(([k]) => this.bestShape(this.layout.cells[k])).filter(s => s >= 0));
            for (const s of ss) this.fitShape(s);
          }
          this.changed();
        } else this.render();
      } else if (d.mode === "shape") {
        const dx = w.x - d.w.x, dy = w.y - d.w.y;
        if (Math.abs(dx) + Math.abs(dy) > 2 / this.k) {
          this.snapshot();
          this.moveShape(this.layout.shapes[d.si], dx, dy);
          for (const [k] of d.els) {
            const c = this.layout.cells[k];
            c.x = +(c.x + dx / this.CW).toFixed(3); c.y = +(c.y + dy / this.CH).toFixed(3);
          }
          this.changed();
        } else this.render();
      } else if (d.mode === "shandle") {
        if (!this.dragMoved(d)) { this.render(); return; }
        this.snapshot(d.snap);
        if (this.autoFit() && d.cells.length) this.fitShape(this.shapeSel, d.cells);
        this.changed();
      } else if (d.mode === "newshape") {
        d.band.remove();
        const x0 = Math.min(w.x, d.w.x), y0 = Math.min(w.y, d.w.y), ww = Math.abs(w.x - d.w.x), hh = Math.abs(w.y - d.w.y);
        if (ww > 12 && hh > 12) {
          this.snapshot();
          this.layout.shapes = this.layout.shapes || [];
          this.layout.shapes.push({ t: "rect", x: +x0.toFixed(1), y: +y0.toFixed(1), w: +ww.toFixed(1), h: +hh.toFixed(1) });
          this.shapeSel = this.layout.shapes.length - 1;
          this.changed();
        }
      } else if (d.mode === "band") {
        const x0 = Math.min(w.x, d.w.x), x1 = Math.max(w.x, d.w.x), y0 = Math.min(w.y, d.w.y), y1 = Math.max(w.y, d.w.y);
        if (!d.add) this.sel.clear();
        this.layout.cells.forEach((c, i) => {
          const cx = (c.x + 0.5) * this.CW, cy = (c.y + 0.5) * this.CH;
          if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) this.sel.add(i);
        });
        this.render();
      } else if (d.mode === "bg") {
        if (this.dragMoved(d)) { this.snapshot(d.snap); this.changed(); } else this.render();
      } else if (d.mode === "label") {
        const lb = this.layout.labels[d.i];
        const nx = q(d.ox + (w.x - d.w.x) / this.CW), ny = q(d.oy + (w.y - d.w.y) / this.CH);
        if (nx === lb.x && ny === lb.y) { this.render(); return; }
        this.snapshot(d.snap);
        lb.x = nx; lb.y = ny;
        this.changed();
      }
    };
    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);

    svg.addEventListener("dblclick", e => {
      if (!this.edit) return;
      const cellEl = e.target.closest(".cell");
      const labelEl = e.target.closest(".label-t");
      if (cellEl) this.editNumber(+cellEl.dataset.i);
      else if (labelEl) this.editLabel(+labelEl.dataset.l);
    });
    svg.addEventListener("contextmenu", e => {
      e.preventDefault();
      if (!this.edit) return;
      const cellEl = e.target.closest(".cell");
      const i = cellEl ? +cellEl.dataset.i : null;
      if (i != null && !this.sel.has(i)) { this.sel = new Set([i]); this.render(); }
      this.showMenu(e, i);
    });
    svg.addEventListener("pointerleave", () => this.hideTip());
    document.addEventListener("click", e => {
      if (!e.target.closest("#ctxmenu") && !e.target.closest("#selMenuBtn")) $("#ctxmenu").hidden = true;
      // 「表示」メニューは外をクリックしたら閉じる
      $$(".fm details.mapopts[open]").forEach(dt => { if (!dt.contains(e.target)) dt.open = false; });
    });

    document.addEventListener("keydown", e => {
      if (!this.visible() || !$("#fmModal").hidden) return;
      if ($("#fmImport") && !$("#fmImport").hidden) return;
      if (e.target.matches("input, select, textarea")) return;
      const k = e.key.toLowerCase();
      if (e.key === " " && this.edit) { this.space = true; svg.classList.add("space"); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && k === "s") { e.preventDefault(); if (this.edit) this.save(); return; }
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (this.edit) this.undo(); return; }
      if (this.edit && (e.ctrlKey || e.metaKey) && k === "c") { e.preventDefault(); this.copySel(); return; }
      if (this.edit && (e.ctrlKey || e.metaKey) && k === "v") { e.preventDefault(); this.paste(); return; }
      if (this.edit && (e.ctrlKey || e.metaKey) && k === "a") { e.preventDefault(); this.selectAll(); return; }
      if (this.edit && !e.ctrlKey && k === "h") { this.setEditTool(this.editTool === "pan" ? "select" : "pan"); return; }
      if (this.edit && !e.ctrlKey && k === "j") { this.setEditTool(this.editTool === "shape" ? "select" : "shape"); return; }
      if (e.key === "Escape") {
        const openMenu = $(".fm details.mapopts[open]");
        if (openMenu) { openMenu.open = false; return; }
        if (this.full) return this.toggleFull(false);
        this.pick = null; this.hilite = null; this.sel.clear(); this.shapeSel = null; this.closeDetail(); this.render(); return;
      }
      if (e.key === "+" || e.key === ";") return this.zoomAt(1.2);
      if (e.key === "-") return this.zoomAt(1 / 1.2);
      if (e.key === "PageUp") return this.stepDate(-1);
      if (e.key === "PageDown") return this.stepDate(1);
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (this.edit && this.editTool === "shape" && this.shapeSel != null) {
        if (e.key === "Delete" || e.key === "Backspace") { this.delShape(); return; }
        if (arrows[e.key]) {
          e.preventDefault();
          const f = e.shiftKey ? 2 : 10, dx = arrows[e.key][0] * f, dy = arrows[e.key][1] * f;
          const sh = this.layout.shapes[this.shapeSel];
          const inside = this.shapeCells(sh);
          this.snapshot();
          this.moveShape(sh, dx, dy);
          for (const i of inside) { const c = this.layout.cells[i]; c.x = +(c.x + dx / this.CW).toFixed(3); c.y = +(c.y + dy / this.CH).toFixed(3); }
          this.changed();
          return;
        }
      }
      if (arrows[e.key]) {
        if (this.edit && this.sel.size) {
          e.preventDefault();
          const f = e.shiftKey ? 0.25 : 1;
          this.snapshot();
          for (const i of this.sel) {
            const c = this.layout.cells[i];
            c.x = +(c.x + arrows[e.key][0] * f).toFixed(3); c.y = +(c.y + arrows[e.key][1] * f).toFixed(3);
          }
          this.changed();
        } else if (!this.edit && arrows[e.key][0]) { e.preventDefault(); this.stepDate(arrows[e.key][0]); }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && this.edit) this.deleteSel();
    });
    document.addEventListener("keyup", e => { if (e.key === " ") { this.space = false; svg.classList.toggle("space", this.editTool === "pan"); } });
    window.addEventListener("resize", () => { this.sizeToViewport(); this.applyTransform(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (this.pendingFit != null) this.fit(this.pendingFit); }).observe(svg);
    window.addEventListener("beforeunload", e => { if (this.dirty) { e.preventDefault(); e.returnValue = ""; } });
  },
  visible() { const t = document.getElementById("tab-floormap"); return t && t.classList.contains("active"); },
  cancelDrag() {
    const d = this.drag;
    this.drag = null;
    if (d && d.band) d.band.remove();
    this.svg.classList.remove("panning");
    if (!d || d.mode === "pan") return;
    // 背景や島の形は動かしている途中で配置そのものが変わっているので、変わっていれば「変更あり」にする
    if ((d.mode === "bg" || d.mode === "shandle") && this.dragMoved(d)) { this.snapshot(d.snap); this.changed(); }
    else this.render();
  },
  dragMoved(d) {
    if (d.mode === "bg") { const bg = this.layout.background; return !!bg && ((bg.x || 0) !== d.bx || (bg.y || 0) !== d.by); }
    if (d.mode === "shandle") return JSON.stringify(this.layout.shapes[this.shapeSel]) !== JSON.stringify(d.orig);
    return false;
  },

  /* タブを開いたとき・画面の大きさが変わったとき：マップが画面の下まで届く高さにする */
  onShow() {
    this.init();
    this.sizeToViewport();
    this.scrollMapIntoView();
    if (this.pendingFit != null) this.fit(this.pendingFit); else this.applyTransform();
  },
  /* スマホではマップを画面いっぱいに使う（上へスクロールすればホール名などに戻れる） */
  scrollMapIntoView() {
    if (!isNarrow() || !this.visible() || this.full) return;
    const root = $("#fmWrapRoot");
    if (root) window.scrollTo({ top: root.getBoundingClientRect().top + window.scrollY - 4 });
  },
  sizeToViewport() {
    const root = $("#fmWrapRoot");
    if (!root || this.full) return;
    let h;
    if (isNarrow()) h = Math.max(360, window.innerHeight - 8);
    else {
      const top = root.getBoundingClientRect().top + window.scrollY;
      h = Math.max(560, window.innerHeight - Math.min(top, 220) - 12);
    }
    root.style.height = h + "px";
  },
  toggleFull(on = !this.full) {
    // 広さが変わるので、今見ている倍率のまま中心を合わせ直す（全体表示だったときは全体に合わせ直す）
    const r0 = this.svg.getBoundingClientRect();
    const cx = (r0.width / 2 - this.tx) / this.k, cy = (r0.height / 2 - this.ty) / this.k;
    const wasFit = this.k <= this.fitK() * 1.02;
    this.full = on;
    const root = $("#fmWrapRoot");
    root.classList.toggle("full", on);
    document.body.classList.toggle("fm-noscroll", on);
    $("#fullBtn").setAttribute("aria-pressed", on);
    $("#fullBtn").title = on ? "全画面を終える（Esc）" : "全画面で表示";
    if (on) root.style.height = ""; else this.sizeToViewport();
    requestAnimationFrame(() => {
      if (wasFit) return this.fit();
      const r = this.svg.getBoundingClientRect();
      this.tx = r.width / 2 - cx * this.k; this.ty = r.height / 2 - cy * this.k;
      this.applyTransform();
    });
  },

  /* ---------------- フロア（1F・2F…） ---------------- */
  allCells() { return (this.doc ? this.doc.floors : [this.layout]).flatMap(f => f.cells); },
  useFloor(i, refresh = true) {
    this.floorIdx = i;
    this.layout = this.doc.floors[i];
    this.layout.labels = this.layout.labels || [];
    this.layout.shapes = this.layout.shapes || [];
    this.shapeSel = null;
    this.undoStack = [];
    this.sel.clear();
    this.renderFloorTabs();
    if (refresh) { this.render(); this.fit(this.pref("zoom", this.defaultZoom())); }
  },
  renderFloorTabs() {
    const box = $("#floorTabs");
    const fl = this.doc ? this.doc.floors : [];
    const many = fl.length > 1;
    box.innerHTML = (many || this.edit ? fl.map((f, i) => `<button type="button" role="tab" data-i="${i}" aria-checked="${i === this.floorIdx}">${esc(f.name)}</button>`).join("") : "") +
      (this.isOwner ? `<button type="button" class="addfloor" id="addFloor" title="フロアを追加">＋ フロア</button>` : "");
    box.hidden = !many && !this.isOwner;
    $$("#floorTabs [data-i]").forEach(b => {
      b.onclick = () => { if (+b.dataset.i !== this.floorIdx) this.useFloor(+b.dataset.i); };
      b.ondblclick = () => this.renameFloor(+b.dataset.i);
    });
    const add = $("#addFloor");
    if (add) add.onclick = () => this.addFloor();
    $("#delFloor").disabled = fl.length <= 1;
  },
  async addFloor() {
    const n = this.doc.floors.length;
    if (n >= 10) return toast("フロアは10個までです");
    const v = await dialog({ title: "フロアを追加", body: "新しいフロアの配置は「島・円卓を追加」などで作れます。", ok: "追加",
      fields: [{ name: "name", label: "フロアの名前", value: `${n + 1}F` }] });
    if (!v || !v.name.trim()) return;
    this.doc.floors.push({ id: "f" + Date.now().toString(36), name: v.name.trim().slice(0, 20), cells: [], labels: [], shapes: [], background: null });
    this.dirty = true; this.rev = (this.rev || 0) + 1;
    this.useFloor(n);
    if (!this.edit) this.setEdit(true);
  },
  async renameFloor(i = this.floorIdx) {
    if (!this.isOwner) return;
    const f = this.doc.floors[i];
    const v = await dialog({ title: "フロアの名前を変える", ok: "変更", fields: [{ name: "name", label: "フロアの名前", value: f.name }] });
    if (!v || !v.name.trim()) return;
    f.name = v.name.trim().slice(0, 20);
    this.dirty = true; this.rev = (this.rev || 0) + 1;
    this.renderFloorTabs();
    this.updateEditInfo();
  },
  async deleteFloor() {
    if (this.doc.floors.length <= 1) return toast("フロアが1つだけのときは削除できません");
    const f = this.layout;
    if (!(await confirmBox("フロアを削除", `「${esc(f.name)}」とその台の配置（${f.cells.length}台）を削除しますか？保存するまでは、ホールを開き直せば戻せます。`, "削除", true))) return;
    this.doc.floors.splice(this.floorIdx, 1);
    this.dirty = true; this.rev = (this.rev || 0) + 1;
    this.useFloor(Math.max(0, this.floorIdx - 1));
  },

  /* ---------------- カレンダー ---------------- */
  openCal() {
    const pop = $("#calPop");
    if (!pop.hidden) { pop.hidden = true; return; }
    if (!this.dates.length) return toast("まだデータがありません（毎時自動で取り込みます）");
    const d = isoToDate(this.date) || new Date();
    this.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    this.renderCal();
    pop.hidden = false;
  },
  renderCal() {
    const m = this.calMonth;
    const isos = Object.keys(this.totals || {}).sort();
    $("#calTitle").textContent = `${m.getFullYear()}年${m.getMonth() + 1}月`;
    const ym = d => d.getFullYear() * 12 + d.getMonth();
    const first = isos[0] ? isoToDate(isos[0]) : m, last = isos.length ? isoToDate(isos[isos.length - 1]) : m;
    $("#calPrev").disabled = ym(m) <= ym(first);
    $("#calNext").disabled = ym(m) >= ym(last);
    const cells = [];
    const startWd = m.getDay();
    for (let i = 0; i < startWd; i++) cells.push(`<span></span>`);
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const pad = n => String(n).padStart(2, "0");
    const fmtMan = v => (v > 0 ? "+" : "") + (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + "万" : v.toLocaleString("ja-JP"));
    for (let day = 1; day <= days; day++) {
      const iso = `${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(day)}`;
      const rec = this.totals[iso];
      const wd = (startWd + day - 1) % 7;
      const cls = ["cal-day", wd === 0 ? "sun" : wd === 6 ? "sat" : ""];
      if (rec) {
        cls.push("has", rec.total > 0 ? "plus" : rec.total < 0 ? "minus" : "");
        if (Math.abs(rec.total) >= 50000) cls.push("big");
        if (iso === this.date) cls.push("cur");
      }
      cells.push(rec
        ? `<button type="button" class="${cls.join(" ")}" data-iso="${iso}" title="${m.getMonth() + 1}/${day}：総差枚 ${fmtDiff(rec.total)}枚／プラス ${rec.plus}/${rec.n}台"><span class="d">${day}</span><span class="t">${fmtMan(rec.total)}</span></button>`
        : `<span class="${cls.join(" ")}"><span class="d">${day}</span></span>`);
    }
    $("#calGrid").innerHTML = cells.join("");
    $$("#calGrid button").forEach(b => b.onclick = () => {
      this.date = b.dataset.iso; $("#calPop").hidden = true; this.loadDay();
    });
  },

  /* ---------------- 回転（円卓は1台分ずつ） ---------------- */
  rotate(dir) {
    if (!this.sel.size) return toast("回したい台（円卓なら円卓の台すべて）を選んでください");
    const idx = [...this.sel];
    const pts = idx.map(i => { const c = this.layout.cells[i]; return [(c.x + 0.5) * this.CW, (c.y + 0.5) * this.CH]; });
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const rs = pts.map(p => Math.hypot(p[0] - cx, p[1] - cy));
    const mr = rs.reduce((a, b) => a + b, 0) / rs.length;
    const round = idx.length >= 4 && mr > 0 && Math.max(...rs.map(r => Math.abs(r - mr))) / mr < 0.18;
    const ang = dir * (round ? 2 * Math.PI / idx.length : Math.PI / 12);
    this.snapshot();
    idx.forEach((i, k) => {
      const [x, y] = pts[k];
      const nx = cx + (x - cx) * Math.cos(ang) - (y - cy) * Math.sin(ang);
      const ny = cy + (x - cx) * Math.sin(ang) + (y - cy) * Math.cos(ang);
      const c = this.layout.cells[i];
      c.x = +(nx / this.CW - 0.5).toFixed(3); c.y = +(ny / this.CH - 0.5).toFixed(3);
    });
    this.changed();
  },

  /* ---------------- 始点と終点を選んで番号を振る ---------------- */
  startPick() {
    this.pick = { start: null };
    this.sel.clear();
    this.render();
    toast("始点（最初の番号にしたい台）をタップしてください");
  },
  rangeCells(a, b) {
    const A = this.layout.cells[a], B = this.layout.cells[b];
    const x0 = Math.min(A.x, B.x) - 0.3, x1 = Math.max(A.x, B.x) + 0.3, y0 = Math.min(A.y, B.y) - 0.3, y1 = Math.max(A.y, B.y) + 0.3;
    const idx = this.layout.cells.map((c, i) => i).filter(i => { const c = this.layout.cells[i]; return c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1; });
    return this.lines(idx, a, b);
  },
  lines(idx, a = null, b = null) {
    const C = this.layout.cells;
    const xs = idx.map(i => C[i].x), ys = idx.map(i => C[i].y);
    const vertical = (Math.max(...ys) - Math.min(...ys)) * this.CH > (Math.max(...xs) - Math.min(...xs)) * this.CW;
    const key = i => vertical ? C[i].x : C[i].y;
    const along = i => vertical ? C[i].y : C[i].x;
    const rows = [];
    for (const i of [...idx].sort((p, q) => key(p) - key(q))) {
      const row = rows.find(r => Math.abs(r.k - key(i)) < 0.4);
      if (row) row.items.push(i); else rows.push({ k: key(i), items: [i] });
    }
    if (a != null && b != null && key(b) < key(a)) rows.reverse();
    const fwd = a != null && b != null ? along(b) >= along(a) || Math.abs(along(b) - along(a)) < 0.3 : true;
    return { rows, vertical, fwd, along };
  },
  pathOrder(L, snake) {
    const order = [];
    L.rows.forEach((r, k) => {
      const asc = [...r.items].sort((p, q) => L.along(p) - L.along(q));
      const forward = snake ? (k % 2 === 0 ? L.fwd : !L.fwd) : L.fwd;
      order.push(...(forward ? asc : asc.reverse()));
    });
    return order;
  },
  async sortSel() {
    if (this.sel.size < 2) return toast("並べ直したい台を2台以上選んでください（「この島の台をすべて選ぶ」が便利です）");
    const idx = [...this.sel];
    const circ = this.circleInfo(idx);
    let order;
    if (circ) {
      const show = (rev, snake) => { this.sel = new Set(idx); this.preview = this.circleOrder(circ, idx, null, null, rev, snake); this.render(); };
      const p = dialog({ title: "並び順を整える（円卓・弧）", ok: "整える",
        body: `選んだ${idx.length}台の台番号を、円に沿って小さい順になるように並べ直します。${circ.ring ? "いちばん小さい番号の台から回ります。" : "弧の端から回ります。"}画面の小さな数字が新しい順番です。`,
        fields: [{ name: "rev", type: "checkbox", label: "反時計回りにする", value: false },
                 { name: "snake", type: "checkbox", label: "輪ごとに折り返す", value: false }] });
      const upd = () => show($("#f_rev").checked, $("#f_snake").checked);
      $("#f_rev").onchange = $("#f_snake").onchange = upd;
      upd();
      const v = await p;
      this.preview = null;
      if (!v) { this.render(); return; }
      order = this.circleOrder(circ, idx, null, null, v.rev, v.snake);
    } else {
      const L = this.lines(idx);
      const v = await dialog({ title: "並び順を整える", ok: "整える",
        body: `選んだ${idx.length}台の台番号を、${L.vertical ? "上から下" : "左から右"}へ小さい順になるように並べ直します（番号は増えたり減ったりしません）。`,
        fields: [{ name: "rev", type: "checkbox", label: L.vertical ? "下から上へにする" : "右から左へにする", value: false },
                 { name: "snake", type: "checkbox", label: "列ごとに折り返す（U字）", value: false }] });
      if (!v) return;
      if (v.rev) L.fwd = false;
      order = this.pathOrder(L, v.snake);
    }
    order = order.filter(i => !this.layout.cells[i].blank);
    const nums = order.map(i => this.layout.cells[i].num).sort((p, q) => p - q);
    this.snapshot();
    order.forEach((i, k) => { this.layout.cells[i].num = nums[k]; });
    this.changed();
    toast("並び順を整えました（元に戻せます）");
  },
  copySel() {
    if (!this.sel.size) return toast("コピーしたい台を選んでください");
    const clip = [...this.sel].map(i => { const c = this.layout.cells[i]; return c.blank ? { blank: c.blank, x: c.x, y: c.y } : { num: c.num, x: c.x, y: c.y }; });
    this.clip = clip;
    try { localStorage.setItem("fm.clip", JSON.stringify(clip)); } catch (e) { /* 保存できなくても動く */ }
    toast(`${clip.length}台をコピーしました。ほかのフロアやホールでも貼り付けられます`);
  },
  paste() {
    let clip = this.clip;
    if (!clip) { try { clip = JSON.parse(localStorage.getItem("fm.clip") || "null"); } catch (e) { clip = null; } }
    if (!clip || !clip.length) return toast("コピーした台がありません");
    const mx = Math.min(...clip.map(c => c.x)), my = Math.min(...clip.map(c => c.y));
    const p = this.viewCenterGrid();
    this.addCells(clip.map(c => ({ ...c, x: +(c.x - mx + p.x).toFixed(3), y: +(c.y - my + p.y).toFixed(3) })));
    toast(`${clip.length}台を貼り付けました（選択中）。ドラッグで位置を合わせてください。番号が重なる台は赤い点線の枠になります`);
  },
  selectAll() {
    this.sel = new Set(this.layout.cells.map((_, i) => i));
    this.render();
  },
  setEditTool(t) {
    const was = this.editTool;
    this.editTool = t;
    $$("#editMode button").forEach(b => b.setAttribute("aria-checked", b.dataset.t === t));
    this.svg.classList.toggle("space", t === "pan");
    this.svg.classList.toggle("shapemode", this.edit && t === "shape");
    if (t !== "shape") this.shapeSel = null;
    else this.sel.clear();
    if (this.layout && (was === "shape") !== (t === "shape")) this.render();
    if (t === "shape" && was !== "shape") toast("島をタップで選ぶ・ドラッグで動かす・丸で大きさを変える。何もない所をドラッグで四角の島を描けます");
  },
  async finishPick(endIdx) {
    const a = this.pick.start;
    this.pick = null;
    const circ = this.circleInfo([a, endIdx]);
    const cand = circ ? this.circleCand(circ, a, endIdx) : null;
    const L = circ ? null : this.rangeCells(a, endIdx);
    const pathOf = (snake, rev) => circ ? this.circleOrder(circ, cand, a, endIdx, rev, snake) : this.pathOrder(L, snake);
    const rows = circ ? [{ items: pathOf(false, false) }] : L.rows;
    const A = this.layout.cells[a];
    const models = {};
    for (const [n, r] of Object.entries(this.day)) (models[r.m] = models[r.m] || []).push(+n);
    for (const v of Object.values(models)) v.sort((p, q) => p - q);
    const names = Object.keys(models).sort((p, q) => models[p][0] - models[q][0]);
    const count = rows.reduce((t, r) => t + r.items.filter(i => !this.layout.cells[i].blank).length, 0);
    const guess = (() => {
      const ms = rows.flatMap(r => r.items).map(i => (this.day[this.layout.cells[i].num] || {}).m).filter(Boolean);
      const freq = {}; ms.forEach(m => freq[m] = (freq[m] || 0) + 1);
      return Object.keys(freq).sort((p, q) => freq[q] - freq[p])[0];
    })();
    this.sel = new Set(rows.flatMap(r => r.items));
    this.render();
    const def = guess && models[guess] ? guess : (names[0] || "");
    const p = dialog({
      title: `${count}台に番号を振る`,
      body: "始点から終点に向かって、選んだ機種の台番号を順番に入れます。",
      ok: "番号を振る", fields: [
        { name: "model", label: "機種（この日のデータにある機種）", type: "select", value: def,
          options: [...names.map(n => [n, `${models[n][0]}〜${models[n][models[n].length - 1]}　${n}（${models[n].length}台）`]), ["", "機種を使わず連番にする"]] },
        { name: "first", label: "最初の台番号", type: "number", value: (models[def] || [A.num])[0] },
        { name: "snake", type: "checkbox", label: circ ? "輪ごとに折り返す" : "2列目からは折り返す（U字）", value: !circ && rows.length > 1 },
        ...(circ ? [{ name: "rev", type: "checkbox", label: "反対回りにする（一周させたいときなど）", value: false }] : []),
      ],
    });
    const sel = $("#f_model");
    if (sel) sel.onchange = () => { const v = models[sel.value]; if (v) $("#f_first").value = v[0]; };
    const upd = () => {
      this.preview = pathOf($("#f_snake").checked, circ ? $("#f_rev").checked : false);
      this.sel = new Set(this.preview);
      this.render();
    };
    $("#f_snake").onchange = upd;
    if (circ) $("#f_rev").onchange = upd;
    upd();
    const v = await p;
    this.preview = null;
    if (!v) { this.render(); return; }
    const order = pathOf(v.snake, !!v.rev).filter(i => !this.layout.cells[i].blank);
    let nums;
    if (v.model && models[v.model]) {
      const list = models[v.model];
      const st = Math.max(0, list.findIndex(n => n >= +v.first));
      nums = list.slice(st, st + order.length);
      if (nums.length < order.length) toast(`${v.model}は${nums.length}台分しか番号がないため、残り${order.length - nums.length}台はそのままです`);
    } else nums = seqFrom(+v.first, order.length, true);
    this.snapshot();
    order.forEach((i, k) => { if (nums[k] != null) this.layout.cells[i].num = nums[k]; });
    this.changed();
    toast(`${Math.min(nums.length, order.length)}台に番号を振りました（元に戻せます）`);
  },

  async editLabel(i) {
    const lb = this.layout.labels[i];
    const v = await dialog({ title: "文字を変更", body: "空にすると削除します。", ok: "変更", fields: [{ name: "t", label: "文字", value: lb.text }] });
    if (!v) return;
    this.snapshot();
    if (v.t.trim()) lb.text = v.t.trim().slice(0, 40); else this.layout.labels.splice(i, 1);
    this.changed();
  },
};

/* 台の並びから島の形を作る。隣り合う台を1本の島にまとめ、輪の形の所は円卓にする（デスクトップ版と同じ） */
function shapesFromCells(cells, W = 60, H = 50, pad = 6) {
  const out = [];
  const used = new Set();
  const free = cells.map((_, i) => i).filter(i => !used.has(i));
  const seen = new Set();
  for (const i of free) {
    if (seen.has(i)) continue;
    const grp = [], stack = [i];
    seen.add(i);
    while (stack.length) {
      const k = stack.pop();
      grp.push(k);
      for (const j of free) {
        if (!seen.has(j) && Math.hypot((cells[j].x - cells[k].x) * W, (cells[j].y - cells[k].y) * H) < W * 1.9) { seen.add(j); stack.push(j); }
      }
    }
    if (grp.length < 5) continue;
    const cx = grp.reduce((t, g) => t + (cells[g].x + 0.5) * W, 0) / grp.length;
    const cy = grp.reduce((t, g) => t + (cells[g].y + 0.5) * H, 0) / grp.length;
    const rs = grp.map(g => Math.hypot((cells[g].x + 0.5) * W - cx, (cells[g].y + 0.5) * H - cy));
    const mr = rs.reduce((a, b) => a + b, 0) / rs.length;
    if (mr > W && Math.max(...rs.map(r => Math.abs(r - mr))) < mr * 0.3) {
      grp.forEach(g => used.add(g));
      out.push({ t: "arc", cx: +cx.toFixed(1), cy: +cy.toFixed(1), r0: +(mr - H * 0.75).toFixed(1), r1: +(mr + H * 0.75).toFixed(1), a0: null, a1: null });
    }
  }
  for (let i = 0; i < cells.length; i++) {
    if (used.has(i)) continue;
    const group = [i];
    used.add(i);
    let changed = true;
    while (changed) {
      changed = false;
      for (let j = 0; j < cells.length; j++) {
        if (used.has(j)) continue;
        const d = cells[j];
        if (group.some(g => Math.abs(d.y - cells[g].y) < 0.3 && Math.abs(d.x - cells[g].x) < 1.3) ||
            group.some(g => Math.abs(d.x - cells[g].x) < 0.3 && Math.abs(d.y - cells[g].y) < 1.3)) {
          group.push(j); used.add(j); changed = true;
        }
      }
    }
    const xs = group.map(g => cells[g].x), ys = group.map(g => cells[g].y);
    out.push({ t: "rect", x: +(Math.min(...xs) * W - pad).toFixed(1), y: +(Math.min(...ys) * H - pad).toFixed(1),
      w: +((Math.max(...xs) - Math.min(...xs) + 1) * W + pad * 2).toFixed(1), h: +((Math.max(...ys) - Math.min(...ys) + 1) * H + pad * 2).toFixed(1) });
  }
  return out;
}

window.Floor = Floor;
})();
