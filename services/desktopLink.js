/**
 * デスクトップ版（利用者の PC）→ ボット の一方向の連携。
 *
 * 守っていること
 *   - 通信は PC からボットへの一方向だけ。ボットから PC へは一切つながない（PC は待ち受けない）。
 *     ボットの返事は { ok, ... } の短い JSON だけで、PC に何かをさせる内容は返さない。
 *   - 連携キーは Web 画面でログインした本人が発行する（1 人 1 つ。発行し直すと前のキーは使えなくなる）。
 *     キーそのものは通信に乗せず、毎回「本文＋時刻＋使い捨ての番号」に署名（HMAC-SHA256）して送る。
 *     → 通信を盗み見られてもキーは漏れず、同じ通信を後から送り直しても通らない（5 分以内・番号の使い回し不可）。
 *   - 失敗が続く接続元は締め出す（同じ接続元から 15 分に 5 回失敗で 1 時間、全体で 1 時間に 50 回失敗で 1 時間すべて止める）。
 *   - 失敗の理由は相手に返さない（ログにだけ残す）。
 *   - キーで変えられるのは、キーの持ち主が登録したホールのフロアマップだけ。
 *     読み出し（/api/desktop/halls・/api/desktop/daily）は、ボットに登録された全ホールの差枚データを返す。
 */
const crypto = require('node:crypto');
const db = require('../db');

const KEY_PREFIX = 'desktop_link:';
const MAX_SKEW_MS = 5 * 60 * 1000;
const NONCE_TTL_MS = 2 * MAX_SKEW_MS;
const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_FAILS = 5;
const BLOCK_MS = 60 * 60 * 1000;
const GLOBAL_MAX_FAILS = 50;

const nonces = new Map();       // nonce -> 期限
const ipFails = new Map();      // ip -> { count, first, blockedUntil }
let globalFails = { count: 0, first: 0, blockedUntil: 0 };

const sha256hex = buf => crypto.createHash('sha256').update(buf).digest('hex');

function stringToSign(method, path, ts, nonce, body) {
    return `${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${sha256hex(body || Buffer.alloc(0))}`;
}

function sweep(now) {
    for (const [n, exp] of nonces) if (exp < now) nonces.delete(n);
    for (const [ip, f] of ipFails) if (f.blockedUntil < now && now - f.first > IP_WINDOW_MS) ipFails.delete(ip);
}

function isBlocked(ip, now) {
    if (globalFails.blockedUntil > now) return true;
    const f = ipFails.get(ip);
    return !!(f && f.blockedUntil > now);
}

function recordFailure(ip, reason, now) {
    const f = ipFails.get(ip) || { count: 0, first: now, blockedUntil: 0 };
    if (now - f.first > IP_WINDOW_MS) { f.count = 0; f.first = now; }
    f.count++;
    if (f.count >= IP_MAX_FAILS) f.blockedUntil = now + BLOCK_MS;
    ipFails.set(ip, f);

    if (now - globalFails.first > BLOCK_MS) globalFails = { count: 0, first: now, blockedUntil: 0 };
    globalFails.count++;
    if (globalFails.count >= GLOBAL_MAX_FAILS) globalFails.blockedUntil = now + BLOCK_MS;

    console.warn(`[desktop-link] 認証失敗 ip=${ip} 理由=${reason} (${f.count}回目${f.blockedUntil > now ? '・締め出し' : ''})`);
}

/** 本人用の連携キーを発行する（前のキーは使えなくなる）。PC に貼るのは `<discord_id>.<秘密>` の 1 行 */
async function issueKey(discordId) {
    const secret = crypto.randomBytes(32).toString('hex');
    await db.setSystemState(KEY_PREFIX + discordId, { secret, createdAt: new Date().toISOString(), lastUsedAt: null });
    return `${discordId}.${secret}`;
}

async function revokeKey(discordId) {
    await db.setSystemState(KEY_PREFIX + discordId, { secret: null, revokedAt: new Date().toISOString() });
}

async function keyStatus(discordId) {
    const st = await db.getSystemState(KEY_PREFIX + discordId);
    return st?.secret ? { active: true, createdAt: st.createdAt, lastUsedAt: st.lastUsedAt || null } : { active: false };
}

/**
 * 署名を確かめる express のミドルウェア。通れば req.linkUser = discord_id
 * express.json の verify で req.rawBody（受け取ったままの本文）を残しておくこと。
 */
function requireDesktopSignature(req, res, next) {
    const now = Date.now();
    sweep(now);
    const ip = req.ip || 'unknown';
    const deny = (reason) => {
        recordFailure(ip, reason, now);
        res.status(401).json({ error: '認証に失敗しました。' });
    };
    if (isBlocked(ip, now)) {
        return res.status(429).json({ error: 'しばらく受け付けを止めています。時間をおいてから試してください。' });
    }

    const user = String(req.get('x-link-user') || '');
    const ts = String(req.get('x-link-ts') || '');
    const nonce = String(req.get('x-link-nonce') || '');
    const sig = String(req.get('x-link-sig') || '');
    // 手元の開発用ログイン（dev_local_user）は本番では通さない
    const devUser = user === 'dev_local_user' && process.env.NODE_ENV !== 'production' && !process.env.DISCORD_CLIENT_ID;
    if (!/^\d{5,25}$/.test(user) && !devUser) return deny('user');
    if (!/^\d{13}$/.test(ts) || Math.abs(now - Number(ts)) > MAX_SKEW_MS) return deny('time');
    if (!/^[0-9a-f]{32,64}$/.test(nonce)) return deny('nonce');
    if (nonces.has(nonce)) return deny('replay');
    if (!/^[0-9a-f]{64}$/.test(sig)) return deny('sig-format');

    db.getSystemState(KEY_PREFIX + user).then(async st => {
        if (!st?.secret) return deny('no-key');
        const expected = crypto.createHmac('sha256', Buffer.from(st.secret, 'hex'))
            .update(stringToSign(req.method, req.originalUrl.split('?')[0], ts, nonce, req.rawBody))
            .digest();
        const given = Buffer.from(sig, 'hex');
        if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return deny('sig');

        nonces.set(nonce, now + NONCE_TTL_MS);
        req.linkUser = user;
        // 最後に使った時刻（Web 画面に出す）。失敗しても受け付けは続ける
        db.setSystemState(KEY_PREFIX + user, { ...st, lastUsedAt: new Date().toISOString() }).catch(() => {});
        next();
    }).catch(err => {
        console.error('[desktop-link]', err);
        res.status(500).json({ error: '受け付けに失敗しました。' });
    });
}

module.exports = { issueKey, revokeKey, keyStatus, requireDesktopSignature, stringToSign };
