require('dotenv').config();

const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const cookieParser = require('cookie-parser');

const db = require('./db');
const { isValidMinrepoUrl, parsePositiveInt } = require('./utils/urlValidator');
const { getDropdownMachines, ALL_MACHINES } = require('./data/machines');
const { fetchHallArticleList } = require('./services/minrepoScraper');
const { analyzeHallHekomi, getAnalyzedUnitsForDate } = require('./services/hallAnalyzer');
const { startBot } = require('./main');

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
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'pages')));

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

// ---------------- ヘルスチェック ----------------

app.get('/health', (req, res) => {
    res.json({ ok: true, postgres: db.isPostgresEnabled() });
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
        allCount: ALL_MACHINES.length
    });
});

// ---------------- マイホールCRUD API ----------------

app.get('/api/halls', requireAuth, async (req, res) => {
    try {
        const halls = await db.getUserHalls(req.user.discord_id);
        res.json({ halls });
    } catch (error) {
        console.error('[GET /api/halls]', error);
        res.status(500).json({ error: 'マイホール取得に失敗しました。' });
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

app.get('/api/halls/:id/articles', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const cachedDates = await db.getCachedDates(hall.minrepo_url);
        let liveArticles = [];
        try {
            liveArticles = await fetchHallArticleList(hall.minrepo_url, 31);
        } catch (err) {
            console.warn('[fetchHallArticleList fallback to cache]', err.message);
        }

        const dateSet = new Set([...liveArticles.map(a => a.date), ...cachedDates]);
        const dates = Array.from(dateSet).sort().reverse();
        res.json({ dates, articles: liveArticles.map(a => ({ date: a.date, title: a.title, url: a.url })) });
    } catch (error) {
        console.error('[GET /api/halls/:id/articles]', error);
        res.status(500).json({ error: '記事一覧の取得に失敗しました。しばらく経ってから再試行してください。' });
    }
});

app.get('/api/halls/:id/analyze', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const result = await analyzeHallHekomi(hall.minrepo_url, {
            mode: req.query.mode || 'yesterday',
            days: req.query.days,
            machineQuery: req.query.machine || 'all',
            maxDiff: req.query.maxDiff,
            minGames: req.query.minGames,
            sortBy: req.query.sortBy,
            limit: req.query.limit || 50
        });
        res.json({ hall, ...result });
    } catch (error) {
        console.error('[GET /api/halls/:id/analyze]', error);
        res.status(500).json({ error: '解析に失敗しました。ホールURLやみんレポの稼働状況を確認してください。' });
    }
});

app.get('/api/halls/:id/daily', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        if (!isValidMinrepoUrl(hall.minrepo_url)) {
            return res.status(400).json({ error: '登録されているURLが無効です。' });
        }

        const targetDate = String(req.query.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
            return res.status(400).json({ error: 'date は YYYY-MM-DD 形式で指定してください。' });
        }

        const data = await getAnalyzedUnitsForDate(hall.minrepo_url, targetDate);
        res.json({ hall, ...data });
    } catch (error) {
        console.error('[GET /api/halls/:id/daily]', error);
        res.status(500).json({ error: '日別データの取得に失敗しました。' });
    }
});

// ---------------- フロアマップAPI ----------------

app.get('/api/halls/:id/floormap', requireAuth, async (req, res) => {
    try {
        const hallId = parsePositiveInt(req.params.id);
        if (!hallId) return res.status(400).json({ error: '無効なホールIDです。' });

        const hall = await db.getHallById(hallId, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

        const floorMap = await db.getFloorMap(hall.id);
        res.json({ floorMap: floorMap || { hall_id: hall.id, image_data: null, image_width: 0, image_height: 0, slots_json: [] } });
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

// SPAフォールバック
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'pages', 'index.html'));
});

// ---------------- 起動シーケンス ----------------

async function bootstrap() {
    await db.initDb();
    app.listen(PORT, () => {
        console.log(`サーバーを開きました (PORT: ${PORT})`);
    });
    startBot();
}

bootstrap().catch(err => {
    console.error('[Bootstrap Fatal Error]', err);
    process.exit(1);
});
