/* マップ画像から配置を作る画面 */
"use strict";

const OTHER = "（その他・小さい枠）";

const Importer = {
  banks: [], sel: null, image: null, tool: "select", k: 1, tx: 20, ty: 20, arcPts: [],
  assign: {}, summary: [], rest: [], models: [], drag: null, space: false, _t: null,

  async open() {
    if (!Floor.date) return toast("先にデータ取得で全台の差枚を取ってください（台番号と機種名を使います）");
    showView("import");
    this.image = Floor.layout.background && Floor.image ? Floor.image : null;
    this.banks = JSON.parse(JSON.stringify(Floor.layout.banks || []));
    const opt = Floor.layout.bank_options || {};
    $("#optBottomUp").checked = opt.bottom_up ?? true;
    $("#optRightFirst").checked = opt.right_first ?? true;
    this.sel = null;
    this.models = await api().imp_models(Floor.store, Floor.date);
    $("#impDate").textContent = `${Floor.doc.floors.length > 1 ? Floor.layout.name + "・" : ""}${Floor.date}の${this.models.reduce((a, m) => a + m[1], 0)}台で割り当て`;
    this.svg = $("#impSvg");
    this.world = $("#impWorld");
    if (!this.bound) { this.bind(); this.bound = true; }
    this.fit();
    this.status(this.image ? "「自動で読み取る」を押すか、ツールで列や円卓を追加してください。" : "まず「マップ画像を選ぶ」で、ホールのフロアマップ画像を選んでください。");
    this.refresh();
  },

  status(t) { $("#impStatus").textContent = t; },

  fit() {
    if (!this.image) { this.render(); return; }
    const r = this.svg.getBoundingClientRect();
    this.k = Math.min((r.width - 40) / this.image.w, (r.height - 80) / this.image.h);
    this.tx = (r.width - this.image.w * this.k) / 2;
    this.ty = 60;
    this.render();
  },
  toImg(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.tx) / this.k, y: (e.clientY - r.top - this.ty) / this.k, sx: e.clientX - r.left, sy: e.clientY - r.top };
  },

  refresh() {
    clearTimeout(this._t);
    this._t = setTimeout(async () => {
      const res = await api().imp_assign(Floor.store, Floor.date, this.banks, $("#optBottomUp").checked, $("#optRightFirst").checked);
      this.assign = res.assign; this.summary = res.summary; this.rest = res.rest;
      this.render(); this.renderList(); this.renderSummary(); this.renderEditor();
    }, 120);
  },

  label(b, i) {
    const n = (this.assign[i] || []).length;
    if (!b.model) return "未設定";
    if (b.model === OTHER) return `その他 ${n}`;
    return `${shortName(b.model).slice(0, 7)} ${n}`;
  },

  render() {
    const parts = [];
    if (this.image) parts.push(`<image href="${this.image.url}" x="0" y="0" width="${this.image.w}" height="${this.image.h}"/>`);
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
            arrow = `<path class="arrow" d="M${b.x1 + off} ${a} L${b.x1 + off} ${z} M${b.x1 + off - off} ${z - Math.sign(z - a) * off * 1.5} L${b.x1 + off} ${z} L${b.x1 + 2 * off} ${z - Math.sign(z - a) * off * 1.5}"/>`;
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
    this.world.innerHTML = parts.join("");
    this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    $("#bankCount").textContent = this.banks.length ? `${this.banks.length}個` : "";
  },

  renderList() {
    $("#bankList").innerHTML = this.banks.map((b, i) => {
      const nums = this.assign[i] || [];
      const name = !b.model ? `<span class="unset">未設定</span>` : b.model === OTHER ? "その他" : esc(b.model);
      return `<li data-b="${i}" class="${i === this.sel ? "sel" : ""}"><span class="k">${b.kind === "round" ? "円卓" : "列"}</span>
        <span>${name}</span><span class="r">${nums.length ? `${nums[0]}〜 ${nums.length}台` : "-"}</span></li>`;
    }).join("") || `<li style="cursor:default;color:var(--muted);display:block">まだありません</li>`;
    $$("#bankList li[data-b]").forEach(li => li.onclick = () => this.select(+li.dataset.b, true));
  },

  renderSummary() {
    const placed = new Set(this.summary.map(s => s[0]));
    const items = this.summary.map(([m, n, cap]) =>
      `<li class="${n !== cap ? "bad" : ""}"><span>${esc(m)}</span><span class="n">${n} / ${cap}</span></li>`);
    const missing = this.models.filter(([m]) => !placed.has(m));
    if (missing.length) items.push(`<li style="border:0;padding-top:10px;color:var(--muted)">列が無い機種（その他の枠に入るか未配置）</li>`,
      ...missing.map(([m, n]) => `<li><span>${esc(m)}</span><span class="n">${n}台</span></li>`));
    if (this.rest.length) items.push(`<li class="bad"><span>未配置</span><span class="n">${this.rest.length}台</span></li>`);
    $("#impSummary").innerHTML = items.join("") || `<li style="color:var(--muted)">列や円卓を追加すると、ここに台数が出ます。</li>`;
  },

  renderEditor() {
    const b = this.banks[this.sel];
    $("#bankEdit").hidden = !b;
    if (!b) return;
    let names = this.models.map(m => m[0]);
    if (b.ranked && b.ranked.length) names = [...b.ranked, ...names.filter(n => !b.ranked.includes(n))];
    $("#bankModel").innerHTML = [`<option value="">（未設定）</option>`, `<option value="${OTHER}">（その他・小さい枠の並び）</option>`,
      ...names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`)].join("");
    $("#bankModel").value = b.model || "";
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
      const cx = b.kind === "round" ? b.cx : (b.x0 + b.x1) / 2, cy = b.kind === "round" ? b.cy : (b.y0 + b.y1) / 2;
      this.tx = r.width / 2 - cx * this.k; this.ty = r.height / 2 - cy * this.k;
      this.render();
    }
  },

  addBank(b) {
    this.banks.push(b);
    this.sel = this.banks.length - 1;
    this.refresh();
  },

  async choose() {
    const info = await api().choose_image(Floor.store, Floor.layout.id);
    if (!info) return;
    if (this.banks.length && !(await confirmBox("画像を変える", "今の列・円卓をすべて消して、新しい画像で始めますか？", "始める", true))) return;
    this.banks = []; this.sel = null; this.image = info;
    this.fit(); this.refresh();
    this.status("「自動で読み取る」を押すか、ツールで列や円卓を追加してください。");
  },

  async join(side) {
    if (!this.image) return toast("先に1枚目のマップ画像を選んでください");
    const info = await api().append_image(Floor.store, Floor.layout.id, this.image.path, side);
    if (!info) return;
    const old = this.image.path;
    this.image = info;
    // すでにフロアマップの背景にしている画像なら、そちらもつなげた画像に差し替える（位置はそのまま）
    const bg = Floor.layout.background;
    if (bg && bg.path === old) { bg.path = info.path; Floor.image = info; Floor.images[Floor.floorIdx] = info; Floor.dirty = true; }
    this.fit(); this.refresh();
    this.status(`画像を${side === "right" ? "右" : "下"}につなげました（${info.w}×${info.h}px）。もう1枚あれば続けてつなげられます。`);
  },

  async read() {
    if (!this.image) return toast("先にマップ画像を選んでください");
    if (this.banks.length && !(await confirmBox("自動で読み取る", "今の列・円卓を消して、読み取り結果に置き換えますか？", "置き換える", true))) return;
    this.status("マップを読み取っています…");
    $("#impRead").disabled = true;
    try {
      const r = await api().imp_free_read(Floor.store, Floor.date, this.image.path);
      this.banks = r.banks; this.sel = null;
      this.status(`${r.banks.length}本の帯の機種を読み取りました。足りない帯は「帯をクリックで追加」、円卓は輪の中の帯を選んで「円卓にする」。右の台数が赤い所を確認してください。`);
      this.refresh();
    } catch (err) {
      this.status("読み取れませんでした: " + err + "　ツールで1本ずつ追加できます。");
    } finally { $("#impRead").disabled = false; }
  },

  async build() {
    if (!this.banks.length) return toast("列や円卓がまだありません");
    const unset = this.banks.filter(b => !b.model).length;
    if (unset && !(await confirmBox("機種が未設定の枠があります", `${unset}個の枠は機種が未設定のため使われません。このまま作りますか？`, "作る"))) return;
    const res = await api().imp_build(Floor.store, Floor.date, this.banks, this.image ? this.image.path : null,
      $("#optBottomUp").checked, $("#optRightFirst").checked);
    Floor.applyLayout(res.layout, res.image);
    showView("floor");
    toast(`${res.layout.cells.length}台を配置しました${res.rest.length ? `（未配置 ${res.rest.length}台）` : ""}。確認して保存してください`);
  },

  bind() {
    const svg = this.svg;
    $("#impBack").onclick = () => showView("floor");
    $("#impChoose").onclick = () => this.choose();
    $("#impAddRight").onclick = () => this.join("right");
    $("#impAddBelow").onclick = () => this.join("below");
    $("#impRead").onclick = () => this.read();
    $("#impBuild").onclick = () => this.build();
    $("#optBottomUp").onchange = $("#optRightFirst").onchange = () => this.refresh();
    // 右側の幅をドラッグで変える
    const wrap = $(".impwrap");
    try { const w = localStorage.getItem("fm.impside"); if (w) wrap.style.setProperty("--impside", w + "px"); } catch (e) { /* なくても動く */ }
    const sp = $("#impSplit");
    sp.addEventListener("pointerdown", e => {
      sp.setPointerCapture(e.pointerId); sp.classList.add("drag");
      const move = ev => {
        const r = wrap.getBoundingClientRect();
        const w = Math.min(Math.max(r.right - ev.clientX, 260), r.width * 0.6);
        wrap.style.setProperty("--impside", w + "px");
        try { localStorage.setItem("fm.impside", Math.round(w)); } catch (e2) { /* なくても動く */ }
      };
      const up = () => { sp.classList.remove("drag"); sp.removeEventListener("pointermove", move); sp.removeEventListener("pointerup", up); };
      sp.addEventListener("pointermove", move);
      sp.addEventListener("pointerup", up);
    });
    $$("#impTools button").forEach(b => b.onclick = () => {
      this.arcPts = [];
      $$("#impTools button").forEach(x => x.setAttribute("aria-checked", x === b));
      this.tool = b.dataset.tool;
      svg.classList.toggle("drawing", this.tool !== "select");
      this.status({
        select: "列や円卓をクリックで選び、ドラッグで動かせます。何もない所をドラッグすると画面が動きます。",
        click: "機種名が書かれた帯をクリックすると、帯の大きさを自動で見つけて追加します。",
        row: "帯の左上から右下までドラッグして、列を描きます。",
        round: "円卓の中心からドラッグして、円を描きます。円卓の一部（弧）だけのときは、右の「台を並べる範囲」で上・下・左・右などを選びます。",
        arc4: "弧の形の帯の4つの角（内側の2つと外側の2つ）を順にクリックすると、その弧に沿って台を並べます。",
        erase: "消したい所をドラッグで囲むと、中にある列・円卓をまとめて削除します（別レートのコーナーなどに）。",
      }[this.tool]);
    });
    $("#bankModel").onchange = () => { const b = this.banks[this.sel]; if (b) { b.model = $("#bankModel").value; this.refresh(); } };
    $("#bankCount2").onchange = () => { const b = this.banks[this.sel]; if (b) { b.count = +$("#bankCount2").value || null; this.refresh(); } };
    $("#bankRev").onchange = () => { const b = this.banks[this.sel]; if (b) { b.reverse = $("#bankRev").checked; this.refresh(); } };
    $("#bankDel").onclick = () => this.del();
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
    $("#bankRound").onclick = async () => {
      if (this.sel == null) return;
      const r = await api().imp_round(this.banks, this.sel);
      this.banks = r.banks; this.sel = r.sel;
      this.refresh();
      this.status("円卓にしました。大きさがずれていたら削除して「円卓を描く」で描き直せます。");
    };

    svg.addEventListener("wheel", e => {
      e.preventDefault();
      const p = this.toImg(e);
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nk = Math.min(Math.max(this.k * f, 0.2), 12);
      this.tx = p.sx - (p.sx - this.tx) * (nk / this.k);
      this.ty = p.sy - (p.sy - this.ty) * (nk / this.k);
      this.k = nk;
      this.render();
    }, { passive: false });

    svg.addEventListener("pointerdown", async e => {
      if (!this.image) return;
      svg.setPointerCapture(e.pointerId);
      const p = this.toImg(e);
      const g = e.target.closest(".bank");
      if (this.space || e.button === 1) { this.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, tx: this.tx, ty: this.ty }; return; }
      if (this.tool === "select") {
        if (g) {
          const i = +g.dataset.b;
          this.select(i);
          this.drag = { mode: "move", i, p, orig: { ...this.banks[i] } };
        } else {
          this.drag = { mode: "pan", sx: e.clientX, sy: e.clientY, tx: this.tx, ty: this.ty, click: true };
        }
      } else if (this.tool === "arc4") {
        this.arcPts.push({ x: p.x, y: p.y });
        if (this.arcPts.length < 4) {
          this.render();
          return this.status(`弧の角を${this.arcPts.length}つ置きました。残り${4 - this.arcPts.length}つ（帯の内側の2つの角と外側の2つの角。順番は自由）。Escでやり直し。`);
        }
        const arc = this.arcFromCorners(this.arcPts);
        this.arcPts = [];
        if (!arc) { this.render(); return this.status("弧として計算できませんでした。帯の4つの角をもう一度クリックしてください。"); }
        const prevModel = this.sel != null && this.banks[this.sel] ? this.banks[this.sel].model || "" : "";
        this.addBank({ kind: "round", ...arc, model: prevModel, count: null, reverse: false });
        this.status(`弧を追加しました（${arc.a0}°〜${arc.a1}°）。右で機種を選んでください。続けて次の弧の角をクリックできます。`);
      } else if (this.tool === "click") {
        if (g) { this.select(+g.dataset.b); return; }
        this.status("帯を探しています…");
        const b = await api().imp_click(Floor.store, Floor.date, this.image.path, p.x, p.y);
        if (!b) return this.status("帯が見つかりませんでした。「列を描く」でドラッグしてください。");
        this.addBank(b);
        this.status(b.model ? `「${b.model}」として追加しました。違っていたら右の「機種」で直してください。`
          : "追加しました。右の「機種」で機種を選んでください（読み取った文字に近い順です）。");
      } else {
        const el = document.createElementNS(SVGNS, this.tool === "round" ? "circle" : "rect");
        el.setAttribute("class", this.tool === "erase" ? "band erase" : "band");
        el.setAttribute("vector-effect", "non-scaling-stroke");
        this.world.appendChild(el);
        this.drag = { mode: this.tool, p, el };
      }
    });
    svg.addEventListener("pointermove", e => {
      const d = this.drag;
      if (!d) return;
      const p = this.toImg(e);
      if (d.mode === "pan") {
        this.tx = d.tx + (e.clientX - d.sx); this.ty = d.ty + (e.clientY - d.sy);
        if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 4) d.click = false;
        this.world.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
      } else if (d.mode === "move") {
        const b = this.banks[d.i], o = d.orig, dx = p.x - d.p.x, dy = p.y - d.p.y;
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
    svg.addEventListener("pointerup", e => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      const p = this.toImg(e);
      const prevModel = this.sel != null && this.banks[this.sel] ? this.banks[this.sel].model || "" : "";
      if (d.mode === "pan" && d.click) this.select(null);
      else if (d.mode === "move") this.refresh();
      else if (d.mode === "erase") {
        d.el.remove();
        const x0 = Math.min(p.x, d.p.x), x1 = Math.max(p.x, d.p.x), y0 = Math.min(p.y, d.p.y), y1 = Math.max(p.y, d.p.y);
        const inside = b => {
          const cx = b.kind === "round" ? b.cx : (b.x0 + b.x1) / 2, cy = b.kind === "round" ? b.cy : (b.y0 + b.y1) / 2;
          return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
        };
        const n = this.banks.filter(inside).length;
        if (!n) return this.status("囲んだ中に列・円卓はありませんでした。");
        this.eraseUndo = JSON.parse(JSON.stringify(this.banks));
        this.banks = this.banks.filter(b => !inside(b));
        this.sel = null;
        this.refresh();
        this.status(`${n}個の列・円卓を削除しました。間違えたときは Ctrl+Z で戻せます。`);
      }
      else if (d.mode === "row") {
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
    });
    document.addEventListener("keydown", e => {
      if (App.view !== "import" || !$("#modal").hidden || e.target.matches("input, select")) return;
      if (e.key === " ") { this.space = true; e.preventDefault(); }
      if (e.ctrlKey && e.key.toLowerCase() === "z" && this.eraseUndo) {
        e.preventDefault(); this.banks = this.eraseUndo; this.eraseUndo = null; this.sel = null; this.refresh();
        this.status("削除を元に戻しました。");
      }
      if ((e.key === "Delete" || e.key === "Backspace") && this.sel != null) this.del();
      if (e.key === "Escape" && this.arcPts.length) { this.arcPts = []; this.render(); this.status("角の指定をやり直します。"); }
    });
    document.addEventListener("keyup", e => { if (e.key === " ") this.space = false; });
  },

  /* 弧の形の帯の4つの角（内側2つ・外側2つ）から、中心・半径・角度の範囲を出す */
  arcFromCorners(P) {
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const pairs = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    let best = null;
    for (const [s1, s2] of pairs) {
      const cost = d(P[s1[0]], P[s1[1]]) + d(P[s2[0]], P[s2[1]]);   // 同じ端の内側と外側は近い
      if (!best || cost < best.cost) best = { cost, s1, s2 };
    }
    const [a, b] = best.s1.map(i => P[i]), [c, e] = best.s2.map(i => P[i]);
    // 2本の「端の辺」を延ばした交点が円の中心
    const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: e.x - c.x, y: e.y - c.y };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-6) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    const O = { x: a.x + t * r.x, y: a.y + t * r.y };
    const rad = P.reduce((sum, p) => sum + d(p, O), 0) / 4;
    const ang = p => (Math.atan2(p.y - O.y, p.x - O.x) * 180 / Math.PI + 360) % 360;
    const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, m2 = { x: (c.x + e.x) / 2, y: (c.y + e.y) / 2 };
    let a0 = ang(m1), a1 = ang(m2);
    let span = (a1 - a0 + 360) % 360;
    if (span > 180) { [a0, a1] = [a1, a0]; span = 360 - span; }   // 短い方の弧にする
    if (rad > 20000 || span < 3) return null;
    return { cx: O.x, cy: O.y, r: rad, a0: Math.round(a0), a1: Math.round(a0 + span) };
  },

  del() {
    if (this.sel == null) return;
    this.banks.splice(this.sel, 1);
    this.sel = null;
    this.refresh();
  },
};
window.Importer = Importer;
