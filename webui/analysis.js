/* 分析・予測：明日の狙い目／お店の傾向／ハナハナ・ジャグラーの設定推測 */
"use strict";

const Analysis = {
  store: null, data: null, tab: "pred", modelFilter: "", hjModel: "", hjSort: ["exp", -1], cache: {},

  init() {
    $("#anaStore").onchange = e => this.load(e.target.value);
    $$("#anaTabs button").forEach(b => b.onclick = () => {
      $$("#anaTabs button").forEach(x => x.setAttribute("aria-checked", x === b));
      this.tab = b.dataset.tab; this.render();
    });
  },

  async onShow() {
    const names = [...$("#storeSel").options].map(o => o.value).filter(Boolean);
    const sel = $("#anaStore");
    sel.innerHTML = names.map(n => `<option>${esc(n)}</option>`).join("");
    const target = this.store && names.includes(this.store) ? this.store : (Floor.store || names[0]);
    if (target) { sel.value = target; await this.load(target); }
    else $("#anaBody").innerHTML = `<div class="ana-empty"><strong>まだ店舗がありません</strong><span>「データ取得」でデータを取ってください。</span></div>`;
  },

  async get(store, fresh = false) {
    if (fresh || !this.cache[store]) this.cache[store] = await api().analyze(store);
    return this.cache[store];
  },
  clear() { this.cache = {}; },

  async load(store) {
    this.store = store;
    $("#anaBody").innerHTML = `<div class="ana-empty"><span>分析しています…</span></div>`;
    this.data = await this.get(store);
    const d = this.data;
    if (!d.ok) {
      $("#anaTarget").textContent = "--/--"; $("#anaTargetWd").textContent = ""; $("#anaBasis").textContent = "";
      $("#anaBody").innerHTML = `<div class="ana-empty"><strong>分析できるデータがありません</strong>
        <span>${d.reason === "error" ? "分析中にエラーが起きました: " + esc(d.error) : "「データ取得」で全台の差枚を取ってください。日数が多いほど傾向がはっきりします（30日以上がおすすめ）。"}</span>
        <div><button class="btn primary" onclick="showView('fetch')">データ取得へ</button></div></div>`;
      return;
    }
    $("#anaTarget").textContent = d.target;
    const wd = $("#anaTargetWd");
    wd.textContent = `（${d.target_wd}）`;
    wd.className = "date-wd" + (d.target_wd === "土" ? " sat" : d.target_wd === "日" ? " sun" : "");
    $("#anaBasis").innerHTML = `${esc(d.dates[0])}〜<b>${esc(d.dates[1])}</b> の${d.days}日分（${d.machines}台）から予測。前日のデータは当日の早朝に出るので、${esc(d.dates[1])}が最新なら ${esc(d.target)} の予測です。`;
    this.render();
  },

  render() {
    if (!this.data || !this.data.ok) return;
    const body = $("#anaBody");
    body.innerHTML = this.tab === "pred" ? this.htmlPred() : this.tab === "trend" ? this.htmlTrend() : this.htmlHJ();
    this.bindTab();
  },

  liftText(l) { return (l >= 1 ? "×" : "×") + l.toFixed(2); },
  liftCls(l) { return l >= 1.2 ? "up" : l <= 0.83 ? "down" : ""; },

  /* ---------- 明日の狙い目 ---------- */
  htmlPred() {
    const d = this.data;
    const day = d.outlook.reduce((a, o) => a * o.lift, 1);
    const dayRate = Math.min(99, d.base * day);
    const models = [...new Set(d.preds.map(p => p.model))];
    const rows = d.preds.filter(p => !this.modelFilter || p.model === this.modelFilter);
    const warn = d.days < 14 ? `<p class="warn">データが${d.days}日分しかないため、予測はまだ大まかです。30日以上取ると傾向がはっきりします。</p>` : "";
    const bt = d.backtest
      ? `<div class="kpi"><dt>この予測を過去${d.backtest.days}日で試すと</dt><dd>上位${d.backtest.k}台の好調率 <b>${d.backtest.top}%</b><span>全台平均 ${d.backtest.base}%</span></dd></div>`
      : `<div class="kpi"><dt>過去での当たり具合</dt><dd><span>データが${MIN_TRAIN_DAYS_JS + 1}日分以上たまると表示します</span></dd></div>`;
    const maxP = Math.max(1, ...rows.map(p => p.p));
    return `${warn}
      <section class="ana-cards">
        <div class="kpi big"><dt>${esc(d.target)}（${esc(d.target_wd)}）の見通し</dt>
          <dd>好調台の割合 <b>${dayRate.toFixed(1)}%</b><span>ふだんは ${d.base}%</span></dd>
          <div class="chips">${d.outlook.map(o => `<span class="rchip ${this.liftCls(o.lift)}" title="${o.n}件のデータ">${esc(o.text)} ${this.liftText(o.lift)}</span>`).join("")}</div>
        </div>
        ${bt}
        <div class="kpi"><dt>好調台の決め方</dt><dd class="small">ハナハナ・ジャグラーは設定推測で設定4以上の可能性70%以上、その他の機種は3000G以上回って出率105%以上の台です。</dd></div>
      </section>
      <section class="ana-sec">
        <div class="sec-head">
          <h2>明日の狙い目 <span class="muted">好調になりやすい順（このお店の過去の傾向から計算）</span></h2>
          <div class="grow"></div>
          <select id="predModel"><option value="">すべての機種</option>${models.map(m => `<option ${m === this.modelFilter ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
          <button class="btn" id="predOnMap">フロアマップで見る</button>
        </div>
        <table class="grid">
          <thead><tr><th>順位</th><th>台番</th><th>機種</th><th class="w">好調になる見込み</th><th>主な理由</th><th class="r">前日の差枚</th><th class="r">連続マイナス</th><th class="r">好調なし</th></tr></thead>
          <tbody>${rows.map((p, i) => `<tr>
            <td class="rank">${i + 1}</td><td class="numc">${p.num}</td><td>${esc(p.model)}</td>
            <td><span class="pbar"><i style="width:${p.p / maxP * 100}%"></i></span><b class="pv">${p.p}%</b></td>
            <td>${p.reasons.map(r => `<span class="rchip ${this.liftCls(r.lift)}" title="${r.n}件のデータ">${esc(r.text)} ${this.liftText(r.lift)}</span>`).join("") || `<span class="muted">特になし</span>`}</td>
            <td class="r ${p.last_diff > 0 ? "plus" : p.last_diff < 0 ? "minus" : ""}">${fmtDiff(p.last_diff)}</td>
            <td class="r">${p.lose ? p.lose + "日" : "-"}</td>
            <td class="r ${p.nohot >= 2 ? "flag" : ""}">${p.nohot ? p.nohot + "日" : "-"}</td>
          </tr>`).join("")}</tbody>
        </table>
        <p class="note">「×1.36」は、その条件の台がふだんより何倍好調になりやすいかです。データが少ない条件は控えめに計算しています。予測は傾向をもとにした目安で、当たりを保証するものではありません。</p>
      </section>`;
  },

  /* ---------- お店の傾向 ---------- */
  htmlTrend() {
    const d = this.data, t = d.trends;
    const card = (title, key, note = "", filter = null, limit = 0) => {
      let items = t[key] || [];
      if (filter) items = items.filter(filter);
      if (limit) items = items.slice(0, limit);
      if (!items.length) return "";
      const max = Math.max(...items.map(i => i.rate), d.base, 1);
      return `<div class="tcard"><h3>${title}</h3>${note ? `<p class="muted small">${note}</p>` : ""}
        <table class="trend"><tbody>${items.map(i => `<tr class="${i.n >= 30 ? this.liftCls(i.lift) : "few"}">
          <th>${esc(i.label)}</th>
          <td class="bar"><span><i style="width:${i.rate / max * 100}%"></i><b style="left:${d.base / max * 100}%"></b></span></td>
          <td class="r">${i.rate}%</td><td class="r lift">${this.liftText(i.lift)}</td>
          <td class="r avg ${i.avg > 0 ? "plus" : i.avg < 0 ? "minus" : ""}">${fmtDiff(i.avg)}</td>
          <td class="r n">${i.n.toLocaleString()}件</td></tr>`).join("")}</tbody></table></div>`;
    };
    return `<p class="lead">それぞれの条件で「好調台」がどのくらいの割合で出ているかです。縦の線がお店全体の平均（${d.base}%）。件数が少ない行は薄く表示しています。右の数字は平均差枚です。</p>
      <div class="tgrid">
        ${card("曜日", "曜日")}
        ${card("日付の末尾（特定日）", "日付の末尾", "1日・11日・21日・31日は「1のつく日」")}
        ${card("台番号の末尾", "台番の末尾")}
        ${card("台番号と日付の末尾が同じ", "末尾一致", "例: 7のつく日に台番末尾7")}
        ${card("台の位置", "位置", d.has_layout ? "フロアマップの配置から判定" : "フロアマップの配置を作ると判定できます")}
        ${card("前日までの好調", "好調なし", "前の日まで何日続けて好調台でなかったか")}
        ${card("前日までの差枚", "連続凹み", "前の日まで何日続けてマイナスだったか")}
        ${card("機種の入替", "入替")}
        ${card("機種別（多い順に上位）", "機種", "10件以上ある機種", i => i.n >= 10, 20)}
      </div>`;
  },

  /* ---------- ハナハナ・ジャグラー ---------- */
  htmlHJ() {
    const s = this.data.settings;
    if (!s.rows.length) return `<div class="ana-empty"><strong>ハナハナ・ジャグラーのデータがありません</strong><span>データ取得で対象機種を選んで取得してください。</span></div>`;
    const models = [...new Set(s.rows.map(r => r.model))];
    let rows = s.rows.filter(r => !this.hjModel || r.model === this.hjModel);
    const [key, dir] = this.hjSort;
    rows = [...rows].sort((a, b) => ((a[key] ?? -1e9) - (b[key] ?? -1e9)) * dir);
    const th = (k, label, cls = "") => `<th class="${cls} sort ${key === k ? (dir > 0 ? "asc" : "desc") : ""}" data-k="${k}">${label}</th>`;
    const spark = hist => {
      const max = Math.max(500, ...hist.map(h => Math.abs(h.diff || 0)));
      return `<svg class="spark" viewBox="0 0 ${hist.length * 9} 28">${hist.map((h, i) => {
        const v = h.diff || 0, hgt = Math.abs(v) / max * 13;
        return `<rect x="${i * 9 + 1}" y="${v >= 0 ? 14 - hgt : 14}" width="7" height="${Math.max(hgt, 0.8)}" fill="${v >= 0 ? "#e5383b" : "#6b9bd1"}"><title>${esc(h.date)} ${fmtDiff(h.diff)}</title></rect>`;
      }).join("")}<line x1="0" x2="${hist.length * 9}" y1="14" y2="14" stroke="#b8c3d3" stroke-width=".6"/></svg>`;
    };
    const setBar = v => v == null ? "-" : `<span class="setbar"><i style="width:${(v - 1) / 5 * 100}%"></i></span><b>${v.toFixed(1)}</b>`;
    return `<div class="sec-head">
        <h2>${esc(s.date)} の設定推測 <span class="muted">BB・RBの確率（ジャグラーはぶどうも）から推測</span></h2>
        <div class="grow"></div>
        <div class="seg" id="hjModels"><button data-m="" aria-checked="${!this.hjModel}">すべて</button>${models.map(m => `<button data-m="${esc(m)}" aria-checked="${m === this.hjModel}">${esc(shortName(m))}</button>`).join("")}</div>
      </div>
      <table class="grid hj">
        <thead><tr>${th("num", "台番")}<th>機種</th>${th("g", "回転数", "r")}${th("diff", "差枚", "r")}<th class="r">合算</th><th class="r">BB</th><th class="r">RB</th><th class="r">ぶどう</th>
          ${th("exp", "推定設定", "w")}${th("hp", "設定4以上", "r")}${th("exp3", "3日合算の推定", "w")}${th("lose", "連続マイナス", "r")}${th("nohigh", "高設定なし", "r")}<th>直近7日</th></tr></thead>
        <tbody>${rows.map(r => `<tr>
          <td class="numc">${r.num}</td><td>${esc(r.model)}</td><td class="r">${fmtNum(r.g)}</td>
          <td class="r ${r.diff > 0 ? "plus" : r.diff < 0 ? "minus" : ""}">${fmtDiff(r.diff)}</td>
          <td class="r">${esc(r.gassan || "-")}</td><td class="r">${esc(r.bbp || "-")}</td><td class="r">${esc(r.rbp || "-")}</td><td class="r">${esc(r.grape || "-")}</td>
          <td>${setBar(r.exp)}</td><td class="r ${r.hp >= 70 ? "hot" : ""}">${r.hp == null ? "-" : r.hp + "%"}</td>
          <td>${setBar(r.exp3)} <span class="muted small">${esc(r.gassan3 || "")}</span></td>
          <td class="r">${r.lose ? r.lose + "日" : "-"}</td>
          <td class="r ${r.nohigh >= 2 ? "flag" : ""}">${r.nohigh ? r.nohigh + "日" : "-"}</td>
          <td>${spark(r.hist)}</td></tr>`).join("")}</tbody>
      </table>
      <p class="note">「高設定なし」は、何日続けて高設定っぽくなかったか（2日以上は色付き）。「3日合算」は直近3日分の回転数とボーナス回数を合わせて推測したものです。</p>`;
  },

  bindTab() {
    const pm = $("#predModel");
    if (pm) pm.onchange = () => { this.modelFilter = pm.value; this.render(); };
    const om = $("#predOnMap");
    if (om) om.onclick = () => { showView("floor"); Floor.setMode("pred"); };
    $$("#hjModels button").forEach(b => b.onclick = () => { this.hjModel = b.dataset.m; this.render(); });
    $$("table.hj th.sort").forEach(h => h.onclick = () => {
      const k = h.dataset.k;
      this.hjSort = this.hjSort[0] === k ? [k, -this.hjSort[1]] : [k, -1];
      this.render();
    });
  },
};
const MIN_TRAIN_DAYS_JS = 5;
window.Analysis = Analysis;
