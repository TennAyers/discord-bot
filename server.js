require('dotenv').config();

const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const cookieParser = require('cookie-parser');

const db = require('./db');
const { isValidMinrepoUrl, parsePositiveInt, isValidDateString } = require('./utils/urlValidator');
const { getDropdownMachines, ALL_MACHINES } = require('./data/machines');
const { fetchHallArticleList, collectHallDataByDateRange, FETCH_MODE, isCacheOnly } = require('./services/minrepoScraper');
const { analyzeHallHekomi, getAnalyzedUnitsForDate, getHallLayoutSeed } = require('./services/hallAnalyzer');
const { startDailyScheduler, getSchedulerStatus } = require('./services/dailyScheduler');
const { calcPayoutRate } = require('./services/slotCalculator');
const floorLayout = require('./services/floorLayout');
const desktopLink = require('./services/desktopLink');
const desktopData = require('./services/desktopData');
const { normalizeMinrepoUrl } = require('./utils/urlValidator');
const { client, startBot } = require('./main');

// /collect のユーザー単位レート制限（30秒クールダウン）
const collectCooldowns = new Map();
const COLLECT_COOLDOWN_MS = 30 * 1000;

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// 本番環境では SESSION_SECRET を必須化（TOKEN流用・ハードコードを禁止）
const SESSION_SECRET = process.env.SESSION_SECRET || (IS_PROD ? null : crypto.randomBytes(32).toString('hex'));
if (!SESSION_SECRET) {
    console.error('[FATAL] 本番環境では SESSION_SECRET 環境変数を必ず設定してください。');
    process.exit(1);
}

const COOKIE_BASE_OPTIONS = {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD || (process.env.APP_URL || '').startsWith('https://')
};

app.set('trust proxy', 1);
app.use(express.json({
    limit: '10mb',
    // デスクトップ版からの通信は、受け取ったままの本文で署名を確かめる
    verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/desktop/')) req.rawBody = Buffer.from(buf); }
}));
// 本文が JSON として読めないとき（外部の起こし役が送る type=wake など）は、ログを汚さず 400 を返す
app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON として読めません。' });
    next(err);
});
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'pages'), {
    etag: true,
    maxAge: 0,
    setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
}));

// ---------------- HMAC署名付きセッションCookieヘルパー ----------------

function safeEqualString(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf-8');
    const bufB = Buffer.from(b, 'utf-8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function signSession(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    return `${data}.${sig}`;
}

function verifySession(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    if (!safeEqualString(sig, expected)) return null;
    try {
        const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8'));
        if (parsed.exp && Date.now() > parsed.exp) return null;
        return parsed;
    } catch {
        return null;
    }
}

function setSessionCookie(res, user) {
    const token = signSession({
        discord_id: user.discord_id,
        username: user.username,
        avatar: user.avatar || null,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 14 // 14日間有効
    });
    res.cookie('session', token, {
        ...COOKIE_BASE_OPTIONS,
        maxAge: 1000 * 60 * 60 * 24 * 14
    });
}

function requireAuth(req, res, next) {
    const session = verifySession(req.cookies?.session);
    if (!session) {
        return res.status(401).json({ error: 'ログインが必要です。' });
    }
    req.user = session;
    next();
}

function getCallbackUrl(req) {
    if (process.env.APP_URL) {
        return `${process.env.APP_URL.replace(/\/$/, '')}/auth/discord/callback`;
    }
    return `${req.protocol}://${req.get('host')}/auth/discord/callback`;
}

// ---------------- ヘルスチェック＆スケジューラ状態 ----------------

app.get('/health', async (req, res) => {
    // collection: Oracle 側の取り込みが動いているかの目安（latestDate が前日なら正常）
    let collection = null;
    try {
        collection = await db.getCollectionStatus();
    } catch (err) {
        collection = { error: err.message };
    }
    res.json({ ok: true, postgres: db.isPostgresEnabled(), fetchMode: FETCH_MODE, collection });
});

// Oracle 側の取得（scripts/check-new-hall.sh）が毎分見る。ホールが登録されると値が変わり、すぐ取得が始まる
app.get('/api/collector/signal', (req, res) => {
    res.json({ lastHallAddedAt: db.getLastHallChangedAt(), fetchRequestedAt: db.getFetchRequestedAt() });
});

// 「前日データを今すぐ取得」: 取得そのものは Oracle が行う（Render からはみんレポが読めない）。ここでは依頼を記録するだけ
const FETCH_REQUEST_COOLDOWN_MS = 60 * 1000;
app.post('/api/collector/request', requireAuth, (req, res) => {
    const last = db.getFetchRequestedAt() || 0;
    if (Date.now() - last < FETCH_REQUEST_COOLDOWN_MS) {
        return res.json({ requestedAt: last, already: true });
    }
    res.json({ requestedAt: db.requestYesterdayFetch(), already: false });
});

app.get('/api/scheduler/status', requireAuth, (req, res) => {
    res.json(getSchedulerStatus());
});

// ---------------- 認証ルート（Discord OAuth2 + CSRF state保護） ----------------

app.get('/auth/discord', (req, res) => {
    const clientId = process.env.DISCORD_CLIENT_ID;
    if (!clientId) {
        return res.status(500).send('DISCORD_CLIENT_ID が未設定です。Renderの環境変数を確認してください。');
    }
    const stateToken = crypto.randomBytes(32).toString('hex');
    res.cookie('oauth_state', stateToken, {
        ...COOKIE_BASE_OPTIONS,
        maxAge: 1000 * 60 * 10 // 10分間有効
    });
    const redirectUri = encodeURIComponent(getCallbackUrl(req));
    const url = `https://discord.com/api/oauth2/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${redirectUri}&response_type=code&scope=identify&state=${encodeURIComponent(stateToken)}`;
    res.redirect(url);
});

app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    const returnedState = req.query.state;
    const savedState = req.cookies?.oauth_state;

    // 使い捨てstate Cookieを必ず破棄
    res.clearCookie('oauth_state', COOKIE_BASE_OPTIONS);

    if (!code || !returnedState || !savedState || !safeEqualString(String(returnedState), String(savedState))) {
        return res.redirect('/?error=invalid_state');
    }

    const clientId = process.env.DISCORD_CLIENT_ID;
    const clientSecret = process.env.DISCORD_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        return res.status(500).send('Discord OAuth2 の環境変数が不足しています。');
    }

    try {
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                grant_type: 'authorization_code',
                code: String(code),
                redirect_uri: getCallbackUrl(req)
            })
        });
        if (!tokenRes.ok) {
            const txt = await tokenRes.text();
            throw new Error(`Token交換失敗: ${txt}`);
        }
        const tokenData = await tokenRes.json();

        const userRes = await fetch('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        if (!userRes.ok) {
            throw new Error('Discordユーザー情報取得失敗');
        }
        const discordUser = await userRes.json();

        // ALLOWED_GUILD_ID が設定されている場合は指定サーバー所属メンバーのみログイン許可（Fail-Closed）
        const allowedGuildIds = String(process.env.ALLOWED_GUILD_ID || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
        if (allowedGuildIds.length > 0) {
            if (!client.isReady()) {
                return res.redirect('/?error=bot_not_ready');
            }
            let isMember = false;
            for (const gid of allowedGuildIds) {
                const guild = client.guilds.cache.get(gid);
                if (!guild) continue;
                const member = await guild.members.fetch(discordUser.id).catch(() => null);
                if (member) {
                    isMember = true;
                    break;
                }
            }
            if (!isMember) {
                return res.redirect('/?error=forbidden_guild');
            }
        }

        const savedUser = await db.upsertUser({
            discord_id: discordUser.id,
            username: discordUser.global_name || discordUser.username,
            avatar: discordUser.avatar
        });

        setSessionCookie(res, savedUser);
        res.redirect('/');
    } catch (error) {
        console.error('[OAuth Callback Error]', error);
        res.redirect('/?error=oauth_failed');
    }
});

// ローカル開発用ゲストログイン（本番環境・OAuth設定済み環境では無効）
app.post('/auth/dev-login', async (req, res) => {
    if (IS_PROD || process.env.DISCORD_CLIENT_ID) {
        return res.status(403).json({ error: '本番環境ではDiscordログインを使用してください。' });
    }
    try {
        const username = String(req.body?.username || 'ローカルテストユーザー').trim().slice(0, 50) || 'ローカルテストユーザー';
        const user = await db.upsertUser({
            discord_id: 'dev_local_user',
            username,
            avatar: null
        });
        setSessionCookie(res, user);
        res.json({ user });
    } catch (error) {
        console.error('[POST /auth/dev-login]', error);
        res.status(500).json({ error: 'ログイン処理に失敗しました。' });
    }
});

app.post('/auth/logout', (req, res) => {
    res.clearCookie('session', COOKIE_BASE_OPTIONS);
    res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
    const session = verifySession(req.cookies?.session);
    res.json({
        user: session,
        oauthConfigured: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
        devLoginEnabled: !IS_PROD && !process.env.DISCORD_CLIENT_ID,
        postgresEnabled: db.isPostgresEnabled()
    });
});

// ---------------- 機種マスターAPI ----------------

app.get('/api/machines', (req, res) => {
    const dropdown = getDropdownMachines();
    res.json({
        juggler: dropdown.juggler.map(m => ({ id: m.id, name: m.name, settingLevels: m.settingLevels })),
        hanahana: dropdown.hanahana.map(m => ({ id: m.id, name: m.name, settingLevels: m.settingLevels, payouts: m.payouts })),
        smart: dropdown.smart.map(m => ({ id: m.id, name: m.name, settingLevels: m.settingLevels })),
        normal: dropdown.normal.map(m => ({ id: m.id, name: m.name, settingLevels: m.settingLevels })),
        allCount: ALL_MACHINES.length
    });
});

// ---------------- マイホールCRUD API ----------------

app.get('/api/halls', requireAuth, async (req, res) => {
    try {
        const halls = await db.getUserHalls(req.user.discord_id);
        const sharedHalls = await db.getAllSharedHalls();
        res.json({ halls, sharedHalls });
    } catch (error) {
        console.error('[GET /api/halls]', error);
        res.status(500).json({ error: 'マイホール取得に失敗しました。' });
    }
});

// 他メンバーの活動ホールを自分のマイホールへコピーする
app.post('/api/halls/:id/clone', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const src = await db.getHallById(hallId);
        if (!src) return res.status(404).json({ error: 'コピー元のホールが見つかりません。' });
        if (!isValidMinrepoUrl(src.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const newHall = await db.addUserHall(req.user.discord_id, src.hall_name, src.minrepo_url);
        const srcMap = await db.getFloorMap(src.id);
        if (srcMap && (srcMap.image_data || (srcMap.slots_json && srcMap.slots_json.length > 0))) {
            await db.saveFloorMap(newHall.id, {
                image_data: srcMap.image_data,
                image_width: srcMap.image_width,
                image_height: srcMap.image_height,
                slots_json: srcMap.slots_json
            });
        }
        res.status(201).json({ hall: newHall });
    } catch (error) {
        console.error('[POST /api/halls/:id/clone]', error);
        res.status(500).json({ error: 'ホールのコピーに失敗しました。' });
    }
});

app.post('/api/halls', requireAuth, async (req, res) => {
    try {
        const hallName = String(req.body?.hall_name ?? '').trim();
        const minrepoUrl = String(req.body?.minrepo_url ?? '').trim();
        if (!hallName || hallName.length > 80) {
            return res.status(400).json({ error: '店舗名は1〜80文字で入力してください。' });
        }
        if (!isValidMinrepoUrl(minrepoUrl)) {
            return res.status(400).json({ error: '有効なみんレポ（min-repo.com）のURLを入力してください。' });
        }
        const hall = await db.addUserHall(req.user.discord_id, hallName, minrepoUrl);
        res.status(201).json({ hall });
    } catch (error) {
        console.error('[POST /api/halls]', error);
        res.status(500).json({ error: 'マイホール登録に失敗しました。' });
    }
});

app.put('/api/halls/:id', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hallName = String(req.body?.hall_name ?? '').trim();
        const minrepoUrl = String(req.body?.minrepo_url ?? '').trim();
        if (!hallName || hallName.length > 80) {
            return res.status(400).json({ error: '店舗名は1〜80文字で入力してください。' });
        }
        if (!isValidMinrepoUrl(minrepoUrl)) {
            return res.status(400).json({ error: '有効なみんレポ（min-repo.com）のURLを入力してください。' });
        }

        const hall = await db.updateUserHall(hallId, req.user.discord_id, hallName, minrepoUrl);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        res.json({ hall });
    } catch (error) {
        console.error('[PUT /api/halls/:id]', error);
        res.status(500).json({ error: '更新に失敗しました。' });
    }
});

app.delete('/api/halls/:id', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const deleted = await db.deleteUserHall(hallId, req.user.discord_id);
        if (!deleted) return res.status(404).json({ error: 'ホールが見つかりません。' });
        res.json({ ok: true });
    } catch (error) {
        console.error('[DELETE /api/halls/:id]', error);
        res.status(500).json({ error: '削除に失敗しました。' });
    }
});

// ---------------- みんレポ解析API ----------------

// 閲覧系APIは他メンバーの共有ホールも参照可能（書き込み・削除は本人のみ）
app.get('/api/halls/:id/articles', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const cachedDates = await db.getCachedDates(hall.minrepo_url);
        let liveArticles = [];
        try {
            liveArticles = await fetchHallArticleList(hall.minrepo_url, 60);
        } catch (err) {
            console.warn('[fetchHallArticleList fallback to cache]', err.message);
        }

        const dateSet = new Set([...liveArticles.map(a => a.date), ...cachedDates]);
        const dates = Array.from(dateSet).sort().reverse();
        res.json({ dates, cacheOnly: isCacheOnly(), articles: liveArticles.map(a => ({ date: a.date, title: a.title, url: a.url })) });
    } catch (error) {
        console.error('[GET /api/halls/:id/articles]', error);
        res.status(500).json({ error: '記事一覧の取得に失敗しました。しばらく経ってから再試行してください。' });
    }
});

app.get('/api/halls/:id/analyze', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const mode = String(req.query.mode || 'yesterday');
        const rawStart = req.query.startDate ? String(req.query.startDate).trim() : '';
        const rawEnd = req.query.endDate ? String(req.query.endDate).trim() : '';

        if (rawStart && !isValidDateString(rawStart)) {
            return res.status(400).json({ error: '開始日が無効な日付です（YYYY-MM-DD形式で実在する日付を指定してください）。' });
        }
        if (rawEnd && !isValidDateString(rawEnd)) {
            return res.status(400).json({ error: '終了日が無効な日付です（YYYY-MM-DD形式で実在する日付を指定してください）。' });
        }
        if ((mode === 'date' || mode === 'range') && !rawStart) {
            return res.status(400).json({ error: '指定日・指定期間モードでは開始日（対象日）を指定してください。' });
        }

        const startDate = rawStart || null;
        const endDate = mode === 'range' ? (rawEnd || rawStart) : (rawEnd || null);

        const result = await analyzeHallHekomi(hall.minrepo_url, {
            mode,
            days: req.query.days,
            startDate,
            endDate,
            machineQuery: req.query.machine || 'all',
            maxDiff: req.query.maxDiff,
            minGames: req.query.minGames,
            sortBy: req.query.sortBy,
            // 機種を選んだときはその機種の該当台を全部、全機種のときは上位 50 台
            limit: (req.query.machine && req.query.machine !== 'all') ? 'all' : (req.query.limit || 50)
        });
        res.json({ hall, ...result });
    } catch (error) {
        console.error('[GET /api/halls/:id/analyze]', error);
        res.status(500).json({ error: '解析に失敗しました。ホールURLやみんレポの稼働状況を確認してください。' });
    }
});

// 指定日付または指定期間のデータをみんレポから一括収集してDBキャッシュへ保存（30秒レート制限付）
app.post('/api/halls/:id/collect', requireAuth, async (req, res) => {
    try {
        const now = Date.now();
        const lastAt = collectCooldowns.get(req.user.discord_id) || 0;
        if (now - lastAt < COLLECT_COOLDOWN_MS) {
            const waitSec = Math.ceil((COLLECT_COOLDOWN_MS - (now - lastAt)) / 1000);
            return res.status(429).json({ error: `連続実行制限中です。あと ${waitSec} 秒待ってから再実行してください。` });
        }

        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const startDate = String(req.body?.startDate || '').trim();
        const endDate = String(req.body?.endDate || startDate).trim();
        if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
            return res.status(400).json({ error: '開始日・終了日は実在する YYYY-MM-DD 形式で指定してください。' });
        }

        collectCooldowns.set(req.user.discord_id, now);
        const result = await collectHallDataByDateRange(hall.minrepo_url, startDate, endDate, 14);
        res.json({
            startDate: result.startDate,
            endDate: result.endDate,
            matchedCount: result.matchedCount,
            totalMatchedInRange: result.totalMatchedInRange,
            truncated: result.truncated,
            fetchedNewCount: result.fetchedNewCount,
            cachedCount: result.cachedCount,
            cacheOnly: isCacheOnly(),
            dates: result.dailyList.map(d => ({ date: d.date, unitCount: d.units.length, fromCache: d.fromCache }))
        });
    } catch (error) {
        console.error('[POST /api/halls/:id/collect]', error);
        res.status(500).json({ error: '指定期間データの収集に失敗しました。' });
    }
});

app.get('/api/halls/:id/daily', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const targetDate = String(req.query.date || '').trim();
        if (!isValidDateString(targetDate)) {
            return res.status(400).json({ error: 'date は実在する YYYY-MM-DD 形式で指定してください。' });
        }

        const data = await getAnalyzedUnitsForDate(hall.minrepo_url, targetDate);
        res.json({ hall, ...data });
    } catch (error) {
        console.error('[GET /api/halls/:id/daily]', error);
        res.status(500).json({ error: '日別データの取得に失敗しました。' });
    }
});

// 新規フロアマップ生成用：最新日の全台データ＋機種別連続台番ブロックを取得
app.get('/api/halls/:id/layout-seed', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const seed = await getHallLayoutSeed(hall.minrepo_url);
        res.json({ hall, ...seed });
    } catch (error) {
        console.error('[GET /api/halls/:id/layout-seed]', error);
        res.status(500).json({ error: '最新全台データの取得に失敗しました。' });
    }
});

// ---------------- フロアマップAPI ----------------

app.get('/api/halls/:id/floormap', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

        const floorMap = await db.getFloorMap(hall.id);
        res.json({
            isOwner: hall.discord_id === req.user.discord_id,
            floorMap: floorMap || { hall_id: hall.id, image_data: null, image_width: 0, image_height: 0, slots_json: [] }
        });
    } catch (error) {
        console.error('[GET /api/halls/:id/floormap]', error);
        res.status(500).json({ error: 'フロアマップ取得に失敗しました。' });
    }
});

app.put('/api/halls/:id/floormap', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

        const { image_data, image_width, image_height, slots_json } = req.body || {};

        if (image_data !== null && image_data !== undefined) {
            if (typeof image_data !== 'string' || !/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(image_data)) {
                return res.status(400).json({ error: '画像データの形式が不正です。' });
            }
        }
        if (slots_json !== undefined && !Array.isArray(slots_json)) {
            return res.status(400).json({ error: 'slots_json は配列で指定してください。' });
        }

        const sanitizedSlots = (slots_json || []).slice(0, 2000).map(s => ({
            unitNumber: String(s?.unitNumber ?? '').trim().slice(0, 20),
            x: Math.round(Number(s?.x) || 0),
            y: Math.round(Number(s?.y) || 0),
            w: Math.max(10, Math.round(Number(s?.w) || 20)),
            h: Math.max(10, Math.round(Number(s?.h) || 20)),
            ...(s?.islandId ? { islandId: String(s.islandId).slice(0, 60) } : {})
        })).filter(s => s.unitNumber.length > 0);

        const saved = await db.saveFloorMap(hall.id, {
            image_data: image_data ?? null,
            image_width: Math.min(50000, Math.max(0, Math.round(Number(image_width) || 0))),
            image_height: Math.min(50000, Math.max(0, Math.round(Number(image_height) || 0))),
            slots_json: sanitizedSlots
        });
        res.json({ floorMap: saved });
    } catch (error) {
        console.error('[PUT /api/halls/:id/floormap]', error);
        res.status(500).json({ error: 'フロアマップ保存に失敗しました。' });
    }
});

// ---------------- フロアマップ（デスクトップ版と同じ方式） ----------------

// カレンダー用の日ごとの集計は重いので、ホールごとに少しのあいだ覚えておく（取り込みは毎時なので十分）
const totalsCache = new Map();
const TOTALS_TTL_MS = 5 * 60 * 1000;
async function getTotalsCached(hallUrl) {
    const hit = totalsCache.get(hallUrl);
    if (hit && Date.now() - hit.at < TOTALS_TTL_MS) return hit.totals;
    const totals = await db.getDailyTotals(hallUrl);
    totalsCache.set(hallUrl, { at: Date.now(), totals });
    if (totalsCache.size > 200) totalsCache.delete(totalsCache.keys().next().value);
    return totals;
}

async function hallForRead(req, res) {
    const hallId = parsePositiveInt(req.params.id);
    if (!hallId) { res.status(400).json({ error: '無効なホールIDです。' }); return null; }
    const hall = await db.getHallById(hallId);
    if (!hall) { res.status(404).json({ error: 'ホールが見つかりません。' }); return null; }
    return hall;
}

const FLOOR_IMAGES_LIMIT = 20 * 1024 * 1024;

const unitDiff = u => (u && u.diffMissing !== true && typeof u.diff === 'number' && Number.isFinite(u.diff) ? u.diff : null);

// 配置・背景画像・データのある日（とカレンダー用の集計）をまとめて返す
app.get('/api/halls/:id/floor', requireAuth, async (req, res) => {
    try {
        const hall = await hallForRead(req, res);
        if (!hall) return;
        const row = await db.getFloorLayout(hall.id);
        let doc = row?.layout_json || null;
        let source = doc ? 'saved' : null;
        if (!doc) { doc = floorLayout.findPreset(hall.hall_name); if (doc) source = 'preset'; }
        if (!doc && row?.slots_json?.length) { doc = floorLayout.slotsToLayout(row.slots_json); if (doc) source = 'old'; }
        if (!doc) { doc = floorLayout.emptyLayout(); source = 'empty'; }

        // 背景画像は別のURLで（ブラウザに覚えてもらえるよう、画像が変わるとURLの v も変わる）
        const images = {};
        for (const fl of doc.floors) {
            const ver = row?.images?.[fl.id];
            const url = ver
                ? `/api/halls/${hall.id}/floor/image/${encodeURIComponent(fl.id)}?v=${ver}`
                : fl.background?.src || null;
            if (url) images[fl.id] = { url, w: fl.background?.w || 0, h: fl.background?.h || 0 };
        }
        const totals = await getTotalsCached(hall.minrepo_url);
        const dates = Object.keys(totals).sort().reverse();
        res.json({
            isOwner: hall.discord_id === req.user.discord_id,
            source,
            doc,
            images,
            dates,
            totals,
            cell: [floorLayout.CELL_W, floorLayout.CELL_H]
        });
    } catch (error) {
        console.error('[GET /api/halls/:id/floor]', error);
        res.status(500).json({ error: 'フロアマップの読み込みに失敗しました。' });
    }
});

// その日の台ごとのデータ。前のデータ日と機種が違う台は入替として印を付ける
app.get('/api/halls/:id/floor/day', requireAuth, async (req, res) => {
    try {
        const hall = await hallForRead(req, res);
        if (!hall) return;
        const date = String(req.query.date || '').trim();
        if (!isValidDateString(date)) return res.status(400).json({ error: 'date は YYYY-MM-DD 形式で指定してください。' });

        const totals = await getTotalsCached(hall.minrepo_url);
        const older = Object.keys(totals).filter(d => d < date).sort().reverse();
        const prevDate = older[0] || null;
        const [cur, prev] = await Promise.all([
            db.getDailyCache(hall.minrepo_url, date),
            prevDate ? db.getDailyCache(hall.minrepo_url, prevDate) : null
        ]);
        const prevModel = new Map((prev?.units_json || []).map(u => [String(u.unitNumber), u.machineName]));
        const units = {};
        for (const u of cur?.units_json || []) {
            const n = String(u.unitNumber);
            if (!/^\d+$/.test(n)) continue;
            const d = unitDiff(u);
            const g = Number.isFinite(Number(u.games)) ? Number(u.games) : null;
            const pm = prevModel.get(n);
            const rate = d !== null && g ? calcPayoutRate(g, d) : null;
            units[n] = {
                m: u.machineName || '',
                d,
                g,
                r: rate === null ? '' : `${rate.toFixed(1)}%`,
                bb: u.bb ?? null,
                rb: u.rb ?? null,
                prev: pm && pm !== u.machineName ? pm : null,
                new: prevModel.size > 0 && !prevModel.has(n)
            };
        }
        res.json({ date, prevDate, units });
    } catch (error) {
        console.error('[GET /api/halls/:id/floor/day]', error);
        res.status(500).json({ error: 'その日のデータの読み込みに失敗しました。' });
    }
});

// ある台の最近の機種と差枚（台の詳細のグラフ用）
app.get('/api/halls/:id/floor/history', requireAuth, async (req, res) => {
    try {
        const hall = await hallForRead(req, res);
        if (!hall) return;
        const num = String(req.query.num || '').trim();
        const date = String(req.query.date || '').trim();
        if (!/^\d{1,6}$/.test(num) || !isValidDateString(date)) return res.status(400).json({ error: '台番号か日付が正しくありません。' });
        res.json({ history: await db.getUnitHistory(hall.minrepo_url, num, date, req.query.n || 10) });
    } catch (error) {
        console.error('[GET /api/halls/:id/floor/history]', error);
        res.status(500).json({ error: '台の履歴の読み込みに失敗しました。' });
    }
});

// フロアの背景画像そのもの
app.get('/api/halls/:id/floor/image/:floorId', requireAuth, async (req, res) => {
    try {
        const hall = await hallForRead(req, res);
        if (!hall) return;
        const data = await db.getFloorImage(hall.id, String(req.params.floorId || '').slice(0, 40));
        const m = /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/is.exec(data || '');
        if (!m) return res.status(404).end();
        res.set('Content-Type', m[1].toLowerCase());
        res.set('Cache-Control', 'private, max-age=31536000, immutable');
        res.send(Buffer.from(m[2], 'base64'));
    } catch (error) {
        console.error('[GET /api/halls/:id/floor/image]', error);
        res.status(500).end();
    }
});

const countCells = doc => (Array.isArray(doc?.floors) ? doc.floors : [])
    .reduce((s, f) => s + (Array.isArray(f?.cells) ? f.cells.length : 0), 0);

// 配置を保存（ホールを登録した本人だけ）
app.put('/api/halls/:id/floor', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });
        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません（配置を変えられるのは登録した本人だけです）。' });
        const doc = floorLayout.sanitizeLayout(req.body?.doc);
        if (!doc) return res.status(400).json({ error: '配置のデータが正しくありません。' });
        // 台がすべて読めない形だったときは、保存済みの配置を消さないよう止める
        if (countCells(req.body.doc) > 0 && countCells(doc) === 0) {
            return res.status(400).json({ error: '台のデータが読み取れませんでした（保存していません）。' });
        }
        await db.saveFloorLayout(hall.id, doc);
        res.json({ ok: true, doc });
    } catch (error) {
        console.error('[PUT /api/halls/:id/floor]', error);
        res.status(500).json({ error: '配置の保存に失敗しました。' });
    }
});

// フロアの背景画像を保存・削除（ホールを登録した本人だけ）
app.put('/api/halls/:id/floor/image', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });
        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません（配置を変えられるのは登録した本人だけです）。' });
        const floorId = String(req.body?.floorId || '');
        // 保存済みの配置にあるフロアにだけ画像を付けられる（配置を先に保存してから送る）
        const row = await db.getFloorLayout(hall.id);
        const known = (row?.layout_json?.floors || []).some(f => String(f.id) === floorId);
        if (!floorId || !known) return res.status(400).json({ error: 'フロアが見つかりません（先に配置を保存してください）。' });
        const data = req.body?.image_data ?? null;
        if (data !== null) {
            if (typeof data !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(data)) {
                return res.status(400).json({ error: '画像の形式が正しくありません（PNG・JPEG・WebP）。' });
            }
            if (data.length > 6 * 1024 * 1024) return res.status(413).json({ error: '画像が大きすぎます。' });
            // 無料のデータベースがいっぱいにならないよう、1人あたりの背景画像の合計に上限を設ける
            const used = await db.getFloorImagesSize(req.user.discord_id, hall.id, floorId);
            if (used + data.length > FLOOR_IMAGES_LIMIT) {
                return res.status(413).json({ error: '背景画像の合計が上限（約20MB）を超えます。ほかのホールの画像を外してから試してください。' });
            }
        }
        await db.saveFloorImage(hall.id, floorId, data);
        res.json({ ok: true });
    } catch (error) {
        console.error('[PUT /api/halls/:id/floor/image]', error);
        res.status(500).json({ error: '画像の保存に失敗しました。' });
    }
});

// ---------------- デスクトップ版との連携（PC → ボットの一方向だけ） ----------------
// 連携キーの発行・取り消し・状態（Web 画面でログインした本人だけ）
app.get('/api/desktop-link', requireAuth, async (req, res) => {
    try {
        res.json(await desktopLink.keyStatus(req.user.discord_id));
    } catch (error) {
        console.error('[GET /api/desktop-link]', error);
        res.status(500).json({ error: '連携の状態を読めませんでした。' });
    }
});

app.post('/api/desktop-link/key', requireAuth, async (req, res) => {
    try {
        res.json({ key: await desktopLink.issueKey(req.user.discord_id) });
    } catch (error) {
        console.error('[POST /api/desktop-link/key]', error);
        res.status(500).json({ error: '連携キーを発行できませんでした。' });
    }
});

app.delete('/api/desktop-link/key', requireAuth, async (req, res) => {
    try {
        await desktopLink.revokeKey(req.user.discord_id);
        res.json({ ok: true });
    } catch (error) {
        console.error('[DELETE /api/desktop-link/key]', error);
        res.status(500).json({ error: '連携キーを取り消せませんでした。' });
    }
});

// キーの持ち主が登録したホールのうち、URL が同じもの
async function linkedHall(discordId, hallUrl) {
    if (typeof hallUrl !== 'string' || !isValidMinrepoUrl(hallUrl)) return null;
    const want = normalizeMinrepoUrl(hallUrl);
    const halls = await db.getUserHalls(discordId);
    return halls.find(h => normalizeMinrepoUrl(h.minrepo_url) === want) || null;
}

// 台の配置を受け取る（デスクトップ版と同じ形式）。返すのはフロアの id と名前だけ
app.post('/api/desktop/floor', desktopLink.requireDesktopSignature, async (req, res) => {
    try {
        const hall = await linkedHall(req.linkUser, req.body?.hallUrl);
        if (!hall) return res.status(404).json({ error: 'このホールがボットのマイホールに登録されていません。先にボットで登録してください。' });
        const doc = floorLayout.sanitizeLayout(req.body?.doc);
        if (!doc || countCells(doc) === 0) return res.status(400).json({ error: '台の配置が読み取れませんでした（保存していません）。' });
        await db.saveFloorLayout(hall.id, doc);
        console.log(`[desktop-link] ${hall.hall_name}: 配置を受け取りました（${countCells(doc)}台）`);
        res.json({ ok: true, hallName: hall.hall_name, cells: countCells(doc), floors: doc.floors.map(f => ({ id: f.id, name: f.name })) });
    } catch (error) {
        console.error('[POST /api/desktop/floor]', error);
        res.status(500).json({ error: '配置の保存に失敗しました。' });
    }
});

// 台データのファイル（CSV / JSON）を受け取り、日別データに足す（すでにある値は書き換えない）
app.post('/api/desktop/data', desktopLink.requireDesktopSignature, async (req, res) => {
    try {
        const hall = await linkedHall(req.linkUser, req.body?.hallUrl);
        if (!hall) return res.status(404).json({ error: 'このホールがボットのマイホールに登録されていません。先にボットで登録してください。' });
        const filename = String(req.body?.filename || '').slice(0, 200);
        const content = req.body?.content;
        if (typeof content !== 'string' || !content) return res.status(400).json({ error: 'ファイルの中身がありません。' });
        if (content.length > 8 * 1024 * 1024) return res.status(413).json({ error: 'ファイルが大きすぎます（8MB まで）。' });
        let parsed;
        try {
            parsed = desktopData.parseUpload(filename, content);
        } catch (err) {
            return res.status(400).json({ error: err.message });
        }
        const r = await desktopData.mergeIntoCache(hall.minrepo_url, parsed.byDate);
        totalsCache.delete(hall.minrepo_url);
        const dates = [...parsed.byDate.keys()].sort();
        console.log(`[desktop-link] ${hall.hall_name}: データ ${filename}（${dates[0]}〜${dates[dates.length - 1]} / 新しい日 ${r.newDates} / 追加 ${r.addedUnits}台 / 補完 ${r.filledUnits}台）`);
        res.json({
            ok: true, hallName: hall.hall_name, rows: parsed.total, skippedRows: parsed.bad,
            firstDate: dates[0], lastDate: dates[dates.length - 1], days: dates.length, ...r
        });
    } catch (error) {
        console.error('[POST /api/desktop/data]', error);
        res.status(500).json({ error: 'データの保存に失敗しました。' });
    }
});

// ボットに登録されている全ホール（どのユーザーのホールでも）。URL ごとに 1 つ
async function allDesktopHalls() {
    const halls = await db.getAllDistinctHallUrls();
    const out = [];
    for (const h of halls) {
        const dates = await db.getCachedDates(h.minrepo_url);
        out.push({ name: String(h.hall_name || '').slice(0, 80), url: h.minrepo_url, latestDate: dates[0] || null, days: dates.length });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

// デスクトップ版へ全ホールの一覧（名前・URL・データのある最新日・日数）を返す
app.post('/api/desktop/halls', desktopLink.requireDesktopSignature, async (req, res) => {
    try {
        res.json({ ok: true, halls: await allDesktopHalls() });
    } catch (error) {
        console.error('[POST /api/desktop/halls]', error);
        res.status(500).json({ error: 'ホール一覧の読み出しに失敗しました。' });
    }
});

// ボットにたまっている日別の差枚データをデスクトップ版へ返す（全ホールが対象。最大 31 日分）
app.post('/api/desktop/daily', desktopLink.requireDesktopSignature, async (req, res) => {
    try {
        const hallUrl = req.body?.hallUrl;
        if (typeof hallUrl !== 'string' || !isValidMinrepoUrl(hallUrl)) return res.status(400).json({ error: 'ホールの URL が正しくありません。' });
        const want = normalizeMinrepoUrl(hallUrl);
        const hall = (await db.getAllDistinctHallUrls()).find(h => normalizeMinrepoUrl(h.minrepo_url) === want);
        if (!hall) return res.status(404).json({ error: 'このホールはボットに登録されていません。' });
        const from = String(req.body?.from || '').trim();
        const to = String(req.body?.to || from).trim();
        if (!isValidDateString(from) || !isValidDateString(to)) {
            return res.status(400).json({ error: '期間は実在する YYYY-MM-DD 形式で指定してください。' });
        }
        let dates;
        try {
            dates = await desktopData.exportRange(hall.minrepo_url, from, to);
        } catch (err) {
            return res.status(400).json({ error: err.message });
        }
        const n = Object.keys(dates).length;
        console.log(`[desktop-link] ${hall.hall_name}: 差枚データを返しました（${from}〜${to} / ${n}日分）`);
        res.json({ ok: true, hallName: hall.hall_name, from, to, dates });
    } catch (error) {
        console.error('[POST /api/desktop/daily]', error);
        res.status(500).json({ error: '日別データの読み出しに失敗しました。' });
    }
});

// フロアの背景画像を受け取る（配置を先に送ってから）
app.post('/api/desktop/floor/image', desktopLink.requireDesktopSignature, async (req, res) => {
    try {
        const hall = await linkedHall(req.linkUser, req.body?.hallUrl);
        if (!hall) return res.status(404).json({ error: 'このホールがボットのマイホールに登録されていません。' });
        const floorId = String(req.body?.floorId || '');
        const row = await db.getFloorLayout(hall.id);
        if (!floorId || !(row?.layout_json?.floors || []).some(f => String(f.id) === floorId)) {
            return res.status(400).json({ error: 'フロアが見つかりません。' });
        }
        const data = req.body?.image_data;
        if (typeof data !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(data)) {
            return res.status(400).json({ error: '画像の形式が正しくありません（PNG・JPEG・WebP）。' });
        }
        if (data.length > 6 * 1024 * 1024) return res.status(413).json({ error: '画像が大きすぎます。' });
        const used = await db.getFloorImagesSize(req.linkUser, hall.id, floorId);
        if (used + data.length > FLOOR_IMAGES_LIMIT) {
            return res.status(413).json({ error: '背景画像の合計が上限（約20MB）を超えます。' });
        }
        await db.saveFloorImage(hall.id, floorId, data);
        res.json({ ok: true });
    } catch (error) {
        console.error('[POST /api/desktop/floor/image]', error);
        res.status(500).json({ error: '画像の保存に失敗しました。' });
    }
});

// SPAフォールバック
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'pages', 'index.html'));
});

// ---------------- 起動シーケンス ----------------

async function bootstrap() {
    await db.initDb();
    if (process.env.MINREPO_PROBE_ON_START !== '0') {
        // みんレポに Render から届くかをログで確かめる（結果を待たない）
        require('./services/minrepoScraper').probeMinrepo().catch(() => {});
    }
    await startDailyScheduler();
    app.listen(PORT, () => {
        console.log(`サーバーを開きました (PORT: ${PORT})`);
    });
    startBot();
}

bootstrap().catch(err => {
    console.error('[Bootstrap Fatal Error]', err);
    process.exit(1);
});
