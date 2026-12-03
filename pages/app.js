// フロントエンド状態管理
const state = {
  user: null,
  halls: [],
  activeHall: null,
  machines: { juggler: [], hanahana: [] },
  floorMap: {
    image_data: null,
    image_width: 900,
    image_height: 600,
    slots: [] // [{ unitNumber, x, y, w, h, islandId? }]
  },
  floorImageObj: null,
  floorDailyUnits: new Map(), // unitNumber -> analyzedUnit
  floorDate: '',
  isEditMode: false,
  editTool: 'add', // 'add' | 'move' | 'swap' | 'delete'
  selectedSlotIdx: -1,
  swapSourceIdx: -1,
  undoStack: [],
  dragStart: null,
  dragRect: null,
  dragAction: null, // { type: 'move' | 'resize', idx, startX, startY, origSlots }
  pendingIslandRect: null
};

// DOM参照
const $ = (id) => document.getElementById(id);

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------------- 初期化・認証 ----------------

async function init() {
  bindEvents();
  await loadMachines();

  const me = await api('/api/me');
  if (!me.oauthConfigured) {
    $('devLoginBtn').classList.remove('hidden');
  }

  if (me.user) {
    state.user = me.user;
    renderAuthHeader();
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    await loadHalls();
  } else {
    $('authArea').innerHTML = `<a href="/auth/discord" class="btn btn-sm btn-discord">ログイン</a>`;
    $('loginView').classList.remove('hidden');
    $('appView').classList.add('hidden');
  }
}

function renderAuthHeader() {
  const u = state.user;
  const avatarUrl = u.avatar
    ? `https://cdn.discordapp.com/avatars/${u.discord_id}/${u.avatar}.png`
    : 'https://cdn.discordapp.com/embed/avatars/0.png';

  $('authArea').innerHTML = `
    <div class="user-badge">
      <img src="${avatarUrl}" class="user-avatar" alt="avatar" />
      <span>${escapeHtml(u.username)}</span>
    </div>
    <button id="logoutBtn" class="btn btn-sm btn-secondary">ログアウト</button>
  `;
  $('logoutBtn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    location.reload();
  });
}

async function loadMachines() {
  const data = await api('/api/machines');
  state.machines = data;

  const sel = $('machineSelect');
  sel.innerHTML = `<option value="all">【全機種】すべて</option>`;

  const jugGroup = document.createElement('optgroup');
  jugGroup.label = '🤡 ジャグラーシリーズ（昇順）';
  data.juggler.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    jugGroup.appendChild(opt);
  });
  sel.appendChild(jugGroup);

  const hanaGroup = document.createElement('optgroup');
  hanaGroup.label = '🌺 ハナハナシリーズ（昇順）';
  data.hanahana.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.name}（${m.settingLevels.length}段階）`;
    hanaGroup.appendChild(opt);
  });
  sel.appendChild(hanaGroup);
}

// ---------------- マイホール管理 ----------------

async function loadHalls() {
  const { halls } = await api('/api/halls');
  state.halls = halls;
  renderHallList();

  if (halls.length === 0) {
    state.activeHall = null;
    $('noHallNotice').classList.remove('hidden');
    $('hallWorkspace').classList.add('hidden');
  } else {
    $('noHallNotice').classList.add('hidden');
    $('hallWorkspace').classList.remove('hidden');
    const nextHall = state.activeHall
      ? halls.find(h => h.id === state.activeHall.id) || halls[0]
      : halls[0];
    await selectHall(nextHall);
  }
}

function renderHallList() {
  const container = $('hallList');
  if (state.halls.length === 0) {
    container.innerHTML = '<p class="muted">登録ホールはありません。</p>';
    return;
  }

  container.innerHTML = '';
  state.halls.forEach(hall => {
    const div = document.createElement('div');
    div.className = `hall-item ${state.activeHall?.id === hall.id ? 'active' : ''}`;
    div.innerHTML = `
      <span class="hall-item-name">${escapeHtml(hall.hall_name)}</span>
      <button class="hall-item-del" title="削除">🗑️</button>
    `;
    div.addEventListener('click', (e) => {
      if (e.target.classList.contains('hall-item-del')) return;
      selectHall(hall);
    });
    div.querySelector('.hall-item-del').addEventListener('click', async () => {
      if (!confirm(`「${hall.hall_name}」を削除しますか？`)) return;
      await api(`/api/halls/${hall.id}`, { method: 'DELETE' });
      await loadHalls();
    });
    container.appendChild(div);
  });
}

async function selectHall(hall) {
  state.activeHall = hall;
  renderHallList();
  $('activeHallTitle').textContent = hall.hall_name;
  $('activeHallLink').textContent = hall.minrepo_url;
  $('activeHallLink').href = hall.minrepo_url;

  $('analyzeResults').innerHTML = '';
  $('analyzeSummary').classList.add('hidden');
  $('analyzeStatus').textContent = '';

  // フロアマップと取得可能日付をバックグラウンドで読込
  await loadFloorMapForActiveHall();
  loadAvailableDates();
}

// ---------------- へこみ台解析 ----------------

async function runAnalyze(e) {
  e.preventDefault();
  if (!state.activeHall) return;

  const mode = $('analyzeMode').value;
  const freeInput = $('machineFreeInput').value.trim();
  const machine = freeInput || $('machineSelect').value;
  const maxDiff = $('maxDiffInput').value;
  const minGames = $('minGamesInput').value;
  const days = $('daysSelect').value;
  const sortBy = $('sortBySelect').value;

  const btn = $('runAnalyzeBtn');
  btn.disabled = true;
  $('analyzeStatus').textContent = 'みんレポからデータを取得・解析中...';

  try {
    const params = new URLSearchParams({ mode, machine, maxDiff, minGames, days, sortBy, limit: '50' });
    const data = await api(`/api/halls/${state.activeHall.id}/analyze?${params}`);
    renderAnalyzeResults(data, mode);
    $('analyzeStatus').textContent = '解析完了';
  } catch (err) {
    $('analyzeStatus').textContent = `エラー: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

function renderAnalyzeResults(data, mode) {
  const sumBar = $('analyzeSummary');
  const grid = $('analyzeResults');
  sumBar.classList.remove('hidden');

  const dateText = data.dates.length > 0
    ? (data.dates.length === 1 ? data.dates[0] : `${data.dates[data.dates.length - 1]} 〜 ${data.dates[0]}`)
    : 'なし';

  sumBar.innerHTML = `📅 対象期間: <strong>${dateText}</strong> ｜ 該当台数: <strong>${data.totalMatched}台</strong>（上位${data.units.length}台表示）`;

  if (data.units.length === 0) {
    grid.innerHTML = '<div class="card"><p class="muted">条件に一致する台がありませんでした。</p></div>';
    return;
  }

  grid.innerHTML = data.units.map(u => renderUnitCardHtml(u, mode)).join('');
}

function renderUnitCardHtml(u, mode) {
  const l = u.latest;
  const diffClass = (mode === 'consecutive' ? u.totalDiff : l.diff) < 0 ? 'diff-minus' : 'diff-plus';
  const mainDiffVal = mode === 'consecutive' ? u.totalDiff : l.diff;
  const mainDiffLabel = mode === 'consecutive'
    ? `${u.consecutiveMinusDays}日連続マイナス / 累計 ${formatSigned(mainDiffVal)}枚`
    : `差枚 ${formatSigned(mainDiffVal)}枚`;

  let smallRoleHtml = '';
  if (l.grape && l.grape.prob) {
    smallRoleHtml = `
      <div class="small-role-box">
        🍇 <strong>ぶどう逆算:</strong> ${l.grape.label}（約${l.grape.count}回）
      </div>`;
  } else if (l.hanahanaBell) {
    const hb = l.hanahanaBell;
    smallRoleHtml = `
      <div class="small-role-box">
        🔔 <strong>ベル逆算</strong>（ベル${hb.bellPayout}枚 / スイカ${hb.watermelonPayout}枚）<br/>
        • 適当押し: <strong>${hb.loose.label}</strong><br/>
        • チェリー狙い: <strong>${hb.cherry.label}</strong><br/>
        • 完全攻略: <strong>${hb.perfect.label}</strong>
      </div>`;
  }

  let settingHtml = '';
  if (l.settingEstimation) {
    const se = l.settingEstimation;
    const bd = se.bestBreakdown || {};
    const pills = [
      bd.bb !== undefined ? `BB:${bd.bb}点` : null,
      bd.rb !== undefined ? `RB:${bd.rb}点` : null,
      bd.combined !== undefined ? `合算:${bd.combined}点` : null,
      bd.smallRole !== undefined ? `小役:${bd.smallRole}点` : null,
      bd.rate !== undefined ? `出率:${bd.rate}点` : null
    ].filter(Boolean).map(t => `<span class="score-pill">${t}</span>`).join('');

    const distText = se.distribution
      .map(d => `設${d.setting}:${d.probability}%`)
      .join(' / ');

    settingHtml = `
      <div class="setting-box">
        ⭐ <strong>推定設定: 設定${se.estimatedSetting}</strong>（${se.topProbability}% / ${se.settingLevels.length}段階）<br/>
        <span class="muted" style="font-size:0.75rem">${distText}</span>
        <div class="score-pills">${pills}</div>
      </div>`;
  }

  const dailyHtml = u.daily && u.daily.length > 1
    ? `<div class="daily-list">${u.daily.map(d => `${d.date}: <strong>${formatSigned(d.diff)}枚</strong> (${d.games}G)`).join('<br/>')}</div>`
    : '';

  return `
    <div class="unit-card">
      <div class="unit-card-head">
        <span class="unit-num">#${escapeHtml(u.unitNumber)}番台</span>
        <span class="${diffClass}">${mainDiffLabel}</span>
      </div>
      <div class="unit-machine">${escapeHtml(u.canonicalMachineName)}</div>
      <div class="metrics-row">
        <div><div>G数 / 出率</div><div class="metric-val">${l.games}G / ${l.payoutRate ?? '-'}%</div></div>
        <div><div>BB / RB</div><div class="metric-val">${l.bb} (1/${l.bbProb ?? '-'})<br/>${l.rb} (1/${l.rbProb ?? '-'})</div></div>
        <div><div>合算確率</div><div class="metric-val">1/${l.combinedProb ?? '-'}</div></div>
      </div>
      ${smallRoleHtml}
      ${settingHtml}
      ${dailyHtml}
    </div>
  `;
}

// ---------------- フロアマップ＆カレンダーヒートマップ ----------------

async function loadFloorMapForActiveHall() {
  if (!state.activeHall) return;
  const { floorMap } = await api(`/api/halls/${state.activeHall.id}/floormap`);
  state.floorMap = {
    image_data: floorMap.image_data || null,
    image_width: floorMap.image_width || 900,
    image_height: floorMap.image_height || 600,
    slots: Array.isArray(floorMap.slots_json) ? floorMap.slots_json : []
  };
  state.floorDailyUnits = new Map();

  if (state.floorMap.image_data) {
    loadFloorImageObject(state.floorMap.image_data);
  } else {
    state.floorImageObj = null;
    drawFloorCanvas();
  }
}

function loadFloorImageObject(dataUrl) {
  const img = new Image();
  img.onload = () => {
    state.floorImageObj = img;
    state.floorMap.image_width = img.width;
    state.floorMap.image_height = img.height;
    const canvas = $('floorCanvas');
    canvas.width = img.width;
    canvas.height = img.height;
    drawFloorCanvas();
  };
  img.src = dataUrl;
}

async function loadAvailableDates() {
  if (!state.activeHall) return;
  const chips = $('availableDatesBar');
  chips.innerHTML = '<span class="muted">取得可能な日付を確認中...</span>';
  try {
    const { dates } = await api(`/api/halls/${state.activeHall.id}/articles`);
    chips.innerHTML = '';
    if (dates.length === 0) {
      chips.innerHTML = '<span class="muted">日付一覧が見つかりませんでした。カレンダーから直接日付を指定してください。</span>';
      return;
    }
    dates.slice(0, 14).forEach(d => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `date-chip ${state.floorDate === d ? 'active' : ''}`;
      btn.textContent = d;
      btn.addEventListener('click', () => {
        $('floorDateInput').value = d;
        loadDailyDataForFloor(d);
      });
      chips.appendChild(btn);
    });
    if (!state.floorDate && dates[0]) {
      $('floorDateInput').value = dates[0];
    }
  } catch (err) {
    chips.innerHTML = `<span class="muted">日付一覧取得スキップ: ${escapeHtml(err.message)}</span>`;
  }
}

async function loadDailyDataForFloor(dateStr) {
  if (!state.activeHall || !dateStr) return;
  state.floorDate = dateStr;
  $('floorMapStatus').textContent = `${dateStr} の全台データを取得中...`;

  document.querySelectorAll('.date-chip').forEach(el => {
    el.classList.toggle('active', el.textContent === dateStr);
  });

  try {
    const data = await api(`/api/halls/${state.activeHall.id}/daily?date=${encodeURIComponent(dateStr)}`);
    state.floorDailyUnits = new Map();
    (data.units || []).forEach(u => state.floorDailyUnits.set(String(u.unitNumber), u));
    $('floorMapStatus').textContent = `${dateStr}: ${state.floorDailyUnits.size}台分のデータを反映しました${data.fromCache ? '（キャッシュ）' : ''}`;
    drawFloorCanvas();
  } catch (err) {
    $('floorMapStatus').textContent = `エラー: ${err.message}`;
  }
}

function getDiffColor(unit) {
  if (!unit) return 'rgba(75, 85, 99, 0.78)';
  const d = unit.diff;
  if (d >= 3000) return 'rgba(239, 68, 68, 0.88)';
  if (d >= 1000) return 'rgba(249, 115, 22, 0.85)';
  if (d > 0) return 'rgba(250, 204, 21, 0.82)';
  if (d <= -3000) return 'rgba(30, 58, 138, 0.90)';
  if (d <= -1000) return 'rgba(37, 99, 235, 0.85)';
  return 'rgba(96, 165, 250, 0.82)';
}

function drawFloorCanvas() {
  const canvas = $('floorCanvas');
  const ctx = canvas.getContext('2d');

  if (state.floorImageObj) {
    canvas.width = state.floorImageObj.width;
    canvas.height = state.floorImageObj.height;
    ctx.drawImage(state.floorImageObj, 0, 0);
  } else {
    canvas.width = 900;
    canvas.height = 550;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#64748b';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('「レイアウト編集モード」からフロアマップ画像を読み込んでください', canvas.width / 2, canvas.height / 2);
  }

  // 各台枠の描画
  for (let i = 0; i < state.floorMap.slots.length; i++) {
    const slot = state.floorMap.slots[i];
    const unit = state.floorDailyUnits.get(String(slot.unitNumber));
    const isSelected = state.isEditMode && i === state.selectedSlotIdx;
    const isSwapSource = state.isEditMode && i === state.swapSourceIdx;

    ctx.fillStyle = getDiffColor(unit);
    ctx.fillRect(slot.x, slot.y, slot.w, slot.h);

    if (isSwapSource) {
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 3;
    } else if (isSelected) {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.5;
    } else {
      ctx.strokeStyle = state.isEditMode ? '#fde047' : '#ffffff';
      ctx.lineWidth = state.isEditMode ? 1.5 : 1;
    }
    ctx.strokeRect(slot.x, slot.y, slot.w, slot.h);

    // 移動・リサイズツールで選択中の台枠には右下リサイズハンドルを描画
    if (isSelected && state.editTool === 'move') {
      const hs = 8;
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(slot.x + slot.w - hs, slot.y + slot.h - hs, hs, hs);
    }

    // テキスト描画（台番＋差枚）
    const cx = slot.x + slot.w / 2;
    const cy = slot.y + slot.h / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fontSize = Math.max(9, Math.min(13, Math.floor(slot.h * 0.34)));
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillStyle = (unit && unit.diff > 0 && unit.diff < 1000) ? '#111827' : '#ffffff';

    if (unit) {
      ctx.fillText(`#${slot.unitNumber}`, cx, cy - fontSize * 0.55);
      const diffShort = Math.abs(unit.diff) >= 1000
        ? `${unit.diff > 0 ? '+' : ''}${(unit.diff / 1000).toFixed(1)}k`
        : `${unit.diff > 0 ? '+' : ''}${unit.diff}`;
      ctx.fillText(diffShort, cx, cy + fontSize * 0.55);
    } else {
      ctx.fillText(`${slot.unitNumber}`, cx, cy);
    }
  }

  // ドラッグ中の矩形プレビュー
  if (state.dragRect) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(state.dragRect.x, state.dragRect.y, state.dragRect.w, state.dragRect.h);
    ctx.setLineDash([]);
  }
}

/**
 * フロアマップ画像から島の矩形ブロック・台セルをCanvas画像処理（連結成分ラベリング）で自動検出する
 */
function autoDetectIslandsFromImage() {
  if (!state.floorImageObj) {
    alert('先にフロアマップ画像を読み込んでください。');
    return;
  }

  const threshold = Number($('detectThreshold').value) || 215;
  const img = state.floorImageObj;

  // 処理高速化のため縮小キャンバスで連結成分解析（最大幅300px）
  const scale = Math.min(1, 300 / img.width);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));

  const off = document.createElement('canvas');
  off.width = sw;
  off.height = sh;
  const octx = off.getContext('2d');
  octx.drawImage(img, 0, 0, sw, sh);

  const imgData = octx.getImageData(0, 0, sw, sh).data;
  // 背景（白〜明灰色）以外を有色/島領域としてマーク
  const mask = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    const r = imgData[i * 4];
    const g = imgData[i * 4 + 1];
    const b = imgData[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum < threshold || sat > 28) {
      mask[i] = 1;
    }
  }

  // BFSで連結成分（島候補のバウンディングボックス）を抽出
  const visited = new Uint8Array(sw * sh);
  const boxes = [];
  const minArea = Math.max(25, Math.floor((sw * sh) * 0.0015));
  const maxArea = Math.floor((sw * sh) * 0.35);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = y * sw + x;
      if (!mask[idx] || visited[idx]) continue;

      let minX = x, maxX = x, minY = y, maxY = y, count = 0;
      const queue = [idx];
      visited[idx] = 1;

      while (queue.length > 0) {
        const cur = queue.pop();
        const cx = cur % sw;
        const cy = (cur - cx) / sw;
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx < sw - 1 ? cur + 1 : -1,
          cy > 0 ? cur - sw : -1,
          cy < sh - 1 ? cur + sw : -1
        ];
        for (const n of neighbors) {
          if (n >= 0 && mask[n] && !visited[n]) {
            visited[n] = 1;
            queue.push(n);
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const fillRatio = count / (bw * bh);
      // 矩形らしい島の塊のみ採用（細い線や外枠ノイズを除外）
      if (count >= minArea && count <= maxArea && bw >= 8 && bh >= 8 && fillRatio >= 0.35) {
        boxes.push({
          x: Math.round(minX / scale),
          y: Math.round(minY / scale),
          w: Math.round(bw / scale),
          h: Math.round(bh / scale)
        });
      }
    }
  }

  if (boxes.length === 0) {
    alert('島の領域を自動検出できませんでした。検出感度スライダーを調整するか、画像上をドラッグして手動で島を追加してください。');
    return;
  }

  // 上から下、左から右にソートして自動グリッド分割
  boxes.sort((a, b) => (Math.abs(a.y - b.y) > 30 ? a.y - b.y : a.x - b.x));

  const generated = [];
  let unitCounter = 1;
  let islandSeq = 1;
  const approxSlotSize = Math.max(24, Math.round(img.width / 28));

  pushUndoSnapshot();
  for (const box of boxes) {
    const islandId = `auto_${Date.now()}_${islandSeq++}`;
    const cols = Math.max(1, Math.min(20, Math.round(box.w / approxSlotSize)));
    const rows = Math.max(1, Math.min(4, Math.round(box.h / approxSlotSize)));
    const cellW = box.w / cols;
    const cellH = box.h / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        generated.push({
          unitNumber: String(unitCounter++),
          x: Math.round(box.x + c * cellW),
          y: Math.round(box.y + r * cellH),
          w: Math.max(16, Math.round(cellW - 1)),
          h: Math.max(16, Math.round(cellH - 1)),
          islandId
        });
      }
    }
  }

  state.floorMap.slots = generated;
  state.selectedSlotIdx = -1;
  state.swapSourceIdx = -1;
  drawFloorCanvas();
  $('floorMapStatus').textContent = `✨ ${boxes.length}個の島・計${generated.length}台を自動検出しました。移動・入れ替え・台番調整後、「マップをDB保存」してください。`;
}

// ---------------- フロアマップ手動編集ヘルパー ----------------

function pushUndoSnapshot() {
  const copy = state.floorMap.slots.map(s => ({ ...s }));
  state.undoStack.push(copy);
  if (state.undoStack.length > 30) state.undoStack.shift();
}

function undoFloorEdit() {
  if (state.undoStack.length === 0) {
    $('floorMapStatus').textContent = '元に戻せる編集履歴がありません。';
    return;
  }
  state.floorMap.slots = state.undoStack.pop();
  state.selectedSlotIdx = -1;
  state.swapSourceIdx = -1;
  drawFloorCanvas();
  $('floorMapStatus').textContent = '↩️ 直前の編集を取り消しました。';
}

function setEditTool(tool) {
  state.editTool = tool;
  state.swapSourceIdx = -1;
  document.querySelectorAll('.tool-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  const hints = {
    add: '💡 【島・台を追加】画像上をドラッグして島（長方形・L字・コの字・1台）を配置できます。',
    move: '💡 【移動・リサイズ】台枠をドラッグで移動、右下の水色ハンドルをドラッグでサイズ変更。「島ごと一括移動」ONで同じ島をまとめて動かせます。',
    swap: '💡 【台の入れ替え】入れ替えたい1台目をクリック → 2台目をクリックすると、2台の台番を即座に入れ替えます。',
    delete: '💡 【クリックで削除】不要な台枠をクリックするだけで削除できます。'
  };
  $('editorHintText').textContent = hints[tool] || '';
  const canvas = $('floorCanvas');
  canvas.style.cursor = tool === 'move' ? 'move' : (tool === 'add' ? 'crosshair' : 'pointer');
  drawFloorCanvas();
}

/**
 * 編集モード中に選択された台枠の個別編集パネルを右側に表示する
 */
function renderSlotEditPanel(idx) {
  const panel = $('slotDetailPanel');
  const slot = state.floorMap.slots[idx];
  if (!slot) {
    panel.innerHTML = '<h3>台の詳細・編集</h3><p class="muted">台枠をクリックすると編集できます。</p>';
    return;
  }

  panel.innerHTML = `
    <h3>✏️ 台枠の個別編集（#${escapeHtml(slot.unitNumber)}）</h3>
    <div class="slot-edit-form">
      <label>台番
        <input type="text" id="editSlotNum" value="${escapeHtml(slot.unitNumber)}" />
      </label>
      <div class="slot-edit-grid">
        <label>X座標 <input type="number" id="editSlotX" value="${slot.x}" /></label>
        <label>Y座標 <input type="number" id="editSlotY" value="${slot.y}" /></label>
        <label>幅 (W) <input type="number" id="editSlotW" value="${slot.w}" min="10" /></label>
        <label>高さ (H) <input type="number" id="editSlotH" value="${slot.h}" min="10" /></label>
      </div>
      <div class="slot-edit-actions">
        <button type="button" id="applySlotEditBtn" class="btn btn-sm btn-primary">反映</button>
        <button type="button" id="rotateSlotBtn" class="btn btn-sm btn-secondary">🔄 縦横回転</button>
        <button type="button" id="dupSlotBtn" class="btn btn-sm btn-secondary">📄 複製</button>
        <button type="button" id="delSlotBtn" class="btn btn-sm btn-danger">🗑️ 削除</button>
      </div>
    </div>
  `;

  $('applySlotEditBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    slot.unitNumber = $('editSlotNum').value.trim() || slot.unitNumber;
    slot.x = Math.round(Number($('editSlotX').value) || slot.x);
    slot.y = Math.round(Number($('editSlotY').value) || slot.y);
    slot.w = Math.max(10, Math.round(Number($('editSlotW').value) || slot.w));
    slot.h = Math.max(10, Math.round(Number($('editSlotH').value) || slot.h));
    drawFloorCanvas();
    $('floorMapStatus').textContent = `#${slot.unitNumber}番台の枠を更新しました。`;
  });

  $('rotateSlotBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    const tmp = slot.w;
    slot.w = slot.h;
    slot.h = tmp;
    drawFloorCanvas();
    renderSlotEditPanel(idx);
  });

  $('dupSlotBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    const numVal = parseInt(slot.unitNumber, 10);
    const nextNum = Number.isNaN(numVal) ? `${slot.unitNumber}_copy` : String(numVal + 1);
    const clone = {
      ...slot,
      unitNumber: nextNum,
      x: slot.x + slot.w + 2
    };
    state.floorMap.slots.push(clone);
    state.selectedSlotIdx = state.floorMap.slots.length - 1;
    drawFloorCanvas();
    renderSlotEditPanel(state.selectedSlotIdx);
  });

  $('delSlotBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    state.floorMap.slots.splice(idx, 1);
    state.selectedSlotIdx = -1;
    drawFloorCanvas();
    renderSlotEditPanel(-1);
  });
}

function renderSlotDetail(slot) {
  const panel = $('slotDetailPanel');
  const unit = state.floorDailyUnits.get(String(slot.unitNumber));

  if (!unit) {
    panel.innerHTML = `
      <h3>#${escapeHtml(slot.unitNumber)}番台</h3>
      <p class="muted">選択日（${state.floorDate || '未選択'}）の出玉データがありません。カレンダーから日付を選択してデータを読み込んでください。</p>
    `;
    return;
  }

  panel.innerHTML = `
    <h3>#${escapeHtml(slot.unitNumber)}番台（${state.floorDate}）</h3>
    ${renderUnitCardHtml({
      unitNumber: unit.unitNumber,
      canonicalMachineName: unit.canonicalMachineName,
      latest: unit,
      consecutiveMinusDays: 0,
      totalDiff: unit.diff,
      daily: []
    }, 'yesterday')}
  `;
}

// ---------------- イベントバインド ----------------

function bindEvents() {
  $('devLoginBtn').addEventListener('click', async () => {
    await api('/auth/dev-login', { method: 'POST', body: JSON.stringify({ username: 'テストユーザー' }) });
    location.reload();
  });

  $('toggleAddHallBtn').addEventListener('click', () => {
    $('addHallForm').classList.toggle('hidden');
  });
  $('cancelAddHallBtn').addEventListener('click', () => {
    $('addHallForm').classList.add('hidden');
  });

  $('addHallForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/halls', {
        method: 'POST',
        body: JSON.stringify({
          hall_name: $('newHallName').value.trim(),
          minrepo_url: $('newHallUrl').value.trim()
        })
      });
      $('newHallName').value = '';
      $('newHallUrl').value = '';
      $('addHallForm').classList.add('hidden');
      await loadHalls();
    } catch (err) {
      alert(err.message);
    }
  });

  // タブ切替
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'floormap') {
        drawFloorCanvas();
      }
    });
  });

  $('analyzeMode').addEventListener('change', (e) => {
    const isConsec = e.target.value === 'consecutive';
    $('daysFieldWrap').classList.toggle('hidden', !isConsec);
    $('sortBySelect').value = isConsec ? 'consecutive' : 'totalDiff';
  });

  $('analyzeForm').addEventListener('submit', runAnalyze);

  // フロアマップ関連
  $('loadFloorDateBtn').addEventListener('click', () => {
    loadDailyDataForFloor($('floorDateInput').value);
  });
  $('refreshDatesBtn').addEventListener('click', loadAvailableDates);

  $('viewModeBtn').addEventListener('click', () => {
    state.isEditMode = false;
    state.selectedSlotIdx = -1;
    state.swapSourceIdx = -1;
    $('viewModeBtn').className = 'btn btn-sm btn-primary';
    $('editModeBtn').className = 'btn btn-sm btn-secondary';
    $('floorEditorTools').classList.add('hidden');
    $('floorCanvas').style.cursor = 'pointer';
    drawFloorCanvas();
  });

  $('editModeBtn').addEventListener('click', () => {
    state.isEditMode = true;
    $('editModeBtn').className = 'btn btn-sm btn-primary';
    $('viewModeBtn').className = 'btn btn-sm btn-secondary';
    $('floorEditorTools').classList.remove('hidden');
    setEditTool(state.editTool);
    drawFloorCanvas();
  });

  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', () => setEditTool(btn.dataset.tool));
  });

  $('undoFloorBtn').addEventListener('click', undoFloorEdit);
  document.addEventListener('keydown', (e) => {
    if (state.isEditMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoFloorEdit();
    }
  });

  // 画像アップロード（最大幅1200pxに圧縮して軽量化）
  $('floorImageInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1200;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        off.getContext('2d').drawImage(img, 0, 0, w, h);
        const compressed = off.toDataURL('image/jpeg', 0.82);
        state.floorMap.image_data = compressed;
        state.floorMap.image_width = w;
        state.floorMap.image_height = h;
        loadFloorImageObject(compressed);
        $('floorMapStatus').textContent = '画像を読み込みました。「島・台を自動検出」またはドラッグで配置してください。';
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  $('autoDetectBtn').addEventListener('click', autoDetectIslandsFromImage);
  $('clearSlotsBtn').addEventListener('click', () => {
    if (!confirm('配置済みの台枠をすべてクリアしますか？')) return;
    pushUndoSnapshot();
    state.floorMap.slots = [];
    state.selectedSlotIdx = -1;
    state.swapSourceIdx = -1;
    drawFloorCanvas();
  });

  $('saveFloorMapBtn').addEventListener('click', async () => {
    if (!state.activeHall) return;
    try {
      await api(`/api/halls/${state.activeHall.id}/floormap`, {
        method: 'PUT',
        body: JSON.stringify({
          image_data: state.floorMap.image_data,
          image_width: state.floorMap.image_width,
          image_height: state.floorMap.image_height,
          slots_json: state.floorMap.slots
        })
      });
      $('floorMapStatus').textContent = '💾 フロアマップと台番座標をDBに保存しました！';
    } catch (err) {
      alert(`保存エラー: ${err.message}`);
    }
  });

  // Canvasマウス操作（閲覧クリック / 編集：島追加・移動・リサイズ・台入れ替え・削除）
  const canvas = $('floorCanvas');
  const getCanvasPos = (evt) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (evt.clientX - rect.left) * (canvas.width / rect.width),
      y: (evt.clientY - rect.top) * (canvas.height / rect.height)
    };
  };

  const findHitIndex = (pos) => {
    // 後ろに描画された枠を優先ヒット
    for (let i = state.floorMap.slots.length - 1; i >= 0; i--) {
      const s = state.floorMap.slots[i];
      if (pos.x >= s.x && pos.x <= s.x + s.w && pos.y >= s.y && pos.y <= s.y + s.h) {
        return i;
      }
    }
    return -1;
  };

  canvas.addEventListener('mousedown', (evt) => {
    const pos = getCanvasPos(evt);
    const hitIdx = findHitIndex(pos);

    if (!state.isEditMode) {
      if (hitIdx !== -1) renderSlotDetail(state.floorMap.slots[hitIdx]);
      return;
    }

    // 1. クリック削除ツール
    if (state.editTool === 'delete') {
      if (hitIdx !== -1) {
        pushUndoSnapshot();
        const removed = state.floorMap.slots.splice(hitIdx, 1)[0];
        state.selectedSlotIdx = -1;
        drawFloorCanvas();
        $('floorMapStatus').textContent = `🗑️ #${removed.unitNumber}番台の枠を削除しました。`;
      }
      return;
    }

    // 2. 台の入れ替え（スワップ）ツール
    if (state.editTool === 'swap') {
      if (hitIdx === -1) {
        state.swapSourceIdx = -1;
        drawFloorCanvas();
        return;
      }
      if (state.swapSourceIdx === -1) {
        state.swapSourceIdx = hitIdx;
        drawFloorCanvas();
        $('floorMapStatus').textContent = `🔁 #${state.floorMap.slots[hitIdx].unitNumber}番台を選択しました。入れ替え先の台をクリックしてください。`;
      } else if (state.swapSourceIdx === hitIdx) {
        state.swapSourceIdx = -1;
        drawFloorCanvas();
      } else {
        pushUndoSnapshot();
        const a = state.floorMap.slots[state.swapSourceIdx];
        const b = state.floorMap.slots[hitIdx];
        const tmpNum = a.unitNumber;
        a.unitNumber = b.unitNumber;
        b.unitNumber = tmpNum;
        $('floorMapStatus').textContent = `🔁 #${b.unitNumber}番台 と #${a.unitNumber}番台 の場所を入れ替えました！`;
        state.swapSourceIdx = -1;
        drawFloorCanvas();
      }
      return;
    }

    // 3. 移動・リサイズツール
    if (state.editTool === 'move') {
      if (hitIdx === -1) {
        state.selectedSlotIdx = -1;
        drawFloorCanvas();
        renderSlotEditPanel(-1);
        return;
      }
      state.selectedSlotIdx = hitIdx;
      const target = state.floorMap.slots[hitIdx];
      renderSlotEditPanel(hitIdx);

      // 右下12px以内ならリサイズ、それ以外は移動
      const isResizeCorner = pos.x >= target.x + target.w - 12 && pos.y >= target.y + target.h - 12;
      pushUndoSnapshot();
      const moveGroup = !isResizeCorner && $('moveIslandTogether').checked && target.islandId;
      const targetIndices = moveGroup
        ? state.floorMap.slots.map((s, i) => (s.islandId === target.islandId ? i : -1)).filter(i => i !== -1)
        : [hitIdx];

      state.dragAction = {
        type: isResizeCorner ? 'resize' : 'move',
        idx: hitIdx,
        targetIndices,
        startX: pos.x,
        startY: pos.y,
        origPositions: targetIndices.map(i => ({
          idx: i,
          x: state.floorMap.slots[i].x,
          y: state.floorMap.slots[i].y,
          w: state.floorMap.slots[i].w,
          h: state.floorMap.slots[i].h
        }))
      };
      drawFloorCanvas();
      return;
    }

    // 4. 島・台を追加ツール（ドラッグで範囲指定）
    state.dragStart = pos;
    state.dragRect = null;
  });

  canvas.addEventListener('mousemove', (evt) => {
    if (!state.isEditMode) return;
    const pos = getCanvasPos(evt);

    if (state.dragAction) {
      const dx = Math.round(pos.x - state.dragAction.startX);
      const dy = Math.round(pos.y - state.dragAction.startY);
      if (state.dragAction.type === 'move') {
        for (const orig of state.dragAction.origPositions) {
          const s = state.floorMap.slots[orig.idx];
          s.x = orig.x + dx;
          s.y = orig.y + dy;
        }
      } else if (state.dragAction.type === 'resize') {
        const orig = state.dragAction.origPositions[0];
        const s = state.floorMap.slots[orig.idx];
        s.w = Math.max(14, orig.w + dx);
        s.h = Math.max(14, orig.h + dy);
      }
      drawFloorCanvas();
      return;
    }

    if (state.editTool === 'add' && state.dragStart) {
      state.dragRect = {
        x: Math.min(state.dragStart.x, pos.x),
        y: Math.min(state.dragStart.y, pos.y),
        w: Math.abs(pos.x - state.dragStart.x),
        h: Math.abs(pos.y - state.dragStart.y)
      };
      drawFloorCanvas();
    }
  });

  canvas.addEventListener('mouseup', (evt) => {
    if (!state.isEditMode) return;

    if (state.dragAction) {
      const idx = state.dragAction.idx;
      state.dragAction = null;
      renderSlotEditPanel(idx);
      drawFloorCanvas();
      return;
    }

    if (state.editTool !== 'add' || !state.dragStart) return;
    const pos = getCanvasPos(evt);
    const rect = state.dragRect;
    state.dragStart = null;
    state.dragRect = null;

    // クリック（移動量が小さい）場合は既存台枠を選択して右パネルで編集
    if (!rect || (rect.w < 15 && rect.h < 15)) {
      const hitIdx = findHitIndex(pos);
      if (hitIdx !== -1) {
        state.selectedSlotIdx = hitIdx;
        renderSlotEditPanel(hitIdx);
        drawFloorCanvas();
      }
      return;
    }

    // ドラッグで島ブロック指定 → 形状・台番割当モーダルを表示
    state.pendingIslandRect = rect;
    $('islandModal').classList.remove('hidden');
  });

  $('cancelIslandBtn').addEventListener('click', () => {
    state.pendingIslandRect = null;
    $('islandModal').classList.add('hidden');
    drawFloorCanvas();
  });

  $('confirmIslandBtn').addEventListener('click', () => {
    const r = state.pendingIslandRect;
    if (!r) return;
    const shape = $('islandShape').value;
    const startNum = Math.max(1, parseInt($('islandStartUnit').value, 10) || 1);
    const cols = shape === 'single' ? 1 : Math.max(1, parseInt($('islandCols').value, 10) || 1);
    const rows = shape === 'single' ? 1 : Math.max(1, parseInt($('islandRows').value, 10) || 1);
    const order = $('islandOrder').value;

    // 形状に応じて配置する (row, col) セル一覧を生成
    const isCellIncluded = (row, col) => {
      if (shape === 'rect' || shape === 'single') return true;
      if (shape === 'l_tl') return row === 0 || col === 0;
      if (shape === 'l_tr') return row === 0 || col === cols - 1;
      if (shape === 'l_bl') return row === rows - 1 || col === 0;
      if (shape === 'l_br') return row === rows - 1 || col === cols - 1;
      if (shape === 'u_top') return row === rows - 1 || col === 0 || col === cols - 1;
      if (shape === 'u_bottom') return row === 0 || col === 0 || col === cols - 1;
      return true;
    };

    const coords = [];
    if (order === 'ttb') {
      for (let c = 0; c < cols; c++) {
        for (let row = 0; row < rows; row++) {
          if (isCellIncluded(row, c)) coords.push({ row, col: c });
        }
      }
    } else {
      for (let row = 0; row < rows; row++) {
        const reverseRow = order === 'rtl' || (order === 'snake' && row % 2 === 1);
        for (let c = 0; c < cols; c++) {
          const colIdx = reverseRow ? (cols - 1 - c) : c;
          if (isCellIncluded(row, colIdx)) coords.push({ row, col: colIdx });
        }
      }
    }

    pushUndoSnapshot();
    const islandId = `manual_${Date.now()}`;
    const cellW = r.w / cols;
    const cellH = r.h / rows;
    let num = startNum;

    for (const pt of coords) {
      state.floorMap.slots.push({
        unitNumber: String(num++),
        x: Math.round(r.x + pt.col * cellW),
        y: Math.round(r.y + pt.row * cellH),
        w: Math.max(14, Math.round(cellW - 1)),
        h: Math.max(14, Math.round(cellH - 1)),
        islandId
      });
    }

    state.pendingIslandRect = null;
    $('islandModal').classList.add('hidden');
    drawFloorCanvas();
    $('floorMapStatus').textContent = `➕ ${coords.length}台を配置しました（形状: ${shape}）。`;
  });
}

function formatSigned(n) {
  return `${n > 0 ? '+' : ''}${Number(n).toLocaleString()}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init().catch(err => console.error('[Init Error]', err));
