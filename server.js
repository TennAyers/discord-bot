require('dotenv').config();

const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const cookieParser = require('cookie-parser');

const db = require('./db');
const { getDropdownMachines, ALL_MACHINES } = require('./data/machines');
const { fetchHallArticleList } = require('./services/minrepoScraper');
const { analyzeHallHekomi, getAnalyzedUnitsForDate } = require('./services/hallAnalyzer');
const { startBot } = require('./main');
const { startPrefetchScheduler } = require('./services/prefetchScheduler');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || process.env.TOKEN || 'dev-secret-change-me';

app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
// JSON として読めない本文（外部の起こし用アクセス "type=wake" など）は、エラーログを出さずに 400 で返す
app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).end();
    next(err);
});
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'pages')));

// ---------------- HMAC署名付きセッションCookieヘルパー ----------------

function signSession(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    return `${data}.${sig}`;
}

function verifySession(token) {
    if (!token || !token.includes('.')) return null;
    const [data, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
        return null;
    }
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
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production' || (process.env.APP_URL || '').startsWith('https://'),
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

// ---------------- 認証ルート（Discord OAuth2） ----------------

app.get('/auth/discord', (req, res) => {
    const clientId = process.env.DISCORD_CLIENT_ID;
    if (!clientId) {
        return res.status(500).send('DISCORD_CLIENT_ID が未設定です。Renderの環境変数を確認してください。');
    }
    const redirectUri = encodeURIComponent(getCallbackUrl(req));
    const url = `https://discord.com/api/oauth2/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=identify`;
    res.redirect(url);
});

app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) {
        return res.redirect('/?error=no_code');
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

// ローカル開発用ゲストログイン（DISCORD_CLIENT_ID 未設定時のみ有効）
app.post('/auth/dev-login', async (req, res) => {
    if (process.env.DISCORD_CLIENT_ID) {
        return res.status(403).json({ error: '本番環境ではDiscordログインを使用してください。' });
    }
    const username = (req.body?.username || 'ローカルテストユーザー').trim();
    const user = await db.upsertUser({
        discord_id: 'dev_local_user',
        username,
        avatar: null
    });
    setSessionCookie(res, user);
    res.json({ user });
});

app.post('/auth/logout', (req, res) => {
    res.clearCookie('session');
    res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
    const session = verifySession(req.cookies?.session);
    res.json({
        user: session,
        oauthConfigured: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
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
        const { hall_name, minrepo_url } = req.body || {};
        if (!hall_name || !minrepo_url) {
            return res.status(400).json({ error: '店舗名とみんレポURLは必須です。' });
        }
        if (!/^https?:\/\/.*min-repo\.com/i.test(minrepo_url)) {
            return res.status(400).json({ error: '有効なみんレポ（min-repo.com）のURLを入力してください。' });
        }
        const hall = await db.addUserHall(req.user.discord_id, hall_name, minrepo_url);
        res.status(201).json({ hall });
    } catch (error) {
        console.error('[POST /api/halls]', error);
        res.status(500).json({ error: 'マイホール登録に失敗しました。' });
    }
});

app.put('/api/halls/:id', requireAuth, async (req, res) => {
    try {
        const { hall_name, minrepo_url } = req.body || {};
        if (!hall_name || !minrepo_url) {
            return res.status(400).json({ error: '店舗名とみんレポURLは必須です。' });
        }
        const hall = await db.updateUserHall(req.params.id, req.user.discord_id, hall_name, minrepo_url);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });
        res.json({ hall });
    } catch (error) {
        console.error('[PUT /api/halls/:id]', error);
        res.status(500).json({ error: '更新に失敗しました。' });
    }
});

app.delete('/api/halls/:id', requireAuth, async (req, res) => {
    try {
        const deleted = await db.deleteUserHall(req.params.id, req.user.discord_id);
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
        const hall = await db.getHallById(req.params.id, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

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
        res.status(500).json({ error: `記事一覧の取得に失敗しました: ${error.message}` });
    }
});

app.get('/api/halls/:id/analyze', requireAuth, async (req, res) => {
    try {
        const hall = await db.getHallById(req.params.id, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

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
        res.status(500).json({ error: `解析に失敗しました: ${error.message}` });
    }
});

app.get('/api/halls/:id/daily', requireAuth, async (req, res) => {
    try {
        const hall = await db.getHallById(req.params.id, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

        const targetDate = req.query.date;
        if (!targetDate) {
            return res.status(400).json({ error: 'date (YYYY-MM-DD) を指定してください。' });
        }

        const data = await getAnalyzedUnitsForDate(hall.minrepo_url, String(targetDate));
        res.json({ hall, ...data });
    } catch (error) {
        console.error('[GET /api/halls/:id/daily]', error);
        res.status(500).json({ error: `日別データの取得に失敗しました: ${error.message}` });
    }
});

// ---------------- フロアマップAPI ----------------

app.get('/api/halls/:id/floormap', requireAuth, async (req, res) => {
    try {
        const hall = await db.getHallById(req.params.id, req.user.discord_id);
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
        const hall = await db.getHallById(req.params.id, req.user.discord_id);
        if (!hall) return res.status(404).json({ error: 'ホールが見つかりません。' });

        const { image_data, image_width, image_height, slots_json } = req.body || {};
        const saved = await db.saveFloorMap(hall.id, {
            image_data,
            image_width,
            image_height,
            slots_json: Array.isArray(slots_json) ? slots_json : []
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
    startPrefetchScheduler();
}

bootstrap().catch(err => {
    console.error('[Bootstrap Error]', err);
});
