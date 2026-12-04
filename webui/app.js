/* 画面全体：メニュー・ダイアログ・データ取得・機種名の設定 */
"use strict";

window.__errs = [];
window.addEventListener("error", e => window.__errs.push(`${e.message} @${(e.filename || "").split("/").pop()}:${e.lineno}`));
window.addEventListener("unhandledrejection", e => window.__errs.push("promise: " + (e.reason && (e.reason.message || e.reason))));

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const api = () => window.pywebview.api;
const App = { init: null, view: "floor" };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDiff(v) { return v == null ? "-" : (v > 0 ? "+" : "") + v.toLocaleString("ja-JP"); }
function fmtNum(v) { return v == null ? "-" : v.toLocaleString("ja-JP"); }

/* '11/28' → Date（年は今日から推定。先の月なら去年） */
function labelToDate(lbl) {
  const m = /^(\d+)\/(\d+)$/.exec(lbl || "");
  if (!m) return null;
  const now = new Date();
  let y = now.getFullYear();
  if (+m[1] > now.getMonth() + 1 + 2) y -= 1;
  return new Date(y, +m[1] - 1, +m[2]);
}

/* ---------- お知らせ ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

/* ---------- ダイアログ（入力欄つき） ---------- */
function dialog({ title, body = "", fields = [], ok = "OK", cancel = "キャンセル", danger = false }) {
  return new Promise(resolve => {
    const modal = $("#modal");
    $("#dlgTitle").textContent = title;
    const b = $("#dlgBody");
    b.innerHTML = body ? `<p style="margin:0">${body}</p>` : "";
    for (const f of fields) {
      const id = "f_" + f.name;
      if (f.type === "radio") {
        b.insertAdjacentHTML("beforeend", `<div class="seg" data-name="${f.name}">${f.options.map(o =>
          `<button type="button" role="radio" data-v="${o[0]}" aria-checked="${o[0] === f.value}">${esc(o[1])}</button>`).join("")}</div>`);
      } else if (f.type === "select") {
        b.insertAdjacentHTML("beforeend", `<label>${esc(f.label)}<select id="${id}">${f.options.map(o =>
          `<option value="${esc(o[0])}" ${o[0] === f.value ? "selected" : ""}>${esc(o[1])}</option>`).join("")}</select></label>`);
      } else if (f.type === "checkbox") {
        b.insertAdjacentHTML("beforeend", `<label class="check"><input type="checkbox" id="${id}" ${f.value ? "checked" : ""}> ${esc(f.label)}</label>`);
      } else {
        b.insertAdjacentHTML("beforeend", `<label>${esc(f.label)}<input id="${id}" type="${f.type || "text"}" value="${esc(f.value ?? "")}" ${f.min != null ? `min="${f.min}"` : ""}></label>`);
      }
    }
    $$(".seg[data-name] button", b).forEach(btn => btn.onclick = () => {
      $$("button", btn.parentElement).forEach(x => x.setAttribute("aria-checked", x === btn));
    });
    $("#dlgOk").textContent = ok;
    $("#dlgOk").classList.toggle("danger", danger);
    $("#dlgCancel").textContent = cancel;
    $("#dlgCancel").hidden = cancel === null;
    modal.hidden = false;
    const first = b.querySelector("input");
    setTimeout(() => (first || $("#dlgOk")).focus(), 30);
    const done = val => { modal.hidden = true; $("#dialog").onsubmit = null; $("#dlgCancel").onclick = null; resolve(val); };
    $("#dialog").onsubmit = e => {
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
    modal.onkeydown = e => { if (e.key === "Escape") done(null); };
  });
}
const confirmBox = (title, body, ok = "OK", danger = false) => dialog({ title, body, ok, danger }).then(v => v !== null);

/* ---------- 画面の切り替え ---------- */
function showView(name) {
  App.view = name;
  for (const v of $$(".view")) v.hidden = v.id !== "view-" + name;
  const navName = name === "import" ? "floor" : name;
  for (const n of $$(".nav")) n.toggleAttribute("aria-current", n.dataset.view === navName);
  $$(".nav").forEach(n => n.dataset.view === navName ? n.setAttribute("aria-current", "page") : n.removeAttribute("aria-current"));
  if (name === "floor" && window.Floor) Floor.onShow();
  if (name === "analysis" && window.Analysis) Analysis.onShow();
}

/* ---------- データ取得 ---------- */
const Fetch = {
  urls: [],
  init(data) {
    this.urls = data.urls || [];
    $("#dStart").value = data.yesterday;
    $("#dEnd").value = data.yesterday;
    this.renderMylist();
    const box = $("#modelChips");
    box.innerHTML = Object.entries(data.groups).map(([g, ms]) =>
      `<div class="chipgroup"><span>${esc(g)}</span><div class="chips">${ms.map(m =>
        `<button class="chip" aria-pressed="true" data-model="${esc(m)}">${esc(m)}</button>`).join("")}</div></div>`).join("");
    $$(".chip", box).forEach(c => c.onclick = () => c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true"));
    $("#mylist").onchange = () => {
      const u = this.urls[+$("#mylist").value];
      if (u) { $("#urlInput").value = u.url; $("#mlName").value = u.name; this.loadExtra(); }
    };
    $("#extraOn").onchange = () => { $("#extraBox").hidden = !$("#extraOn").checked; this.saveExtra(); };
    $("#extraAll").onclick = () => { $$("#extraChips .chip").forEach(c => c.setAttribute("aria-pressed", "true")); this.saveExtra(); };
    $("#extraNone").onclick = () => { $$("#extraChips .chip").forEach(c => c.setAttribute("aria-pressed", "false")); this.saveExtra(); };
    $("#mlAdd").onclick = () => this.addMylist();
    $("#mlDelete").onclick = () => this.removeMylist();
    $$(".quick button").forEach(b => b.onclick = () => {
      const d = +b.dataset.days, end = new Date(); end.setDate(end.getDate() - 1);
      const st = new Date(end); st.setDate(end.getDate() - (d - 1));
      const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
      $("#dStart").value = iso(st); $("#dEnd").value = iso(end);
    });
    $("#startFetch").onclick = () => this.start();
  },
  storeName() { return $("#mlName").value.trim(); },
  async loadExtra() {
    const store = this.storeName();
    const r = await api().store_models(store);
    const hj = new Set(Object.values(App.init.groups).flat());
    const models = r.models.filter(([m]) => !hj.has(m));
    const chosen = new Set(r.chosen || []);
    $("#extraOn").checked = chosen.size > 0;
    $("#extraBox").hidden = !$("#extraOn").checked;
    $("#extraChips").innerHTML = models.length
      ? models.map(([m, n]) => `<button class="chip" aria-pressed="${chosen.has(m)}" data-model="${esc(m)}">${esc(m)} <span class="muted">${n}</span></button>`).join("")
      : `<span class="muted">この店の全台データがまだありません。一度「全台の差枚も取得する」で取得すると、機種を選べるようになります。</span>`;
    $$("#extraChips .chip").forEach(c => c.onclick = () => { c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true"); this.saveExtra(); });
    this.updateExtraInfo();
  },
  chosenExtra() { return $("#extraOn").checked ? $$("#extraChips .chip[aria-pressed='true']").map(c => c.dataset.model) : []; },
  updateExtraInfo() {
    const n = this.chosenExtra().length;
    $("#extraInfo").textContent = n ? `${n}機種を選択中（1日あたり約${Math.ceil(n * 3 / 60)}分よけいにかかります）` : "";
  },
  async saveExtra() {
    this.updateExtraInfo();
    const store = this.storeName();
    if (store) await api().save_extra(store, this.chosenExtra());
  },
  renderMylist() {
    const sel = $("#mylist");
    sel.innerHTML = this.urls.length
      ? this.urls.map((u, i) => `<option value="${i}">${esc(u.name)}</option>`).join("")
      : `<option value="">マイリストは空です</option>`;
    if (this.urls[0]) { $("#urlInput").value = this.urls[0].url; $("#mlName").value = this.urls[0].name; }
    this.loadExtra();
  },
  async addMylist() {
    const url = $("#urlInput").value.trim(), name = $("#mlName").value.trim();
    if (!url || !name) return toast("店舗名とURLを入れてください");
    const i = this.urls.findIndex(u => u.url === url);
    if (i >= 0) this.urls[i].name = name; else this.urls.unshift({ name, url });
    await api().save_urls(this.urls);
    this.renderMylist();
    $("#mylist").value = String(this.urls.findIndex(u => u.url === url));
    toast(`「${name}」をマイリストに保存しました`);
  },
  async removeMylist() {
    const i = +$("#mylist").value;
    const u = this.urls[i];
    if (!u || !(await confirmBox("マイリストから外す", `「${esc(u.name)}」をマイリストから外しますか？`, "外す", true))) return;
    this.urls.splice(i, 1);
    await api().save_urls(this.urls);
    this.renderMylist();
  },
  async start() {
    const models = $$(".chip[aria-pressed='true']").map(c => c.dataset.model);
    const res = await api().start_fetch($("#urlInput").value.trim(), $("#dStart").value, $("#dEnd").value,
      models, $("#fetchAll").checked, this.chosenExtra());
    if (!res.ok) return toast(res.error);
    $("#logBox").hidden = false;
    $("#logList").innerHTML = "";
    $("#doneBox").hidden = true;
    $("#startFetch").disabled = true;
    $("#startFetch").textContent = "取得しています…";
    $("#busyDot").hidden = false;
  },
  log(msg, err = false) {
    const t = new Date();
    const ts = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}:${String(t.getSeconds()).padStart(2, "0")}`;
    $("#logList").insertAdjacentHTML("beforeend", `<li class="${err ? "err" : ""}"><time>${ts}</time><span>${esc(msg)}</span></li>`);
    $("#logList").lastElementChild.scrollIntoView({ block: "nearest" });
  },
};

window.onPush = (ev, payload) => {
  if (ev === "fetchLog") Fetch.log(payload);
  else if (ev === "fetchDone") {
    const d = $("#doneBox");
    d.hidden = false; d.className = "done";
    d.innerHTML = `<span><strong>取得が終わりました。</strong> エクセル: ${esc(payload.excel)}</span>
      <button class="btn primary" id="goFloor">フロアマップで見る</button>`;
    $("#goFloor").onclick = () => { Floor.reloadStores(payload.store); showView("floor"); };
    Analysis.clear(); Floor.pred = {};
    toast("データ取得が終わりました");
  } else if (ev === "fetchError") {
    Fetch.log("エラー: " + payload, true);
    const d = $("#doneBox");
    d.hidden = false; d.className = "done err";
    d.textContent = "取得できませんでした: " + payload;
  } else if (ev === "fetchFinished") {
    $("#startFetch").disabled = false;
    $("#startFetch").textContent = "データ取得を始める";
    $("#busyDot").hidden = true;
  }
};

/* ---------- 機種名の設定 ---------- */
const Settings = {
  init(data) {
    const rows = [];
    for (const [g, ms] of Object.entries(data.groups)) {
      rows.push(`<tr class="grp"><td colspan="2">${esc(g)}</td></tr>`);
      for (const m of ms) {
        rows.push(`<tr><td>${esc(m)}</td><td><input type="text" data-model="${esc(m)}" value="${esc((data.aliases[m] || []).join(", "))}" placeholder="例: ${esc(m)}"></td></tr>`);
      }
    }
    $("#aliasRows").innerHTML = rows.join("");
    $("#saveAliases").onclick = async () => {
      const out = {};
      $$("#aliasRows input").forEach(i => {
        out[i.dataset.model] = i.value.replace(/[，、]/g, ",").split(",").map(s => s.trim()).filter(Boolean);
      });
      await api().save_aliases(out);
      toast("機種名の設定を保存しました");
    };
  },
};

/* ---------- 起動 ---------- */
window.addEventListener("pywebviewready", async () => {
  const data = await api().init();
  App.init = data;
  Fetch.init(data);
  Settings.init(data);
  Analysis.init();
  $$(".nav").forEach(n => n.onclick = () => showView(n.dataset.view));
  $("#openFolder").onclick = () => api().open_folder();
  await Floor.init(data);
  showView("floor");
});
