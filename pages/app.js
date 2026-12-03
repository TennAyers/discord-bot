// フロントエンド状態管理
const state = {
  user: null,
  halls: [],
  activeHall: null,
  machines: { juggler: [], hanahana: [] },
  floorMap: {
    image_data: null,
    image_width: 900,
    image_height: 550,
    slots: [] // [{ unitNumber, x, y, w, h, islandId? }]
  },
  floorImageObj: null,
  floorDailyUnits: new Map(), // 正規化台番 -> analyzedUnit
  floorDate: '',
  isEditMode: false,
  isFloorDirty: false,
  editTool: 'add', // 'add' | 'move' | 'swap' | 'delete'
  selectedSlotIdx: -1,
  swapSourceIdx: -1,
  undoStack: [],
  dragStart: null,
  dragRect: null,
  dragAction: null,
  pendingIslandRect: null
};

const $ = (id) => document.getElementById(id);

function normalizeUnitNum(raw) {
  const s = String(raw ?? '').trim();
  if (/^\d+$/.test(s)) return String(parseInt(s, 10));
  return s;
}

function safeHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {}
  return '#';
}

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
  if (me.devLoginEnabled) {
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
  const safeId = encodeURIComponent(String(u.discord_id || ''));
  const safeAv = u.avatar ? encodeURIComponent(String(u.avatar)) : '';
  const avatarUrl = safeAv
    ? `https://cdn.discordapp.com/avatars/${safeId}/${safeAv}.png`
    : 'https://cdn.discordapp.com/embed/avatars/0.png';

  $('authArea').innerHTML = `
    <div class="user-badge">
      <img src="${escapeHtml(avatarUrl)}" class="user-avatar" alt="avatar" />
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
    await selectHall(nextHall, true);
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
      state.isFloorDirty = false;
      await loadHalls();
    });
    container.appendChild(div);
  });
}

function resetFloorEditorState() {
  state.undoStack = [];
  state.selectedSlotIdx = -1;
  state.swapSourceIdx = -1;
  state.dragStart = null;
  state.dragRect = null;
  state.dragAction = null;
  state.pendingIslandRect = null;
  state.floorDate = '';
  state.isFloorDirty = false;
  state.floorDailyUnits = new Map();
  $('floorDateInput').value = '';
  $('floorMapStatus').textContent = '';
  $('slotDetailPanel').innerHTML = '<h3>台の詳細</h3><p class="muted">フロアマップ上の台枠をクリックすると、選択日の機種名・差枚・BB/RB・小役逆算・設定判別が表示されます。</p>';
}

async function selectHall(hall, skipDirtyConfirm = false) {
  if (!skipDirtyConfirm && state.isFloorDirty && state.activeHall?.id !== hall.id) {
    if (!confirm('フロアマップに未保存の変更があります。破棄して別ホールへ切り替えますか？')) {
      return;
    }
  }

  state.activeHall = hall;
  resetFloorEditorState();
  renderHallList();

  $('activeHallTitle').textContent = hall.hall_name;
  $('activeHallLink').textContent = hall.minrepo_url;
  $('activeHallLink').href = safeHttpUrl(hall.minrepo_url);

  $('analyzeResults').innerHTML = '';
  $('analyzeSummary').classList.add('hidden');
  $('analyzeStatus').textContent = '';

  const hallId = hall.id;
  await loadFloorMapForActiveHall(hallId);
  loadAvailableDates(hallId);
}

// ---------------- へこみ台解析 ----------------

async function runAnalyze(e) {
  e.preventDefault();
  if (!state.activeHall) return;

  const targetHallId = state.activeHall.id;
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
    const data = await api(`/api/halls/${targetHallId}/analyze?${params}`);
    if (state.activeHall?.id !== targetHallId) return;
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

  sumBar.innerHTML = `📅 対象期間: <strong>${escapeHtml(dateText)}</strong> ｜ 該当台数: <strong>${Number(data.totalMatched) || 0}台</strong>（上位${data.units.length}台表示）`;

  if (data.units.length === 0) {
    grid.innerHTML = '<div class="card"><p class="muted">条件に一致する台がありませんでした。</p></div>';
    return;
  }

  grid.innerHTML = data.units.map(u => renderUnitCardHtml(u, mode)).join('');
}

function renderUnitCardHtml(u, mode) {
  const l = u.latest;
  const mainDiffVal = mode === 'consecutive' ? u.totalDiff : l.diff;
  const diffClass = mainDiffVal < 0 ? 'diff-minus' : 'diff-plus';
  const mainDiffLabel = mode === 'consecutive'
    ? `${Number(u.consecutiveMinusDays)}日連続マイナス / 累計 ${escapeHtml(formatSigned(mainDiffVal))}枚`
    : `差枚 ${escapeHtml(formatSigned(mainDiffVal))}枚`;

  let smallRoleHtml = '';
  if (l.grape) {
    smallRoleHtml = `
      <div class="small-role-box">
        🍇 <strong>ぶどう逆算:</strong> ${escapeHtml(l.grape.label)}${l.grape.prob ? `（約${Number(l.grape.count)}回）` : ''}
      </div>`;
  } else if (l.hanahanaBell) {
    const hb = l.hanahanaBell;
    smallRoleHtml = `
      <div class="small-role-box">
        🔔 <strong>ベル逆算</strong>（ベル${Number(hb.bellPayout)}枚 / スイカ${Number(hb.watermelonPayout)}枚）<br/>
        • 適当押し: <strong>${escapeHtml(hb.loose.label)}</strong><br/>
        • チェリー狙い: <strong>${escapeHtml(hb.cherry.label)}</strong><br/>
        • 完全攻略: <strong>${escapeHtml(hb.perfect.label)}</strong>
      </div>`;
  }

  let settingHtml = '';
  if (l.settingEstimation) {
    const se = l.settingEstimation;
    const bd = se.bestBreakdown || {};
    const pills = [
      bd.bb !== undefined ? `BB:${Number(bd.bb)}点` : null,
      bd.rb !== undefined ? `RB:${Number(bd.rb)}点` : null,
      bd.combined !== undefined ? `合算:${Number(bd.combined)}点` : null,
      bd.smallRole !== undefined ? `小役:${Number(bd.smallRole)}点` : null,
      bd.rate !== undefined ? `出率:${Number(bd.rate)}点` : null
    ].filter(Boolean).map(t => `<span class="score-pill">${escapeHtml(t)}</span>`).join('');

    const distText = (se.distribution || [])
      .map(d => `設${escapeHtml(d.setting)}:${Number(d.probability)}%`)
      .join(' / ');

    settingHtml = `
      <div class="setting-box">
        ⭐ <strong>推定設定: 設定${escapeHtml(se.estimatedSetting)}</strong>（${Number(se.topProbability)}% / ${se.settingLevels.length}段階）<br/>
        <span class="muted" style="font-size:0.75rem">${distText}</span>
        <div class="score-pills">${pills}</div>
      </div>`;
  }

  const dailyHtml = u.daily && u.daily.length > 1
    ? `<div class="daily-list">${u.daily.map(d => `${escapeHtml(d.date)}: <strong>${escapeHtml(formatSigned(d.diff))}枚</strong> (${Number(d.games)}G)`).join('<br/>')}</div>`
    : '';

  const bbText = l.bb !== null && l.bb !== undefined ? `${Number(l.bb)} (1/${l.bbProb ?? '-'})` : '-';
  const rbText = l.rb !== null && l.rb !== undefined ? `${Number(l.rb)} (1/${l.rbProb ?? '-'})` : '-';
  const combText = l.combinedProb ? `1/${l.combinedProb}` : '-';

  return `
    <div class="unit-card">
      <div class="unit-card-head">
        <span class="unit-num">#${escapeHtml(u.unitNumber)}番台</span>
        <span class="${diffClass}">${mainDiffLabel}</span>
      </div>
      <div class="unit-machine">${escapeHtml(u.canonicalMachineName)}</div>
      <div class="metrics-row">
        <div><div>G数 / 出率</div><div class="metric-val">${Number(l.games)}G / ${l.payoutRate ?? '-'}%</div></div>
        <div><div>BB / RB</div><div class="metric-val">${escapeHtml(bbText)}<br/>${escapeHtml(rbText)}</div></div>
        <div><div>合算確率</div><div class="metric-val">${escapeHtml(combText)}</div></div>
      </div>
      ${smallRoleHtml}
      ${settingHtml}
      ${dailyHtml}
    </div>
  `;
}

// ---------------- フロアマップ＆カレンダーヒートマップ ----------------

async function loadFloorMapForActiveHall(expectedHallId) {
  if (!state.activeHall) return;
  const hallId = expectedHallId || state.activeHall.id;
  const { floorMap } = await api(`/api/halls/${hallId}/floormap`);
  // 非同期レース防止
  if (state.activeHall?.id !== hallId) return;

  state.floorMap = {
    image_data: floorMap.image_data || null,
    image_width: floorMap.image_width || 900,
    image_height: floorMap.image_height || 550,
    slots: Array.isArray(floorMap.slots_json) ? floorMap.slots_json : []
  };

  if (state.floorMap.image_data) {
    loadFloorImageObject(state.floorMap.image_data, hallId);
  } else {
    state.floorImageObj = null;
    drawFloorCanvas();
  }
}

function loadFloorImageObject(dataUrl, expectedHallId = null) {
  const img = new Image();
  img.onload = () => {
    if (expectedHallId && state.activeHall?.id !== expectedHallId) return;
    state.floorImageObj = img;
    state.floorMap.image_width = img.width;
    state.floorMap.image_height = img.height;
    drawFloorCanvas();
  };
  img.onerror = () => {
    if (expectedHallId && state.activeHall?.id !== expectedHallId) return;
    state.floorImageObj = null;
    $('floorMapStatus').textContent = '⚠️ フロア画像の読み込みに失敗しました。別の画像を選択してください。';
    drawFloorCanvas();
  };
  img.src = dataUrl;
}

async function loadAvailableDates(expectedHallId) {
  if (!state.activeHall) return;
  const hallId = expectedHallId || state.activeHall.id;
  const chips = $('availableDatesBar');
  chips.innerHTML = '<span class="muted">取得可能な日付を確認中...</span>';
  try {
    const { dates } = await api(`/api/halls/${hallId}/articles`);
    if (state.activeHall?.id !== hallId) return;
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
    if (state.activeHall?.id !== hallId) return;
    chips.innerHTML = `<span class="muted">日付一覧取得スキップ: ${escapeHtml(err.message)}</span>`;
  }
}

async function loadDailyDataForFloor(dateStr) {
  if (!state.activeHall || !dateStr) return;
  const hallId = state.activeHall.id;
  state.floorDate = dateStr;
  $('floorMapStatus').textContent = `${dateStr} の全台データを取得中...`;

  document.querySelectorAll('.date-chip').forEach(el => {
    el.classList.toggle('active', el.textContent === dateStr);
  });

  try {
    const data = await api(`/api/halls/${hallId}/daily?date=${encodeURIComponent(dateStr)}`);
    if (state.activeHall?.id !== hallId) return;
    state.floorDailyUnits = new Map();
    (data.units || []).forEach(u => state.floorDailyUnits.set(normalizeUnitNum(u.unitNumber), u));
    $('floorMapStatus').textContent = `${dateStr}: ${state.floorDailyUnits.size}台分のデータを反映しました${data.fromCache ? '（キャッシュ）' : ''}`;
    drawFloorCanvas();
  } catch (err) {
    if (state.activeHall?.id !== hallId) return;
    $('floorMapStatus').textContent = `エラー: ${err.message}`;
  }
}

function getDiffColor(unit) {
  if (!unit) return 'rgba(75, 85, 99, 0.78)';
  const d = unit.diff;
  if (d >= 3000) return 'rgba(239, 68, 68, 0.88)';
  if (d >= 1000) return 'rgba(249, 115, 22, 0.85)';
  if (d > 0) return 'rgba(250, 204, 21, 0.82)';
  if (d === 0) return 'rgba(148, 163, 184, 0.85)';
  if (d <= -3000) return 'rgba(30, 58, 138, 0.90)';
  if (d <= -1000) return 'rgba(37, 99, 235, 0.85)';
  return 'rgba(96, 165, 250, 0.82)';
}

function drawFloorCanvas() {
  const canvas = $('floorCanvas');
  const ctx = canvas.getContext('2d');

  const targetW = state.floorImageObj ? state.floorImageObj.width : 900;
  const targetH = state.floorImageObj ? state.floorImageObj.height : 550;

  // 毎回バッキングストアを再確保しないようサイズ変更時のみ代入
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  if (state.floorImageObj) {
    ctx.drawImage(state.floorImageObj, 0, 0);
  } else {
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
    const unit = state.floorDailyUnits.get(normalizeUnitNum(slot.unitNumber));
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
    ctx.fillStyle = (unit && unit.diff >= 0 && unit.diff < 1000) ? '#111827' : '#ffffff';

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
 * フロアマップ画像から島の矩形ブロック・台セルをCanvas画像処理（DFS連結成分ラベリング）で自動検出する
 */
function autoDetectIslandsFromImage() {
  if (!state.floorImageObj) {
    alert('先にフロアマップ画像を読み込んでください。');
    return;
  }
  if (state.floorMap.slots.length > 0) {
    if (!confirm('現在の配置枠を上書きして自動検出を実行しますか？（「元に戻す」で復元可能です）')) {
      return;
    }
  }

  const threshold = Number($('detectThreshold').value) || 215;
  const img = state.floorImageObj;

  const scale = Math.min(1, 300 / img.width);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));

  const off = document.createElement('canvas');
  off.width = sw;
  off.height = sh;
  const octx = off.getContext('2d');
  octx.drawImage(img, 0, 0, sw, sh);

  const imgData = octx.getImageData(0, 0, sw, sh).data;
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

  // DFS（深さ優先探索）で連結成分（島候補のバウンディングボックス）を抽出
  const visited = new Uint8Array(sw * sh);
  const boxes = [];
  const minArea = Math.max(25, Math.floor((sw * sh) * 0.0015));
  const maxArea = Math.floor((sw * sh) * 0.35);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = y * sw + x;
      if (!mask[idx] || visited[idx]) continue;

      let minX = x, maxX = x, minY = y, maxY = y, count = 0;
      const stack = [idx];
      visited[idx] = 1;

      while (stack.length > 0) {
        const cur = stack.pop();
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
            stack.push(n);
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const fillRatio = count / (bw * bh);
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
  state.isFloorDirty = true;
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
  state.isFloorDirty = true;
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
        <label>X座標 <input type="number" id="editSlotX" value="${Number(slot.x)}" /></label>
        <label>Y座標 <input type="number" id="editSlotY" value="${Number(slot.y)}" /></label>
        <label>幅 (W) <input type="number" id="editSlotW" value="${Number(slot.w)}" min="10" /></label>
        <label>高さ (H) <input type="number" id="editSlotH" value="${Number(slot.h)}" min="10" /></label>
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
    const nextNum = $('editSlotNum').value.trim();
    const xVal = Number($('editSlotX').value);
    const yVal = Number($('editSlotY').value);
    const wVal = Number($('editSlotW').value);
    const hVal = Number($('editSlotH').value);

    if (nextNum) slot.unitNumber = nextNum;
    if (Number.isFinite(xVal)) slot.x = Math.round(xVal);
    if (Number.isFinite(yVal)) slot.y = Math.round(yVal);
    if (Number.isFinite(wVal)) slot.w = Math.max(10, Math.round(wVal));
    if (Number.isFinite(hVal)) slot.h = Math.max(10, Math.round(hVal));

    state.isFloorDirty = true;
    drawFloorCanvas();
    renderSlotEditPanel(idx);
    $('floorMapStatus').textContent = `#${slot.unitNumber}番台の枠を更新しました。`;
  });

  $('rotateSlotBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    const tmp = slot.w;
    slot.w = slot.h;
    slot.h = tmp;
    state.isFloorDirty = true;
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
    state.isFloorDirty = true;
    drawFloorCanvas();
    renderSlotEditPanel(state.selectedSlotIdx);
  });

  $('delSlotBtn').addEventListener('click', () => {
    pushUndoSnapshot();
    state.floorMap.slots.splice(idx, 1);
    state.selectedSlotIdx = -1;
    state.isFloorDirty = true;
    drawFloorCanvas();
    renderSlotEditPanel(-1);
  });
}

function renderSlotDetail(slot) {
  const panel = $('slotDetailPanel');
  const unit = state.floorDailyUnits.get(normalizeUnitNum(slot.unitNumber));

  if (!unit) {
    panel.innerHTML = `
      <h3>#${escapeHtml(slot.unitNumber)}番台</h3>
      <p class="muted">選択日（${escapeHtml(state.floorDate || '未選択')}）の出玉データがありません。カレンダーから日付を選択してデータを読み込んでください。</p>
    `;
    return;
  }

  panel.innerHTML = `
    <h3>#${escapeHtml(slot.unitNumber)}番台（${escapeHtml(state.floorDate)}）</h3>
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
  window.addEventListener('beforeunload', (e) => {
    if (state.isFloorDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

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

  // 自由入力時はプルダウンをリセット、プルダウン変更時は自由入力をクリアして優先順位を明確化
  $('machineFreeInput').addEventListener('input', (e) => {
    if (e.target.value.trim()) $('machineSelect').value = 'all';
  });
  $('machineSelect').addEventListener('change', (e) => {
    if (e.target.value !== 'all') $('machineFreeInput').value = '';
  });

  $('analyzeForm').addEventListener('submit', runAnalyze);

  // フロアマップ関連
  $('loadFloorDateBtn').addEventListener('click', () => {
    loadDailyDataForFloor($('floorDateInput').value);
  });
  $('refreshDatesBtn').addEventListener('click', () => loadAvailableDates());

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
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (state.isEditMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoFloorEdit();
    }
  });

  // 島形状「1台のみ配置」選択時は不要な入力欄を無効化
  $('islandShape').addEventListener('change', (e) => {
    const isSingle = e.target.value === 'single';
    $('islandCols').disabled = isSingle;
    $('islandRows').disabled = isSingle;
    $('islandOrder').disabled = isSingle;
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
        state.isFloorDirty = true;
        loadFloorImageObject(compressed);
        $('floorMapStatus').textContent = '画像を読み込みました。「島・台を自動検出」またはドラッグで配置してください。';
      };
      img.onerror = () => alert('画像の読み込みに失敗しました。');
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
    state.isFloorDirty = true;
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
      state.isFloorDirty = false;
      $('floorMapStatus').textContent = '💾 フロアマップと台番座標をDBに保存しました！';
    } catch (err) {
      alert(`保存エラー: ${err.message}`);
    }
  });

  // Canvas Pointer Events（PCマウス＋スマホ/タブレットタッチ両対応、枠外リリースもwindowで確実に処理）
  const canvas = $('floorCanvas');
  canvas.style.touchAction = 'none';

  const getCanvasPos = (evt) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (evt.clientX - rect.left) * (canvas.width / rect.width),
      y: (evt.clientY - rect.top) * (canvas.height / rect.height)
    };
  };

  const findHitIndex = (pos) => {
    for (let i = state.floorMap.slots.length - 1; i >= 0; i--) {
      const s = state.floorMap.slots[i];
      if (pos.x >= s.x && pos.x <= s.x + s.w && pos.y >= s.y && pos.y <= s.y + s.h) {
        return i;
      }
    }
    return -1;
  };

  canvas.addEventListener('pointerdown', (evt) => {
    const pos = getCanvasPos(evt);
    const hitIdx = findHitIndex(pos);

    if (!state.isEditMode) {
      if (hitIdx !== -1) renderSlotDetail(state.floorMap.slots[hitIdx]);
      return;
    }

    if (state.editTool === 'delete') {
      if (hitIdx !== -1) {
        pushUndoSnapshot();
        const removed = state.floorMap.slots.splice(hitIdx, 1)[0];
        state.selectedSlotIdx = -1;
        state.isFloorDirty = true;
        drawFloorCanvas();
        $('floorMapStatus').textContent = `🗑️ #${removed.unitNumber}番台の枠を削除しました。`;
      }
      return;
    }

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
        state.isFloorDirty = true;
        $('floorMapStatus').textContent = `🔁 #${b.unitNumber}番台 と #${a.unitNumber}番台 の場所を入れ替えました！`;
        state.swapSourceIdx = -1;
        drawFloorCanvas();
      }
      return;
    }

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

      const isResizeCorner = pos.x >= target.x + target.w - 12 && pos.y >= target.y + target.h - 12;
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
        moved: false,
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

    state.dragStart = pos;
    state.dragRect = null;
  });

  window.addEventListener('pointermove', (evt) => {
    if (!state.isEditMode) return;
    if (!state.dragAction && !(state.editTool === 'add' && state.dragStart)) return;
    const pos = getCanvasPos(evt);

    if (state.dragAction) {
      const dx = Math.round(pos.x - state.dragAction.startX);
      const dy = Math.round(pos.y - state.dragAction.startY);
      if (dx === 0 && dy === 0) return;

      // 実際に動いた初回のみUndo履歴を積む（クリック選択だけでの汚染を防止）
      if (!state.dragAction.moved) {
        pushUndoSnapshot();
        state.dragAction.moved = true;
        state.isFloorDirty = true;
      }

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

  window.addEventListener('pointerup', (evt) => {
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

    if (!rect || (rect.w < 15 && rect.h < 15)) {
      const hitIdx = findHitIndex(pos);
      if (hitIdx !== -1) {
        state.selectedSlotIdx = hitIdx;
        renderSlotEditPanel(hitIdx);
        drawFloorCanvas();
      }
      return;
    }

    state.pendingIslandRect = rect;
    $('islandModal').classList.remove('hidden');
  });

  window.addEventListener('pointercancel', () => {
    state.dragAction = null;
    state.dragStart = null;
    state.dragRect = null;
    drawFloorCanvas();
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
    const cols = shape === 'single' ? 1 : Math.min(50, Math.max(1, parseInt($('islandCols').value, 10) || 1));
    const rows = shape === 'single' ? 1 : Math.min(20, Math.max(1, parseInt($('islandRows').value, 10) || 1));
    const order = $('islandOrder').value;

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
    state.isFloorDirty = true;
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
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

init().catch(err => console.error('[Init Error]', err));
