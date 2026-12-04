// フロントエンド状態管理
const state = {
  user: null,
  halls: [],
  sharedHalls: [],
  activeHall: null,
  isOwner: true,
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
  editTool: 'add', // 'add' | 'quad' | 'roi' | 'move' | 'swap' | 'delete'
  selectedSlotIdx: -1,
  swapSourceIdx: -1,
  undoStack: [],
  layoutSeed: null, // { date, totalUnits, units, blocks }
  detectRoi: null, // { x, y, w, h } スロット検出範囲
  quadPoints: [], // 4頂点クリック用 [{ x, y }, ...]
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
  const { halls, sharedHalls } = await api('/api/halls');
  state.halls = halls || [];
  state.sharedHalls = (sharedHalls || []).filter(h => h.discord_id !== state.user?.discord_id);
  renderHallList();
  renderSharedHallList();

  const allAccessible = [...state.halls, ...state.sharedHalls];
  if (allAccessible.length === 0) {
    state.activeHall = null;
    $('noHallNotice').classList.remove('hidden');
    $('hallWorkspace').classList.add('hidden');
  } else {
    $('noHallNotice').classList.add('hidden');
    $('hallWorkspace').classList.remove('hidden');
    const nextHall = state.activeHall
      ? allAccessible.find(h => h.id === state.activeHall.id) || allAccessible[0]
      : allAccessible[0];
    await selectHall(nextHall, true);
  }
}

function renderSharedHallList() {
  const container = $('sharedHallList');
  if (!container) return;
  if (state.sharedHalls.length === 0) {
    container.innerHTML = '<p class="muted">他メンバーの登録ホールはまだありません。</p>';
    return;
  }

  container.innerHTML = '';
  state.sharedHalls.forEach(hall => {
    const div = document.createElement('div');
    div.className = `hall-item ${state.activeHall?.id === hall.id ? 'active' : ''}`;
    const mapBadge = hall.has_floor_map ? '🗺️マップ有' : '';
    const dateBadge = hall.latest_cached_date ? `📅${escapeHtml(hall.latest_cached_date)}` : '';
    div.innerHTML = `
      <div class="hall-item-meta">
        <span class="hall-item-name">${escapeHtml(hall.hall_name)}</span>
        <span class="hall-meta-sub">
          <span>👤 ${escapeHtml(hall.owner_name || 'メンバー')}</span>
          ${dateBadge ? `<span>${dateBadge}</span>` : ''}
          ${mapBadge ? `<span>${mapBadge}</span>` : ''}
        </span>
      </div>
    `;
    div.addEventListener('click', () => selectHall(hall));
    container.appendChild(div);
  });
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
  state.layoutSeed = null;
  state.detectRoi = null;
  state.quadPoints = [];
  state.floorDailyUnits = new Map();
  populateSeedBlockSelects();
  $('floorDateInput').value = '';
  $('floorMapStatus').textContent = '';
  if ($('collectRangeStatus')) $('collectRangeStatus').textContent = '';
  $('islandModal')?.classList.add('hidden');
  $('quadModal')?.classList.add('hidden');
  $('slotDetailPanel').innerHTML = '<h3>台の詳細</h3><p class="muted">フロアマップ上の台枠をクリックすると、選択日の機種名・差枚・BB/RB・小役逆算・設定判別が表示されます。</p>';
}

async function selectHall(hall, skipDirtyConfirm = false) {
  if (!skipDirtyConfirm && state.isFloorDirty && state.activeHall?.id !== hall.id) {
    if (!confirm('フロアマップに未保存の変更があります。破棄して別ホールへ切り替えますか？')) {
      return;
    }
  }

  state.activeHall = hall;
  state.isOwner = hall.discord_id === state.user?.discord_id;
  resetFloorEditorState();
  // ホール切替時に前ホールの画像・台枠を即座に仮クリア（通信失敗時の残留防止）
  state.floorMap = { image_data: null, image_width: 900, image_height: 550, slots: [] };
  state.floorImageObj = null;
  drawFloorCanvas();
  renderHallList();
  renderSharedHallList();

  $('activeHallTitle').textContent = hall.hall_name;
  $('activeHallLink').textContent = hall.minrepo_url;
  $('activeHallLink').href = safeHttpUrl(hall.minrepo_url);

  // 他メンバーのホール閲覧時はバッジ＋マイホールへコピーボタンを表示し、編集モードをロック
  if (!state.isOwner) {
    $('activeHallOwnerBadge').textContent = `👤 ${hall.owner_name || 'メンバー'} さんの活動ホール（閲覧専用）`;
    $('activeHallOwnerBadge').classList.remove('hidden');
    $('cloneActiveHallBtn').classList.remove('hidden');
    $('editModeBtn').classList.add('hidden');
    if (state.isEditMode) {
      $('viewModeBtn').click();
    }
  } else {
    $('activeHallOwnerBadge').classList.add('hidden');
    $('cloneActiveHallBtn').classList.add('hidden');
    $('editModeBtn').classList.remove('hidden');
  }

  $('analyzeResults').innerHTML = '';
  $('analyzeSummary').classList.add('hidden');
  $('analyzeStatus').textContent = '';

  const hallId = hall.id;
  try {
    await loadFloorMapForActiveHall(hallId);
  } catch (err) {
    if (state.activeHall?.id === hallId) {
      $('floorMapStatus').textContent = `⚠️ フロアマップ読込エラー: ${err.message}`;
    }
  }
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
  const startDate = $('analyzeStartDate').value;
  const endDate = $('analyzeEndDate').value;

  if (mode === 'date' && !startDate) {
    alert('対象日を選択してください。');
    return;
  }
  if (mode === 'range') {
    if (!startDate || !endDate) {
      alert('開始日と終了日を選択してください。');
      return;
    }
    if (startDate > endDate) {
      alert('開始日は終了日以前の日付を指定してください。');
      return;
    }
  }

  const btn = $('runAnalyzeBtn');
  btn.disabled = true;
  $('analyzeStatus').textContent = 'みんレポからデータを取得・解析中...';

  try {
    const params = new URLSearchParams({ mode, machine, maxDiff, minGames, days, sortBy, limit: '50' });
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    const data = await api(`/api/halls/${targetHallId}/analyze?${params}`);
    if (state.activeHall?.id !== targetHallId) return;
    renderAnalyzeResults(data, mode);
    $('analyzeStatus').textContent = '解析完了';
  } catch (err) {
    if (state.activeHall?.id === targetHallId) {
      $('analyzeStatus').textContent = `エラー: ${err.message}`;
    }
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

  if (data.noData) {
    grid.innerHTML = '<div class="card"><p class="muted">対象日のデータがまだ取り込まれていません。データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日）。</p></div>';
    return;
  }

  if (data.units.length === 0) {
    grid.innerHTML = '<div class="card"><p class="muted">条件に一致する台がありませんでした。</p></div>';
    return;
  }

  grid.innerHTML = data.units.map(u => renderUnitCardHtml(u, mode)).join('');
}

function renderUnitCardHtml(u, mode) {
  const l = u.latest;
  const isAggregateMode = mode === 'consecutive' || mode === 'range';
  const mainDiffVal = isAggregateMode ? u.totalDiff : l.diff;
  const diffClass = mainDiffVal < 0 ? 'diff-minus' : 'diff-plus';
  const mainDiffLabel = mode === 'consecutive'
    ? `${Number(u.consecutiveMinusDays)}日連続マイナス / 累計 ${escapeHtml(formatSigned(mainDiffVal))}枚`
    : (mode === 'range'
      ? `期間累計 ${escapeHtml(formatSigned(mainDiffVal))}枚（${u.daily.length}日分）`
      : `差枚 ${escapeHtml(formatSigned(mainDiffVal))}枚`);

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
        <div><div>G数 / 出率</div><div class="metric-val">${Number(l.games)}G / ${escapeHtml(l.payoutRate ?? '-')}%</div></div>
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
      chips.innerHTML = '<span class="muted">まだデータが取り込まれていません。データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日）。</span>';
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
    if (state.activeHall?.id !== hallId || state.floorDate !== dateStr) return;
    state.floorDailyUnits = new Map();
    (data.units || []).forEach(u => state.floorDailyUnits.set(normalizeUnitNum(u.unitNumber), u));
    $('floorMapStatus').textContent = data.notCollected
      ? `${dateStr} のデータはまだ取り込まれていません。データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日）。`
      : `${dateStr}: ${state.floorDailyUnits.size}台分のデータを反映しました${data.fromCache ? '（キャッシュ）' : ''}`;
    drawFloorCanvas();
  } catch (err) {
    if (state.activeHall?.id !== hallId || state.floorDate !== dateStr) return;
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
    const emptyMsg = state.isOwner
      ? '「レイアウト編集モード」からフロアマップ画像を読み込んでください'
      : 'このホールはまだフロアマップが登録されていません（マイホールへコピーすると編集できます）';
    ctx.fillText(emptyMsg, canvas.width / 2, canvas.height / 2);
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

  // 検出範囲（スロットエリアROI）の破線表示
  if (state.isEditMode && state.detectRoi) {
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(state.detectRoi.x, state.detectRoi.y, state.detectRoi.w, state.detectRoi.h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#f43f5e';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('📐 スロット検出範囲', state.detectRoi.x + 6, state.detectRoi.y + 6);
  }

  // 4頂点クリック（円卓・変形島）の頂点マーカーとプレビュー描画
  if (state.isEditMode && state.quadPoints.length > 0) {
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    state.quadPoints.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    if (state.quadPoints.length === 4) ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    // 4点揃った時は円卓（楕円）ガイドを確定時と同一ロジックで描画
    if (state.quadPoints.length === 4) {
      const ell = computeEllipseFromQuad(state.quadPoints);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
      ctx.beginPath();
      ctx.ellipse(ell.cx, ell.cy, ell.rx, ell.ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    state.quadPoints.forEach((pt, idx) => {
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), pt.x, pt.y);
    });
  }

  // ドラッグ中の矩形プレビュー
  if (state.dragRect) {
    ctx.strokeStyle = state.editTool === 'roi' ? '#f43f5e' : '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(state.dragRect.x, state.dragRect.y, state.dragRect.w, state.dragRect.h);
    ctx.setLineDash([]);
  }
}

/**
 * みんレポから最新日の全台データ＋機種別連続台番ブロックを事前取得する
 */
async function fetchLayoutSeed(silent = false) {
  if (!state.activeHall) return null;
  const hallId = state.activeHall.id;
  if (!silent) $('floorMapStatus').textContent = '📥 みんレポから最新日の全台データ・機種ブロックを取得中...';
  try {
    const seed = await api(`/api/halls/${hallId}/layout-seed`);
    if (state.activeHall?.id !== hallId) return null;
    state.layoutSeed = seed;
    populateSeedBlockSelects();

    // 最新日の出玉データもヒートマップへ即時反映
    if (seed.date && Array.isArray(seed.units) && seed.units.length > 0) {
      state.floorDate = seed.date;
      $('floorDateInput').value = seed.date;
      state.floorDailyUnits = new Map();
      seed.units.forEach(u => state.floorDailyUnits.set(normalizeUnitNum(u.unitNumber), u));
      drawFloorCanvas();
    }
    if (!silent) {
      $('floorMapStatus').textContent = `📥 ${seed.date || '最新'}: 全${seed.totalUnits}台・${(seed.blocks || []).length}個の機種ブロックを取得しました。`;
    }
    return seed;
  } catch (err) {
    if (!silent) $('floorMapStatus').textContent = `⚠️ 全台データ取得エラー: ${err.message}`;
    return null;
  }
}

function populateSeedBlockSelects() {
  const blocks = state.layoutSeed?.blocks || [];
  const optionsHtml = `<option value="">-- 手動で台番・台数を指定 --</option>` +
    blocks.map(b =>
      `<option value="${escapeHtml(b.id)}">${escapeHtml(b.canonicalName)} (${b.count}台: #${escapeHtml(b.startUnit)}〜#${escapeHtml(b.endUnit)})</option>`
    ).join('');

  if ($('islandSeedBlock')) $('islandSeedBlock').innerHTML = optionsHtml;
  if ($('quadSeedBlock')) $('quadSeedBlock').innerHTML = optionsHtml;
}

/**
 * 4頂点から円卓（楕円）の中心・半径を算出する共通ヘルパー（プレビューと確定で完全一致させる）
 */
function computeEllipseFromQuad(pts) {
  const xs = pts.map(p => p.x);
  const ys = pts.map(p => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    rx: Math.max(20, (maxX - minX) / 2),
    ry: Math.max(20, (maxY - minY) / 2)
  };
}

/**
 * 【全面刷新】3×3平滑化＋枠線（エッジ）ベースの矩形島検出 ＋ 通路除外 ＋ みんレポ実台数・実台番の厳密自動配分
 */
async function autoDetectIslandsFromImage() {
  if (!state.isOwner) return;
  if (!state.floorImageObj) {
    alert('先にフロアマップ画像を読み込んでください。');
    return;
  }
  if (state.floorMap.slots.length > 0) {
    if (!confirm('現在の配置枠を上書きして「全データ取得＆自動検出」を実行しますか？（「元に戻す」で復元可能です）')) {
      return;
    }
  }

  const targetHallId = state.activeHall?.id;
  const detectBtn = $('autoDetectBtn');
  detectBtn.disabled = true;

  try {
    // 1. 新規生成時は先にみんレポから全データ（実台数・機種別台番）を取得
    let seed = state.layoutSeed;
    if (!seed || !seed.units || seed.units.length === 0) {
      seed = await fetchLayoutSeed(false);
    }
    if (state.activeHall?.id !== targetHallId || !state.floorImageObj) return;

    const edgeSensitivity = Number($('detectThreshold').value) || 28;
    const img = state.floorImageObj;
    const hasCustomRoi = Boolean(state.detectRoi);

    const roi = state.detectRoi || {
      x: Math.round(img.width * 0.06),
      y: Math.round(img.height * 0.16),
      w: Math.round(img.width * 0.88),
      h: Math.round(img.height * 0.72)
    };

    const scale = Math.min(1, 640 / img.width);
    const sw = Math.max(10, Math.round(roi.w * scale));
    const sh = Math.max(10, Math.round(roi.h * scale));

    const off = document.createElement('canvas');
    off.width = sw;
    off.height = sh;
    const octx = off.getContext('2d');
    octx.drawImage(img, roi.x, roi.y, roi.w, roi.h, 0, 0, sw, sh);

    const data = octx.getImageData(0, 0, sw, sh).data;
    const rawLum = new Float32Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      rawLum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    }

    // 島内部の細い機種名文字エッジを抑えるため3×3ボックス平滑化を適用（外周1pxは元輝度を保持して偽エッジを防止）
    const lum = new Float32Array(rawLum);
    for (let y = 1; y < sh - 1; y++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = y * sw + x;
        lum[idx] = (
          rawLum[idx - sw - 1] + rawLum[idx - sw] + rawLum[idx - sw + 1] +
          rawLum[idx - 1] + rawLum[idx] + rawLum[idx + 1] +
          rawLum[idx + sw - 1] + rawLum[idx + sw] + rawLum[idx + sw + 1]
        ) / 9;
      }
    }

    // Step A: エッジ（枠線）マスク構築
    const edge = new Uint8Array(sw * sh);
    for (let y = 1; y < sh - 1; y++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = y * sw + x;
        const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
        const gy = Math.abs(lum[idx + sw] - lum[idx - sw]);
        const p0 = idx * 4;
        const pr = (idx + 1) * 4;
        const pb = (idx + sw) * 4;
        const cGrad = Math.max(
          Math.abs(data[p0] - data[pr]) + Math.abs(data[p0 + 1] - data[pr + 1]) + Math.abs(data[p0 + 2] - data[pr + 2]),
          Math.abs(data[p0] - data[pb]) + Math.abs(data[p0 + 1] - data[pb + 1]) + Math.abs(data[p0 + 2] - data[pb + 2])
        ) / 3;
        if (gx >= edgeSensitivity || gy >= edgeSensitivity || cGrad >= edgeSensitivity * 1.15) {
          edge[idx] = 1;
        }
      }
    }

    // 枠線の1px途切れを閉じる微小クロージング
    const wall = new Uint8Array(edge);
    for (let y = 1; y < sh - 1; y++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = y * sw + x;
        if (wall[idx]) continue;
        if ((edge[idx - 1] && edge[idx + 1]) || (edge[idx - sw] && edge[idx + sw])) {
          wall[idx] = 1;
        }
      }
    }

    // Step B: 枠線に囲まれた内側の連結領域をDFS抽出（ROI指定時は端・サイズ制限を緩和）
    const visited = new Uint8Array(sw * sh);
    const rawBoxes = [];
    const minW = Math.max(14, Math.round(26 * scale));
    const minH = Math.max(10, Math.round(14 * scale));
    const maxW = Math.round(sw * (hasCustomRoi ? 0.92 : 0.58));
    const maxH = Math.round(sh * (hasCustomRoi ? 0.85 : 0.38));

    for (let y = 2; y < sh - 2; y++) {
      for (let x = 2; x < sw - 2; x++) {
        const idx = y * sw + x;
        if (wall[idx] || visited[idx]) continue;

        let minX = x, maxX = x, minY = y, maxY = y, count = 0;
        let touchL = false, touchR = false, touchT = false, touchB = false;
        const stack = [idx];
        visited[idx] = 1;

        while (stack.length > 0) {
          const cur = stack.pop();
          const cx = cur % sw;
          const cy = (cur - cx) / sw;
          count++;
          if (cx <= 1) touchL = true;
          if (cx >= sw - 2) touchR = true;
          if (cy <= 1) touchT = true;
          if (cy >= sh - 2) touchB = true;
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
            if (n >= 0 && !wall[n] && !visited[n]) {
              visited[n] = 1;
              stack.push(n);
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const borderCount = (touchL ? 1 : 0) + (touchR ? 1 : 0) + (touchT ? 1 : 0) + (touchB ? 1 : 0);
        // ROI未指定時は外周接触領域（背景・外周通路）を除外、ROI指定時は2辺以上に接する大通路のみ除外
        if (!hasCustomRoi && borderCount >= 1) continue;
        if (hasCustomRoi && borderCount >= 2 && (bw > sw * 0.65 || bh > sh * 0.65)) continue;

        if (bw < minW || bh < minH || bw > maxW || bh > maxH) continue;

        // 島内文字ノイズを考慮しつつ、曲がりくねった通路を除外する矩形度判定
        const fillRatio = count / (bw * bh);
        if (fillRatio < 0.45) continue;

        rawBoxes.push({
          x: Math.round(roi.x + minX / scale),
          y: Math.round(roi.y + minY / scale),
          w: Math.round(bw / scale),
          h: Math.round(bh / scale),
          area: (bw / scale) * (bh / scale)
        });
      }
    }

    // Step C: 他ボックスに内包される小ボックスを除去
    const boxes = rawBoxes.filter((a, i) => {
      return !rawBoxes.some((b, j) =>
        i !== j &&
        b.area > a.area &&
        a.x >= b.x - 2 && a.y >= b.y - 2 &&
        a.x + a.w <= b.x + b.w + 2 && a.y + a.h <= b.y + b.h + 2
      );
    });

    if (boxes.length === 0) {
      alert('島ボックスを自動検出できませんでした。「枠線感度」スライダーを下げるか、「📐 スロット検出範囲」でスロットエリアを囲んで再試行してください。');
      return;
    }

    // Y座標を24pxバケット化して推移律を満たす安定ソート
    boxes.sort((a, b) => {
      const ba = Math.floor(a.y / 24);
      const bb = Math.floor(b.y / 24);
      return ba !== bb ? ba - bb : a.x - b.x;
    });

    // Step D: みんレポ実台数・実台番リストと面積比で厳密配分（最大剰余法）
    const realUnitNumbers = (seed?.units || []).map(u => String(u.unitNumber));
    const totalTargetUnits = realUnitNumbers.length;
    const totalArea = boxes.reduce((acc, b) => acc + b.area, 0) || 1;

    let allocatedCounts;
    if (totalTargetUnits > 0) {
      const exactQuotas = boxes.map(b => (b.area / totalArea) * totalTargetUnits);
      allocatedCounts = exactQuotas.map(q => Math.floor(q));
      let remainder = totalTargetUnits - allocatedCounts.reduce((a, b) => a + b, 0);
      const fracOrder = exactQuotas
        .map((q, i) => ({ i, frac: q - Math.floor(q) }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < remainder && k < fracOrder.length; k++) {
        allocatedCounts[fracOrder[k].i]++;
      }
    } else {
      const baseSize = Math.max(20, Math.round(img.width / 34));
      allocatedCounts = boxes.map(box => Math.max(1, Math.round(Math.max(box.w, box.h) / baseSize)));
    }

    const generated = [];
    let unitIdx = 0;
    let islandSeq = 1;

    pushUndoSnapshot();
    for (let bi = 0; bi < boxes.length; bi++) {
      const box = boxes[bi];
      const count = allocatedCounts[bi];
      if (count <= 0) continue;

      const islandId = `auto_${Date.now()}_${islandSeq++}`;
      const aspect = box.w / Math.max(1, box.h);

      // 横長両面島が1行で潰れないよう、幅あたり台幅・島高さも考慮して2行化判定
      let rows = 1;
      let cols = count;
      if (aspect < 0.75) {
        rows = count;
        cols = 1;
      } else if (count >= 6 && (aspect < 1.8 || (box.w / count < 16 && box.h >= 28))) {
        rows = 2;
        cols = Math.ceil(count / 2);
      }

      const cellW = box.w / cols;
      const cellH = box.h / rows;
      let placedInIsland = 0;

      for (let r = 0; r < rows && placedInIsland < count; r++) {
        for (let c = 0; c < cols && placedInIsland < count; c++) {
          const unitNumber = totalTargetUnits > 0 ? realUnitNumbers[unitIdx] : String(unitIdx + 1);
          if (!unitNumber) break;
          unitIdx++;
          placedInIsland++;
          generated.push({
            unitNumber,
            x: Math.round(box.x + c * cellW),
            y: Math.round(box.y + r * cellH),
            w: Math.max(10, Math.round(cellW - 1)),
            h: Math.max(10, Math.round(cellH - 1)),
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
    const seedMsg = totalTargetUnits > 0 ? `（みんレポ実データ ${totalTargetUnits}台に合わせて自動調整）` : '';
    $('floorMapStatus').textContent = `✨ 通路を除外して ${boxes.length}島・計${generated.length}台を検出しました${seedMsg}。島をクリックすると右パネルから機種ブロックを一発割当できます。`;
  } finally {
    detectBtn.disabled = false;
  }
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
  state.quadPoints = [];
  document.querySelectorAll('.tool-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  const hints = {
    add: '💡 【島・台を追加】画像上をドラッグして島（長方形・L字・コの字・1台）を配置できます。',
    quad: '💡 【4点円卓・変形島】4つの頂点を「左上→右上→右下→左下」の時計回り順でクリックしてください（右クリックで1点取り消し）。',
    roi: '💡 【スロット検出範囲】スロットエリアだけをドラッグで囲んでから「✨ 全データ取得＆自動検出」を押すと、パチンコ側を除外して高精度に検出します。',
    move: '💡 【移動・リサイズ】台枠をドラッグで移動、右下の水色ハンドルをドラッグでサイズ変更。「島ごと一括移動」ONで同じ島をまとめて動かせます。',
    swap: '💡 【台の入れ替え】入れ替えたい1台目をクリック → 2台目をクリックすると、2台の台番を即座に入れ替えます。',
    delete: '💡 【クリックで削除】不要な台枠をクリックするだけで削除できます。'
  };
  $('editorHintText').textContent = hints[tool] || '';
  const canvas = $('floorCanvas');
  canvas.style.cursor = tool === 'move' ? 'move' : ((tool === 'add' || tool === 'roi' || tool === 'quad') ? 'crosshair' : 'pointer');
  drawFloorCanvas();
}

function renderSlotEditPanel(idx) {
  const panel = $('slotDetailPanel');
  const slot = state.floorMap.slots[idx];
  if (!slot) {
    panel.innerHTML = '<h3>台の詳細・編集</h3><p class="muted">台枠をクリックすると編集できます。</p>';
    return;
  }

  const blocks = state.layoutSeed?.blocks || [];
  const islandAssignHtml = slot.islandId ? (
    blocks.length > 0 ? `
      <div style="border-top:1px solid var(--border); padding-top:8px; margin-top:4px;">
        <label>🎰 この島全体へ機種ブロックを一発割当
          <select id="assignIslandBlockSelect">
            <option value="">-- 機種ブロックを選択 --</option>
            ${blocks.map(b => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.canonicalName)} (${b.count}台: #${escapeHtml(b.startUnit)}〜#${escapeHtml(b.endUnit)})</option>`).join('')}
          </select>
        </label>
        <button type="button" id="applyIslandBlockBtn" class="btn btn-sm btn-warning" style="margin-top:6px; width:100%;">この島へ機種台数・実台番を反映</button>
      </div>
    ` : `
      <p class="muted" style="border-top:1px solid var(--border); padding-top:8px; margin:4px 0 0; font-size:0.78rem;">
        💡 「📥 最新全台データ取得」を押すと、この島へ機種別実台番を一発割当できます。
      </p>
    `
  ) : '';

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
      ${islandAssignHtml}
    </div>
  `;

  if ($('applyIslandBlockBtn')) {
    $('applyIslandBlockBtn').addEventListener('click', () => {
      if (!state.isOwner) return;
      const blockId = $('assignIslandBlockSelect').value;
      const block = blocks.find(b => b.id === blockId);
      if (!block) return;

      const group = state.floorMap.slots.filter(s => s.islandId === slot.islandId);
      if (group.length === 0) return;

      // 円卓・4点変形島（quad_）は形状を壊さず台番のみを流し込む
      if (String(slot.islandId).startsWith('quad_')) {
        pushUndoSnapshot();
        for (let i = 0; i < group.length; i++) {
          if (block.unitNumbers[i]) group[i].unitNumber = block.unitNumbers[i];
        }
        state.isFloorDirty = true;
        drawFloorCanvas();
        renderSlotEditPanel(idx);
        $('floorMapStatus').textContent = `🎰 円卓/変形島の形状を維持したまま「${block.canonicalName}」の台番を割当てました。`;
        return;
      }

      const minX = Math.min(...group.map(s => s.x));
      const minY = Math.min(...group.map(s => s.y));
      const maxX = Math.max(...group.map(s => s.x + s.w));
      const maxY = Math.max(...group.map(s => s.y + s.h));
      const bw = Math.max(20, maxX - minX);
      const bh = Math.max(20, maxY - minY);
      const aspect = bw / bh;
      const count = block.unitNumbers.length;

      let rows = 1;
      let cols = count;
      if (aspect < 0.75) {
        rows = count;
        cols = 1;
      } else if (count >= 6 && (aspect < 1.8 || (bw / count < 16 && bh >= 28))) {
        rows = 2;
        cols = Math.ceil(count / 2);
      }

      pushUndoSnapshot();
      state.floorMap.slots = state.floorMap.slots.filter(s => s.islandId !== slot.islandId);
      const cellW = bw / cols;
      const cellH = bh / rows;
      let uIdx = 0;
      for (let r = 0; r < rows && uIdx < count; r++) {
        for (let c = 0; c < cols && uIdx < count; c++) {
          state.floorMap.slots.push({
            unitNumber: block.unitNumbers[uIdx++],
            x: Math.round(minX + c * cellW),
            y: Math.round(minY + r * cellH),
            w: Math.max(10, Math.round(cellW - 1)),
            h: Math.max(10, Math.round(cellH - 1)),
            islandId: slot.islandId
          });
        }
      }
      state.selectedSlotIdx = -1;
      state.isFloorDirty = true;
      drawFloorCanvas();
      renderSlotEditPanel(-1);
      $('floorMapStatus').textContent = `🎰 島を「${block.canonicalName}」(${count}台: #${block.startUnit}〜#${block.endUnit}) に再分割しました！`;
    });
  }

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
    const val = e.target.value;
    $('daysFieldWrap').classList.toggle('hidden', val !== 'consecutive');
    $('startDateFieldWrap').classList.toggle('hidden', val !== 'date' && val !== 'range');
    $('endDateFieldWrap').classList.toggle('hidden', val !== 'range');
    if (val === 'consecutive') $('sortBySelect').value = 'consecutive';
    else $('sortBySelect').value = 'totalDiff';
  });

  // 他メンバーのホールを自分のマイホールへコピー
  $('cloneActiveHallBtn').addEventListener('click', async () => {
    if (!state.activeHall) return;
    try {
      const { hall } = await api(`/api/halls/${state.activeHall.id}/clone`, { method: 'POST' });
      alert(`「${hall.hall_name}」をマイホールへコピーしました！（フロアマップも引き継がれます）`);
      state.activeHall = hall;
      await loadHalls();
    } catch (err) {
      alert(`コピーエラー: ${err.message}`);
    }
  });

  // 指定期間データの一括収集（フロアマップ・カレンダー画面）
  $('collectRangeBtn').addEventListener('click', async () => {
    if (!state.activeHall) return;
    const startDate = $('collectStartDate').value;
    const endDate = $('collectEndDate').value || startDate;
    if (!startDate) {
      alert('収集する開始日を選択してください。');
      return;
    }
    if (startDate > endDate) {
      alert('開始日は終了日以前の日付を指定してください。');
      return;
    }
    const diffDays = Math.round((new Date(endDate) - new Date(startDate)) / (24 * 60 * 60 * 1000)) + 1;
    if (diffDays > 14) {
      if (!confirm(`指定期間は ${diffDays} 日間ですが、1回あたり最新14日分まで収集します。続行しますか？`)) {
        return;
      }
    }

    const hallId = state.activeHall.id;
    const btn = $('collectRangeBtn');
    btn.disabled = true;
    $('collectRangeStatus').textContent = `${startDate}〜${endDate} のデータを収集中...`;
    try {
      const res = await api(`/api/halls/${hallId}/collect`, {
        method: 'POST',
        body: JSON.stringify({ startDate, endDate })
      });
      if (state.activeHall?.id !== hallId) return;
      const truncNote = res.truncated ? `（全${res.totalMatchedInRange}件中・最新14日分）` : '';
      if (res.cacheOnly) {
        $('collectRangeStatus').textContent = res.matchedCount > 0
          ? `✅ 取り込み済みの ${res.matchedCount}日分を読み込みました${truncNote}（データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日））`
          : `この期間のデータはまだ取り込まれていません。データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日）。`;
      } else {
        $('collectRangeStatus').textContent = `✅ ${res.matchedCount}日分を収集完了${truncNote}（新規:${res.fetchedNewCount} / キャッシュ:${res.cachedCount}）`;
      }
      await loadAvailableDates(hallId);
      if (res.dates?.[0]?.date) {
        $('floorDateInput').value = res.dates[0].date;
        await loadDailyDataForFloor(res.dates[0].date);
      }
    } catch (err) {
      if (state.activeHall?.id === hallId) {
        $('collectRangeStatus').textContent = `❌ ${err.message}`;
      }
    } finally {
      btn.disabled = false;
    }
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
    state.quadPoints = [];
    state.dragAction = null;
    state.dragStart = null;
    state.dragRect = null;
    $('islandModal').classList.add('hidden');
    $('quadModal').classList.add('hidden');
    $('viewModeBtn').className = 'btn btn-sm btn-primary';
    $('editModeBtn').className = 'btn btn-sm btn-secondary';
    $('floorEditorTools').classList.add('hidden');
    $('floorCanvas').style.cursor = 'pointer';
    $('slotDetailPanel').innerHTML = '<h3>台の詳細</h3><p class="muted">フロアマップ上の台枠をクリックすると、選択日の機種名・差枚・BB/RB・小役逆算・設定判別が表示されます。</p>';
    drawFloorCanvas();
  });

  $('editModeBtn').addEventListener('click', () => {
    if (!state.isOwner) return;
    state.isEditMode = true;
    $('editModeBtn').className = 'btn btn-sm btn-primary';
    $('viewModeBtn').className = 'btn btn-sm btn-secondary';
    $('floorEditorTools').classList.remove('hidden');
    setEditTool(state.editTool);
    drawFloorCanvas();
  });

  $('detectThreshold').addEventListener('input', (e) => {
    if ($('detectThresholdVal')) {
      $('detectThresholdVal').textContent = `${e.target.value} (低=敏感)`;
    }
  });

  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', () => setEditTool(btn.dataset.tool));
  });

  $('undoFloorBtn').addEventListener('click', undoFloorEdit);
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const modalOpen = !$('islandModal').classList.contains('hidden') || !$('quadModal').classList.contains('hidden');
    if (modalOpen) return;
    if (state.isEditMode && state.isOwner && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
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

  // 画像アップロード（最大幅1200pxに圧縮・同一ファイル再選択対応・レース対策）
  $('floorImageInput').addEventListener('change', (e) => {
    if (!state.isOwner) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const targetHallId = state.activeHall?.id;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        if (state.activeHall?.id !== targetHallId) return;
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
        loadFloorImageObject(compressed, targetHallId);
        $('floorMapStatus').textContent = '画像を読み込みました。「✨ 全データ取得＆自動検出」またはドラッグで配置してください。';
      };
      img.onerror = () => alert('画像の読み込みに失敗しました。');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  $('fetchSeedBtn').addEventListener('click', () => fetchLayoutSeed(false));
  $('autoDetectBtn').addEventListener('click', autoDetectIslandsFromImage);

  // モーダル内の機種ブロック選択 → 開始台番・台数を自動セット、手動変更時はブロック選択を解除
  $('islandSeedBlock').addEventListener('change', (e) => {
    const b = (state.layoutSeed?.blocks || []).find(x => x.id === e.target.value);
    if (!b) return;
    $('islandStartUnit').value = parseInt(b.startUnit, 10) || 1;
    $('islandCols').value = Math.min(50, b.count);
    $('islandRows').value = 1;
  });
  $('islandStartUnit').addEventListener('input', () => { $('islandSeedBlock').value = ''; });

  $('quadSeedBlock').addEventListener('change', (e) => {
    const b = (state.layoutSeed?.blocks || []).find(x => x.id === e.target.value);
    if (!b) return;
    $('quadStartUnit').value = parseInt(b.startUnit, 10) || 1;
    $('quadCount').value = Math.min(60, Math.max(2, b.count));
    $('quadCols').value = Math.min(30, b.count);
    $('quadRows').value = 1;
  });
  $('quadStartUnit').addEventListener('input', () => { $('quadSeedBlock').value = ''; });

  $('quadMode').addEventListener('change', (e) => {
    const isCircle = e.target.value === 'circle';
    $('quadCountWrap').classList.toggle('hidden', !isCircle);
    $('quadGridWrap').classList.toggle('hidden', isCircle);
  });
  $('clearSlotsBtn').addEventListener('click', () => {
    if (!state.isOwner) return;
    if (!confirm('配置済みの台枠をすべてクリアしますか？')) return;
    pushUndoSnapshot();
    state.floorMap.slots = [];
    state.selectedSlotIdx = -1;
    state.swapSourceIdx = -1;
    state.isFloorDirty = true;
    drawFloorCanvas();
  });

  $('saveFloorMapBtn').addEventListener('click', async () => {
    if (!state.activeHall || !state.isOwner) return;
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

  // 4点円卓ツールでの右クリック＝直前頂点の1点取り消し
  canvas.addEventListener('contextmenu', (evt) => {
    if (state.isEditMode && state.isOwner && state.editTool === 'quad' && state.quadPoints.length > 0) {
      evt.preventDefault();
      state.quadPoints.pop();
      drawFloorCanvas();
      $('floorMapStatus').textContent = `🔵 頂点を1点取り消しました（現在 ${state.quadPoints.length}/4 点）。`;
    }
  });

  canvas.addEventListener('pointerdown', (evt) => {
    // 左クリック（またはタッチ）以外を無視し右クリック誤動作を防止
    if (evt.button !== 0) return;
    const pos = getCanvasPos(evt);
    const hitIdx = findHitIndex(pos);

    if (!state.isEditMode || !state.isOwner) {
      if (hitIdx !== -1) renderSlotDetail(state.floorMap.slots[hitIdx]);
      return;
    }

    // 4点円卓・変形島ツール（頂点を1〜4までクリック）
    if (state.editTool === 'quad') {
      if (state.quadPoints.length >= 4) return;
      state.quadPoints.push({ x: Math.round(pos.x), y: Math.round(pos.y) });
      drawFloorCanvas();
      if (state.quadPoints.length < 4) {
        $('floorMapStatus').textContent = `🔵 頂点 ${state.quadPoints.length}/4 を指定しました（残り ${4 - state.quadPoints.length} 点・右クリックで戻す）。`;
      } else {
        $('quadSeedBlock').value = '';
        $('floorMapStatus').textContent = '🔵 4頂点が揃いました。配置設定を入力してください。';
        $('quadModal').classList.remove('hidden');
      }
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
    const isRectDrag = (state.editTool === 'add' || state.editTool === 'roi') && state.dragStart;
    if (!state.dragAction && !isRectDrag) return;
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

    if ((state.editTool === 'add' || state.editTool === 'roi') && state.dragStart) {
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

    if (state.editTool === 'roi' && state.dragStart) {
      const rect = state.dragRect;
      state.dragStart = null;
      state.dragRect = null;
      if (rect && rect.w >= 40 && rect.h >= 40) {
        const maxW = state.floorImageObj ? state.floorImageObj.width : canvas.width;
        const maxH = state.floorImageObj ? state.floorImageObj.height : canvas.height;
        const x1 = Math.max(0, Math.min(Math.max(0, maxW - 20), Math.round(rect.x)));
        const y1 = Math.max(0, Math.min(Math.max(0, maxH - 20), Math.round(rect.y)));
        const x2 = Math.min(maxW, Math.max(x1 + 20, Math.round(rect.x + rect.w)));
        const y2 = Math.min(maxH, Math.max(y1 + 20, Math.round(rect.y + rect.h)));
        state.detectRoi = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        $('floorMapStatus').textContent = `📐 スロット検出範囲を設定しました（${state.detectRoi.w}×${state.detectRoi.h}）。「✨ 全データ取得＆自動検出」を押してください。`;
      } else {
        state.detectRoi = null;
        $('floorMapStatus').textContent = '📐 スロット検出範囲の指定を解除しました（フロア全体を対象にします）。';
      }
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
    $('islandSeedBlock').value = '';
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
    if (!state.isOwner || !r) return;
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
    const selectedBlock = (state.layoutSeed?.blocks || []).find(b => b.id === $('islandSeedBlock').value);
    let num = startNum;

    for (let i = 0; i < coords.length; i++) {
      const pt = coords[i];
      const unitNumber = (selectedBlock && selectedBlock.unitNumbers[i])
        ? selectedBlock.unitNumbers[i]
        : String(num++);
      state.floorMap.slots.push({
        unitNumber,
        x: Math.round(r.x + pt.col * cellW),
        y: Math.round(r.y + pt.row * cellH),
        w: Math.max(12, Math.round(cellW - 1)),
        h: Math.max(12, Math.round(cellH - 1)),
        islandId
      });
    }

    state.pendingIslandRect = null;
    state.isFloorDirty = true;
    $('islandModal').classList.add('hidden');
    drawFloorCanvas();
    $('floorMapStatus').textContent = `➕ ${coords.length}台を配置しました（形状: ${shape}）。`;
  });

  // 4頂点（円卓・変形島）配置モーダルのキャンセル＆確定
  $('cancelQuadBtn').addEventListener('click', () => {
    state.quadPoints = [];
    $('quadSeedBlock').value = '';
    $('quadModal').classList.add('hidden');
    $('floorMapStatus').textContent = '🔵 4頂点配置をキャンセルしました。';
    drawFloorCanvas();
  });

  $('confirmQuadBtn').addEventListener('click', () => {
    if (!state.isOwner || state.quadPoints.length !== 4) return;
    const pts = state.quadPoints;
    const mode = $('quadMode').value;
    const startNum = Math.max(1, parseInt($('quadStartUnit').value, 10) || 1);
    const direction = $('quadDirection').value;
    const selectedBlock = (state.layoutSeed?.blocks || []).find(b => b.id === $('quadSeedBlock').value);

    pushUndoSnapshot();
    const islandId = `quad_${Date.now()}`;
    let placedCount = 0;

    if (mode === 'circle') {
      // プレビューと同一の computeEllipseFromQuad を使用して楕円外周へ配置
      const count = Math.min(60, Math.max(2, parseInt($('quadCount').value, 10) || 10));
      const { cx, cy, rx, ry } = computeEllipseFromQuad(pts);

      // 最初のクリック点（pts[0]）の角度を開始位置とする
      const startAngle = Math.atan2((pts[0].y - cy) / ry, (pts[0].x - cx) / rx);
      const dirSign = direction === 'ccw' ? -1 : 1;

      // 周囲長から重なりにくい台枠サイズを自動算出
      const approxCircumference = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
      const slotSize = Math.max(18, Math.min(42, Math.floor((approxCircumference / count) * 0.78)));

      let num = startNum;
      for (let i = 0; i < count; i++) {
        const theta = startAngle + dirSign * (2 * Math.PI * i / count);
        const px = cx + rx * Math.cos(theta);
        const py = cy + ry * Math.sin(theta);
        const unitNumber = (selectedBlock && selectedBlock.unitNumbers[i])
          ? selectedBlock.unitNumbers[i]
          : String(num++);
        state.floorMap.slots.push({
          unitNumber,
          x: Math.round(px - slotSize / 2),
          y: Math.round(py - slotSize / 2),
          w: slotSize,
          h: slotSize,
          islandId
        });
        placedCount++;
      }
    } else {
      // 4頂点（P0:左上, P1:右上, P2:右下, P3:左下）の双線形補間で斜め・台形島グリッド配置
      const cols = Math.min(30, Math.max(1, parseInt($('quadCols').value, 10) || 5));
      const rows = Math.min(15, Math.max(1, parseInt($('quadRows').value, 10) || 2));
      const [p0, p1, p2, p3] = pts;

      const avgW = (Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p3.x, p2.y - p3.y)) / 2;
      const avgH = (Math.hypot(p3.x - p0.x, p3.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y)) / 2;
      const cellW = Math.max(14, Math.round(avgW / cols - 2));
      const cellH = Math.max(14, Math.round(avgH / rows - 2));

      let num = startNum;
      let idx = 0;
      for (let r = 0; r < rows; r++) {
        const v = (r + 0.5) / rows;
        for (let c = 0; c < cols; c++) {
          const colIdx = direction === 'ccw' ? (cols - 1 - c) : c;
          const u = (colIdx + 0.5) / cols;
          // 双線形補間: (1-u)(1-v)P0 + u(1-v)P1 + uvP2 + (1-u)vP3
          const px = (1 - u) * (1 - v) * p0.x + u * (1 - v) * p1.x + u * v * p2.x + (1 - u) * v * p3.x;
          const py = (1 - u) * (1 - v) * p0.y + u * (1 - v) * p1.y + u * v * p2.y + (1 - u) * v * p3.y;
          const unitNumber = (selectedBlock && selectedBlock.unitNumbers[idx])
            ? selectedBlock.unitNumbers[idx]
            : String(num++);
          idx++;
          state.floorMap.slots.push({
            unitNumber,
            x: Math.round(px - cellW / 2),
            y: Math.round(py - cellH / 2),
            w: cellW,
            h: cellH,
            islandId
          });
          placedCount++;
        }
      }
    }

    state.quadPoints = [];
    state.isFloorDirty = true;
    $('quadSeedBlock').value = '';
    $('quadModal').classList.add('hidden');
    drawFloorCanvas();
    $('floorMapStatus').textContent = `🔵 4頂点（${mode === 'circle' ? '円卓' : '変形四角形'}）で ${placedCount}台を配置しました！`;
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

init().catch(err => {
  console.error('[Init Error]', err);
  $('authArea').innerHTML = `<span style="color:#f87171">初期化エラー: ${escapeHtml(err.message)}</span>`;
  $('loginView').classList.remove('hidden');
});
