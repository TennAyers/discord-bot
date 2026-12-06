// フロントエンド状態管理（フロアマップは floor.js の Floor が持つ）
const state = {
  user: null,
  halls: [],
  sharedHalls: [],
  activeHall: null,
  isOwner: true,
  machines: { juggler: [], hanahana: [] }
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
    loadLinkStatus();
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

  for (const [key, label] of [['smart', '🎰 スマスロ'], ['normal', '🎯 その他（Aタイプ・技術介入）']]) {
    if (!data[key]?.length) continue;
    const group = document.createElement('optgroup');
    group.label = label;
    data[key].forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      group.appendChild(opt);
    });
    sel.appendChild(group);
  }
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
    document.body.classList.add('sidebar-open');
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
      // 開いているホールそのものを消したときだけ、未保存の配置は捨ててよい
      if (window.Floor && state.activeHall?.id === hall.id) Floor.dirty = false;
      await loadHalls();
    });
    container.appendChild(div);
  });
}


// 前日データの即時取得: Render に依頼を記録 → Oracle が 1 分以内に取りに行く。取り込まれるまで様子を見る
function jstYesterday() {
  return new Date(Date.now() + 9 * 3600e3 - 24 * 3600e3).toISOString().slice(0, 10);
}

async function fetchYesterdayNow() {
  const hall = state.activeHall;
  if (!hall) return;
  const btn = $('fetchYesterdayBtn');
  const status = $('fetchYesterdayStatus');
  const date = jstYesterday();
  const show = (text) => { if (state.activeHall?.id === hall.id) status.textContent = text; };
  btn.disabled = true;
  try {
    const r = await api('/api/collector/request', { method: 'POST' });
    show(`⏳ ${r.already ? '依頼済みです。' : '取得を依頼しました。'}取り込みを待っています…（数分かかります）`);
    for (let i = 0; i < 40; i++) {
      await new Promise(res => setTimeout(res, 15000));
      const d = await api(`/api/halls/${hall.id}/daily?date=${date}`).catch(() => null);
      if (d && !d.notCollected && d.units?.length) {
        show(`✅ ${date} の ${d.units.length}台が取り込まれました`);
        return;
      }
    }
    show(`⚠️ ${date} の分はまだ取り込まれていません（みんレポにまだ載っていない可能性があります）`);
  } catch (err) {
    show(`⚠️ ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

// ---------------- デスクトップ版との連携キー ----------------
async function loadLinkStatus() {
  try {
    const st = await api('/api/desktop-link');
    const fmt = (s) => s ? new Date(s).toLocaleString('ja-JP') : '-';
    $('linkStatus').textContent = st.active
      ? `連携中（発行 ${fmt(st.createdAt)} / 最後に受け取り ${fmt(st.lastUsedAt)}）`
      : '連携していません。デスクトップ版からフロアマップを送るには、連携キーを発行してください。';
    $('issueLinkKeyBtn').textContent = st.active ? 'キーを発行し直す' : '連携キーを発行';
    $('revokeLinkKeyBtn').classList.toggle('hidden', !st.active);
  } catch (err) {
    $('linkStatus').textContent = `⚠️ ${err.message}`;
  }
}

async function issueLinkKey() {
  const again = !$('revokeLinkKeyBtn').classList.contains('hidden');
  if (again && !confirm('今の連携キーは使えなくなります。発行し直しますか？')) return;
  const { key } = await api('/api/desktop-link/key', { method: 'POST' });
  $('linkKeyText').value = key;
  $('linkKeyBox').classList.remove('hidden');
  loadLinkStatus();
}

async function revokeLinkKey() {
  if (!confirm('連携キーを取り消すと、デスクトップ版からは送れなくなります。取り消しますか？')) return;
  await api('/api/desktop-link/key', { method: 'DELETE' });
  $('linkKeyBox').classList.add('hidden');
  $('linkKeyText').value = '';
  loadLinkStatus();
}

async function selectHall(hall, skipDirtyConfirm = false) {
  // 開いているのと同じホールなら、フロアマップは読み込み直さない（編集中の配置を消さないため）
  const same = state.activeHall?.id === hall.id && window.Floor && Floor.hallId === hall.id;
  if (!same && !skipDirtyConfirm && window.Floor && Floor.dirty) {
    if (!confirm('フロアマップの配置に保存していない変更があります。保存せずに別のホールへ切り替えますか？')) {
      return;
    }
  }

  state.activeHall = hall;
  state.isOwner = hall.discord_id === state.user?.discord_id;
  renderHallList();
  renderSharedHallList();
  document.body.classList.remove('sidebar-open');

  $('activeHallTitle').textContent = hall.hall_name;
  $('activeHallLink').textContent = hall.minrepo_url;
  $('activeHallLink').href = safeHttpUrl(hall.minrepo_url);
  $('fetchYesterdayStatus').textContent = '';

  // 他メンバーのホール閲覧時はバッジ＋マイホールへコピーボタンを表示（配置の編集は本人だけ）
  if (!state.isOwner) {
    $('activeHallOwnerBadge').textContent = `👤 ${hall.owner_name || 'メンバー'} さんの活動ホール（閲覧専用）`;
    $('activeHallOwnerBadge').classList.remove('hidden');
    $('cloneActiveHallBtn').classList.remove('hidden');
  } else {
    $('activeHallOwnerBadge').classList.add('hidden');
    $('cloneActiveHallBtn').classList.add('hidden');
  }

  if (same) return;
  $('analyzeResults').innerHTML = '';
  $('analyzeSummary').classList.add('hidden');
  $('analyzeStatus').textContent = '';

  if (window.Floor) Floor.loadHall(hall);
}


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

  sumBar.innerHTML = `📅 対象期間: <strong>${escapeHtml(dateText)}</strong> ｜ 該当台数: <strong>${Number(data.totalMatched) || 0}台</strong>（${data.units.length >= (Number(data.totalMatched) || 0) ? '全台' : '上位' + data.units.length + '台'}表示）`;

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
        🍇 <strong>ぶどう逆算:</strong> 適当押し ${escapeHtml(l.grape.label)}${l.grape.prob ? `（約${Number(l.grape.count)}回）` : ''}${l.grape.perfect?.prob ? ` / 完全攻略 ${escapeHtml(l.grape.perfect.label)}` : ''}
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

// ---------------- イベントバインド ----------------

function bindEvents() {
  $('fetchYesterdayBtn').addEventListener('click', fetchYesterdayNow);
  $('issueLinkKeyBtn').addEventListener('click', () => issueLinkKey().catch(err => alert(err.message)));
  $('revokeLinkKeyBtn').addEventListener('click', () => revokeLinkKey().catch(err => alert(err.message)));
  $('copyLinkKeyBtn').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('linkKeyText').value).catch(() => $('linkKeyText').select());
    $('copyLinkKeyBtn').textContent = 'コピーしました';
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
      if (btn.dataset.tab === 'floormap' && window.Floor) {
        Floor.onShow();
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

  // 自由入力時はプルダウンをリセット、プルダウン変更時は自由入力をクリアして優先順位を明確化
  $('machineFreeInput').addEventListener('input', (e) => {
    if (e.target.value.trim()) $('machineSelect').value = 'all';
  });
  $('machineSelect').addEventListener('change', (e) => {
    if (e.target.value !== 'all') $('machineFreeInput').value = '';
  });

  $('analyzeForm').addEventListener('submit', runAnalyze);


  // スマホ：ホール一覧を開く・閉じる
  $('toggleSidebarBtn').addEventListener('click', () => {
    document.body.classList.toggle('sidebar-open');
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
