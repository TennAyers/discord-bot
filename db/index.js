const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { parsePositiveInt, normalizeMinrepoUrl } = require('../utils/urlValidator');

// ローカル開発用フォールバックファイル（DATABASE_URL未設定時のみ使用）
const LOCAL_DB_PATH = path.join(__dirname, '..', 'local_db.json');

let pool = null;
let usePostgres = false;
let localStore = {
    guild_settings: {},
    users: {},
    user_halls: [],
    hall_floor_maps: {},
    minrepo_daily_cache: {},
    system_state: {},
    nextHallId: 1
};

/**
 * 接続文字列から SSL 関連の指定（sslmode など）を外す。SSL は Pool の ssl 設定で行う。
 * Neon などの URL に付く sslmode=require は pg が警告を出すため。
 */
function stripSslParams(dbUrl) {
    try {
        const u = new URL(dbUrl);
        for (const k of ['sslmode', 'channel_binding', 'uselibpqcompat', 'sslrootcert']) u.searchParams.delete(k);
        return u.toString();
    } catch {
        return dbUrl;
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function loadLocalStore() {
    try {
        if (fs.existsSync(LOCAL_DB_PATH)) {
            const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf-8');
            localStore = { ...localStore, ...JSON.parse(raw) };
        }
    } catch (error) {
        console.error('[DB] ローカルDB読み込み失敗:', error);
    }
}

function saveLocalStore() {
    try {
        fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(localStore, null, 2));
    } catch (error) {
        console.error('[DB] ローカルDB保存失敗:', error);
    }
}

/**
 * データベースを初期化し、必要なテーブルを作成する
 * DATABASE_URL 設定時は指数バックオフでリトライし、接続不可なら例外をスローする（揮発フォールバックによるデータ消失を防止）
 */
async function initDb() {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
        console.warn('[DB] DATABASE_URL が未設定のため、ローカルJSONフォールバックで動作します。Render運用時は DATABASE_URL を設定してください。');
        usePostgres = false;
        loadLocalStore();
        return;
    }

    const isLocalHost = dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1');
    pool = new Pool({
        connectionString: stripSslParams(dbUrl),
        ssl: isLocalHost ? false : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 30000,
        // 取得（Oracle）は混んでいると接続に時間がかかるので PG_CONNECT_TIMEOUT_MS で延ばせる
        connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS) || 10000
    });

    // アイドル接続切断等でプロセス全体がクラッシュするのを防止
    pool.on('error', (err) => {
        console.error('[DB Pool Error] アイドル接続でエラーが発生しました:', err);
    });

    const maxRetries = 3;
    let lastError = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await pool.query('SELECT 1');
            lastError = null;
            break;
        } catch (err) {
            lastError = err;
            console.error(`[DB] PostgreSQL 接続試行 ${attempt}/${maxRetries} 失敗:`, err.message);
            if (attempt < maxRetries) {
                await sleep(1000 * Math.pow(2, attempt - 1));
            }
        }
    }

    if (lastError) {
        throw new Error(`PostgreSQL への接続に失敗しました: ${lastError.message}`);
    }

    usePostgres = true;
    console.log('[DB] PostgreSQL に接続しました。');

    // テーブル自動作成
    await pool.query(`
        CREATE TABLE IF NOT EXISTS guild_settings (
            guild_id TEXT PRIMARY KEY,
            notification_channel_id TEXT,
            voice_channel_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            minrepo_channel_id TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            discord_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            avatar TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS user_halls (
            id SERIAL PRIMARY KEY,
            discord_id TEXT NOT NULL,
            hall_name TEXT NOT NULL,
            minrepo_url TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_user_halls_discord_id ON user_halls(discord_id);
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS hall_floor_maps (
            hall_id INTEGER PRIMARY KEY REFERENCES user_halls(id) ON DELETE CASCADE,
            image_data TEXT,
            image_width INTEGER DEFAULT 0,
            image_height INTEGER DEFAULT 0,
            slots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS minrepo_daily_cache (
            hall_url TEXT NOT NULL,
            target_date TEXT NOT NULL,
            article_url TEXT,
            units_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (hall_url, target_date)
        );
    `);

    // フロアマップ（デスクトップ版と同じ形式の台の配置）と、フロアごとの背景画像
    await pool.query(`
        ALTER TABLE hall_floor_maps ADD COLUMN IF NOT EXISTS layout_json JSONB;
    `);
    await pool.query(`
        ALTER TABLE hall_floor_maps ADD COLUMN IF NOT EXISTS images_json JSONB NOT NULL DEFAULT '{}'::jsonb;
    `);
    // 日ごとの集計（カレンダー用）。units_json を毎回ほどかずに済むよう、取り込んだ時点の値を覚えておく
    await pool.query(`
        ALTER TABLE minrepo_daily_cache ADD COLUMN IF NOT EXISTS totals_json JSONB;
    `);
    await pool.query(`
        ALTER TABLE minrepo_daily_cache ADD COLUMN IF NOT EXISTS totals_at TIMESTAMPTZ;
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS system_state (
            key TEXT PRIMARY KEY,
            value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    console.log('[DB] テーブル初期化が完了しました。');
}

// ---------------- サーバー設定（通話通知・みんレポCH） ----------------

async function getGuildSettings(guildId) {
    if (!usePostgres) {
        return localStore.guild_settings[guildId] || null;
    }
    const { rows } = await pool.query(
        'SELECT guild_id, notification_channel_id, voice_channel_ids, minrepo_channel_id FROM guild_settings WHERE guild_id = $1',
        [guildId]
    );
    return rows[0] || null;
}

async function saveGuildSettings(guildId, { notification_channel_id, voice_channel_ids, minrepo_channel_id }) {
    const existing = await getGuildSettings(guildId);
    const notifId = notification_channel_id !== undefined ? notification_channel_id : (existing?.notification_channel_id || null);
    const vcIds = voice_channel_ids !== undefined ? voice_channel_ids : (existing?.voice_channel_ids || []);
    const minrepoId = minrepo_channel_id !== undefined ? minrepo_channel_id : (existing?.minrepo_channel_id || null);

    if (!usePostgres) {
        localStore.guild_settings[guildId] = {
            guild_id: guildId,
            notification_channel_id: notifId,
            voice_channel_ids: vcIds,
            minrepo_channel_id: minrepoId
        };
        saveLocalStore();
        return localStore.guild_settings[guildId];
    }

    const { rows } = await pool.query(`
        INSERT INTO guild_settings (guild_id, notification_channel_id, voice_channel_ids, minrepo_channel_id, updated_at)
        VALUES ($1, $2, $3::jsonb, $4, NOW())
        ON CONFLICT (guild_id)
        DO UPDATE SET
            notification_channel_id = EXCLUDED.notification_channel_id,
            voice_channel_ids = EXCLUDED.voice_channel_ids,
            minrepo_channel_id = EXCLUDED.minrepo_channel_id,
            updated_at = NOW()
        RETURNING guild_id, notification_channel_id, voice_channel_ids, minrepo_channel_id
    `, [guildId, notifId, JSON.stringify(vcIds), minrepoId]);
    return rows[0];
}

// ---------------- ユーザー ----------------

async function upsertUser({ discord_id, username, avatar }) {
    if (!usePostgres) {
        localStore.users[discord_id] = { discord_id, username, avatar: avatar || null };
        saveLocalStore();
        return localStore.users[discord_id];
    }
    const { rows } = await pool.query(`
        INSERT INTO users (discord_id, username, avatar, updated_at)
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (discord_id)
        DO UPDATE SET username = EXCLUDED.username, avatar = EXCLUDED.avatar, updated_at = NOW()
        RETURNING discord_id, username, avatar
    `, [discord_id, username, avatar || null]);
    return rows[0];
}

async function getUser(discordId) {
    if (!usePostgres) {
        return localStore.users[discordId] || null;
    }
    const { rows } = await pool.query(
        'SELECT discord_id, username, avatar FROM users WHERE discord_id = $1',
        [discordId]
    );
    return rows[0] || null;
}

// ---------------- ユーザーごとのマイホール ----------------

async function getUserHalls(discordId) {
    if (!usePostgres) {
        return localStore.user_halls.filter(h => h.discord_id === discordId);
    }
    const { rows } = await pool.query(
        'SELECT id, discord_id, hall_name, minrepo_url, created_at FROM user_halls WHERE discord_id = $1 ORDER BY id ASC',
        [discordId]
    );
    return rows;
}

async function getHallById(hallId, discordId) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;

    if (!usePostgres) {
        return localStore.user_halls.find(h => h.id === idNum && (!discordId || h.discord_id === discordId)) || null;
    }
    const query = discordId
        ? 'SELECT id, discord_id, hall_name, minrepo_url, created_at FROM user_halls WHERE id = $1 AND discord_id = $2'
        : 'SELECT id, discord_id, hall_name, minrepo_url, created_at FROM user_halls WHERE id = $1';
    const params = discordId ? [idNum, discordId] : [idNum];
    const { rows } = await pool.query(query, params);
    return rows[0] || null;
}

// ホールが最後に登録・変更された時刻（メモリだけ。再起動で消えるが、その場合も毎時の取得で拾われる）
let lastHallChangedAt = null;
const getLastHallChangedAt = () => lastHallChangedAt;

// 「前日データを今すぐ取得」が押された時刻。Oracle 側（scripts/check-new-hall.sh）が毎分見て、変わっていれば前日分を取りに行く
let fetchRequestedAt = null;
const requestYesterdayFetch = () => (fetchRequestedAt = Date.now());
const getFetchRequestedAt = () => fetchRequestedAt;

async function addUserHall(discordId, hallName, minrepoUrl) {
    const hall = await insertUserHall(discordId, hallName, minrepoUrl);
    lastHallChangedAt = Date.now();
    return hall;
}

async function insertUserHall(discordId, hallName, minrepoUrl) {
    const cleanName = String(hallName).trim().slice(0, 80);
    const cleanUrl = normalizeMinrepoUrl(minrepoUrl);
    if (!usePostgres) {
        const hall = {
            id: localStore.nextHallId++,
            discord_id: discordId,
            hall_name: cleanName,
            minrepo_url: cleanUrl,
            created_at: new Date().toISOString()
        };
        localStore.user_halls.push(hall);
        saveLocalStore();
        return hall;
    }
    const { rows } = await pool.query(
        'INSERT INTO user_halls (discord_id, hall_name, minrepo_url) VALUES ($1, $2, $3) RETURNING id, discord_id, hall_name, minrepo_url, created_at',
        [discordId, cleanName, cleanUrl]
    );
    return rows[0];
}

async function updateUserHall(hallId, discordId, hallName, minrepoUrl) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;
    lastHallChangedAt = Date.now();

    const cleanName = String(hallName).trim().slice(0, 80);
    const cleanUrl = normalizeMinrepoUrl(minrepoUrl);
    if (!usePostgres) {
        const hall = localStore.user_halls.find(h => h.id === idNum && h.discord_id === discordId);
        if (!hall) return null;
        hall.hall_name = cleanName;
        hall.minrepo_url = cleanUrl;
        saveLocalStore();
        return hall;
    }
    const { rows } = await pool.query(
        'UPDATE user_halls SET hall_name = $1, minrepo_url = $2 WHERE id = $3 AND discord_id = $4 RETURNING id, discord_id, hall_name, minrepo_url, created_at',
        [cleanName, cleanUrl, idNum, discordId]
    );
    return rows[0] || null;
}

async function deleteUserHall(hallId, discordId) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return false;

    if (!usePostgres) {
        const before = localStore.user_halls.length;
        localStore.user_halls = localStore.user_halls.filter(h => !(h.id === idNum && h.discord_id === discordId));
        if (localStore.user_halls.length < before) {
            delete localStore.hall_floor_maps[idNum];
            saveLocalStore();
            return true;
        }
        return false;
    }
    const { rowCount } = await pool.query(
        'DELETE FROM user_halls WHERE id = $1 AND discord_id = $2',
        [idNum, discordId]
    );
    return rowCount > 0;
}

// ---------------- フロアマップ ----------------

async function getFloorMap(hallId) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;

    if (!usePostgres) {
        return localStore.hall_floor_maps[idNum] || null;
    }
    const { rows } = await pool.query(
        'SELECT hall_id, image_data, image_width, image_height, slots_json, updated_at FROM hall_floor_maps WHERE hall_id = $1',
        [idNum]
    );
    return rows[0] || null;
}

async function saveFloorMap(hallId, { image_data, image_width, image_height, slots_json }) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;

    const safeW = Number.isInteger(image_width) && image_width >= 0 ? image_width : 0;
    const safeH = Number.isInteger(image_height) && image_height >= 0 ? image_height : 0;
    const safeSlots = Array.isArray(slots_json) ? slots_json : [];

    if (!usePostgres) {
        const prev = localStore.hall_floor_maps[idNum];
        localStore.hall_floor_maps[idNum] = {
            hall_id: idNum,
            image_data: image_data ?? prev?.image_data ?? null,
            image_width: safeW || prev?.image_width || 0,
            image_height: safeH || prev?.image_height || 0,
            slots_json: safeSlots,
            updated_at: new Date().toISOString()
        };
        saveLocalStore();
        return localStore.hall_floor_maps[idNum];
    }
    const { rows } = await pool.query(`
        INSERT INTO hall_floor_maps (hall_id, image_data, image_width, image_height, slots_json, updated_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
        ON CONFLICT (hall_id)
        DO UPDATE SET
            image_data = COALESCE(EXCLUDED.image_data, hall_floor_maps.image_data),
            image_width = COALESCE(NULLIF(EXCLUDED.image_width, 0), hall_floor_maps.image_width),
            image_height = COALESCE(NULLIF(EXCLUDED.image_height, 0), hall_floor_maps.image_height),
            slots_json = EXCLUDED.slots_json,
            updated_at = NOW()
        RETURNING hall_id, image_data, image_width, image_height, slots_json, updated_at
    `, [idNum, image_data || null, safeW, safeH, JSON.stringify(safeSlots)]);
    return rows[0];
}

// ---------------- フロアマップ（台の配置） ----------------
// layout_json: { floors: [{ id, name, cells: [{num, x, y} | {blank, x, y}], labels, shapes, background }] }
// images_json: { フロアid: "data:image/...;base64,..." }（利用者が読み込んだ背景画像）

const crypto = require('node:crypto');
const imageVersion = s => crypto.createHash('md5').update(String(s)).digest('hex').slice(0, 12);

/** 配置と、背景画像の「版」（画像そのものは重いので返さない。{ フロアid: 版 }） */
async function getFloorLayout(hallId) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;
    if (!usePostgres) {
        const r = localStore.hall_floor_maps[idNum];
        if (!r) return null;
        const images = {};
        for (const [k, v] of Object.entries(r.images_json || {})) images[k] = imageVersion(v);
        return { layout_json: r.layout_json || null, images, slots_json: r.slots_json || [] };
    }
    const { rows } = await pool.query(`
        SELECT layout_json, slots_json,
               (SELECT COALESCE(jsonb_object_agg(key, left(md5(value), 12)), '{}'::jsonb)
                  FROM jsonb_each_text(COALESCE(images_json, '{}'::jsonb))) AS images
          FROM hall_floor_maps WHERE hall_id = $1
    `, [idNum]);
    return rows[0] || null;
}

/** フロア1つ分の背景画像（data URL）。無ければ null */
async function getFloorImage(hallId, floorId) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;
    if (!usePostgres) return localStore.hall_floor_maps[idNum]?.images_json?.[String(floorId)] || null;
    const { rows } = await pool.query(
        'SELECT images_json->>$2::text AS data FROM hall_floor_maps WHERE hall_id = $1',
        [idNum, String(floorId)]
    );
    return rows[0]?.data || null;
}

/** ある人が登録したホールの背景画像の合計の大きさ（文字数）。except のフロアは数えない */
async function getFloorImagesSize(discordId, exceptHallId, exceptFloorId) {
    if (!usePostgres) {
        let sum = 0;
        for (const h of localStore.user_halls.filter(x => x.discord_id === discordId)) {
            for (const [k, v] of Object.entries(localStore.hall_floor_maps[h.id]?.images_json || {})) {
                if (h.id === exceptHallId && k === String(exceptFloorId)) continue;
                sum += String(v).length;
            }
        }
        return sum;
    }
    const { rows } = await pool.query(`
        SELECT COALESCE(SUM(length(e.value)), 0)::bigint AS size
          FROM user_halls h
          JOIN hall_floor_maps f ON f.hall_id = h.id
          CROSS JOIN LATERAL jsonb_each_text(COALESCE(f.images_json, '{}'::jsonb)) e
         WHERE h.discord_id = $1 AND NOT (h.id = $2 AND e.key = $3::text)
    `, [discordId, exceptHallId, String(exceptFloorId)]);
    return Number(rows[0]?.size || 0);
}

async function saveFloorLayout(hallId, layout) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;
    // 配置から消えたフロアの背景画像は一緒に消す
    const floorIds = (layout?.floors || []).map(f => String(f.id));
    if (!usePostgres) {
        const prev = localStore.hall_floor_maps[idNum] || { hall_id: idNum, slots_json: [], images_json: {} };
        const images = {};
        for (const [k, v] of Object.entries(prev.images_json || {})) if (floorIds.includes(k)) images[k] = v;
        localStore.hall_floor_maps[idNum] = { ...prev, layout_json: layout, images_json: images, updated_at: new Date().toISOString() };
        saveLocalStore();
        return true;
    }
    await pool.query(`
        INSERT INTO hall_floor_maps (hall_id, layout_json, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (hall_id) DO UPDATE SET
            layout_json = EXCLUDED.layout_json,
            images_json = (SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
                             FROM jsonb_each(COALESCE(hall_floor_maps.images_json, '{}'::jsonb))
                            WHERE key = ANY($3::text[])),
            updated_at = NOW()
    `, [idNum, JSON.stringify(layout), floorIds]);
    return true;
}

/** フロア1つ分の背景画像を保存する（dataUrl が null なら消す） */
async function saveFloorImage(hallId, floorId, dataUrl) {
    const idNum = parsePositiveInt(hallId);
    if (!idNum) return null;
    const key = String(floorId);
    if (!usePostgres) {
        const prev = localStore.hall_floor_maps[idNum] || { hall_id: idNum, slots_json: [], images_json: {} };
        const images = { ...(prev.images_json || {}) };
        if (dataUrl) images[key] = dataUrl; else delete images[key];
        localStore.hall_floor_maps[idNum] = { ...prev, images_json: images, updated_at: new Date().toISOString() };
        saveLocalStore();
        return true;
    }
    if (dataUrl) {
        await pool.query(`
            INSERT INTO hall_floor_maps (hall_id, images_json, updated_at)
            VALUES ($1, jsonb_build_object($2::text, $3::text), NOW())
            ON CONFLICT (hall_id) DO UPDATE
               SET images_json = COALESCE(hall_floor_maps.images_json, '{}'::jsonb) || jsonb_build_object($2::text, $3::text),
                   updated_at = NOW()
        `, [idNum, key, dataUrl]);
    } else {
        await pool.query(
            'UPDATE hall_floor_maps SET images_json = COALESCE(images_json, \'{}\'::jsonb) - $2::text, updated_at = NOW() WHERE hall_id = $1',
            [idNum, key]
        );
    }
    return true;
}

// ---------------- フロアマップ用の日別データ ----------------

/** 台番号が数字の台だけ数え、差枚が無い（diffMissing）台は合計に入れない。/floor/day と同じ数え方 */
function computeDayTotals(units) {
    const list = (Array.isArray(units) ? units : []).filter(u => /^\d+$/.test(String(u?.unitNumber ?? '')));
    const diffs = list.filter(u => u.diffMissing !== true && typeof u.diff === 'number' && Number.isFinite(u.diff)).map(u => u.diff);
    return { n: list.length, total: diffs.reduce((a, b) => a + b, 0), plus: diffs.filter(v => v > 0).length };
}

/** 保存済みの日ごとの総差枚・台数・プラスの台数（カレンダー用）。{ 'YYYY-MM-DD': { n, total, plus } } */
async function getDailyTotals(hallUrl) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    if (!usePostgres) {
        const out = {};
        for (const c of Object.values(localStore.minrepo_daily_cache)) {
            if (normalizeMinrepoUrl(c.hall_url) !== normUrl) continue;
            const t = computeDayTotals(c.units_json);
            if (t.n) out[c.target_date] = t;
        }
        return out;
    }
    // まだ集計していない日（や、取り込み直された日）だけ、ここで一度だけ集計して覚えておく
    await pool.query(`
        UPDATE minrepo_daily_cache c
           SET totals_json = (
                   SELECT jsonb_build_object(
                       'n', COUNT(*),
                       'total', COALESCE(SUM(CASE WHEN jsonb_typeof(e->'diff') = 'number'
                                                   AND (e->>'diffMissing') IS DISTINCT FROM 'true'
                                                  THEN (e->>'diff')::numeric END), 0),
                       'plus', COUNT(*) FILTER (WHERE jsonb_typeof(e->'diff') = 'number'
                                                  AND (e->>'diffMissing') IS DISTINCT FROM 'true'
                                                  AND CASE WHEN jsonb_typeof(e->'diff') = 'number' THEN (e->>'diff')::numeric END > 0))
                     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.units_json) = 'array' THEN c.units_json ELSE '[]'::jsonb END) e
                    WHERE (e->>'unitNumber') ~ '^[0-9]+$'
               ),
               totals_at = c.fetched_at
         WHERE (c.hall_url = $1 OR c.hall_url = $2) AND c.totals_at IS DISTINCT FROM c.fetched_at
    `, [normUrl, hallUrl]);
    const { rows } = await pool.query(
        'SELECT target_date, totals_json FROM minrepo_daily_cache WHERE (hall_url = $1 OR hall_url = $2) AND totals_json IS NOT NULL',
        [normUrl, hallUrl]
    );
    const out = {};
    for (const r of rows) {
        const t = r.totals_json || {};
        if (Number(t.n) > 0) out[r.target_date] = { n: Number(t.n), total: Number(t.total) || 0, plus: Number(t.plus) || 0 };
    }
    return out;
}

/** ある台の、指定日から過去 n 日分（保存済みの日だけ）の機種と差枚 */
async function getUnitHistory(hallUrl, unitNumber, untilDate, n = 10) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    const num = String(unitNumber);
    const limit = Math.max(1, Math.min(60, Number(n) || 10));
    if (!usePostgres) {
        const rows = Object.values(localStore.minrepo_daily_cache)
            .filter(c => normalizeMinrepoUrl(c.hall_url) === normUrl && c.target_date <= untilDate
                && Array.isArray(c.units_json) && c.units_json.length)
            .sort((a, b) => b.target_date.localeCompare(a.target_date))
            .slice(0, limit);
        return rows.map(c => {
            const u = c.units_json.find(x => String(x.unitNumber) === num);
            return { date: c.target_date, m: u ? u.machineName : null, d: u && u.diffMissing !== true && typeof u.diff === 'number' ? u.diff : null, g: u ? u.games ?? null : null };
        });
    }
    const { rows } = await pool.query(`
        WITH d AS (
            SELECT DISTINCT ON (target_date) target_date, units_json
              FROM minrepo_daily_cache
             WHERE (hall_url = $1 OR hall_url = $2) AND target_date <= $3
               AND jsonb_typeof(units_json) = 'array' AND jsonb_array_length(units_json) > 0
             ORDER BY target_date DESC
             LIMIT $4
        )
        SELECT d.target_date, x.e
          FROM d
          LEFT JOIN LATERAL (
              SELECT e FROM jsonb_array_elements(d.units_json) e WHERE e->>'unitNumber' = $5 LIMIT 1
          ) x ON true
         ORDER BY d.target_date DESC
    `, [normUrl, hallUrl, untilDate, limit, num]);
    return rows.map(r => ({
        date: r.target_date,
        m: r.e ? r.e.machineName : null,
        d: r.e && r.e.diffMissing !== true && typeof r.e.diff === 'number' ? r.e.diff : null,
        g: r.e ? r.e.games ?? null : null
    }));
}

// ---------------- みんレポ日別キャッシュ ----------------

async function getDailyCache(hallUrl, targetDate) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    const key = `${normUrl}__${targetDate}`;
    if (!usePostgres) {
        return localStore.minrepo_daily_cache[key] || localStore.minrepo_daily_cache[`${hallUrl}__${targetDate}`] || null;
    }
    const { rows } = await pool.query(
        'SELECT hall_url, target_date, article_url, units_json, fetched_at FROM minrepo_daily_cache WHERE (hall_url = $1 OR hall_url = $2) AND target_date = $3 LIMIT 1',
        [normUrl, hallUrl, targetDate]
    );
    return rows[0] || null;
}

async function saveDailyCache(hallUrl, targetDate, articleUrl, unitsJson) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    const key = `${normUrl}__${targetDate}`;
    if (!usePostgres) {
        localStore.minrepo_daily_cache[key] = {
            hall_url: normUrl,
            target_date: targetDate,
            article_url: articleUrl,
            units_json: unitsJson,
            fetched_at: new Date().toISOString()
        };
        saveLocalStore();
        return;
    }
    // 集計（totals_json）は次にカレンダーを開いたときに付け直される（totals_at と fetched_at がずれるため）
    await pool.query(`
        INSERT INTO minrepo_daily_cache (hall_url, target_date, article_url, units_json, fetched_at)
        VALUES ($1, $2, $3, $4::jsonb, NOW())
        ON CONFLICT (hall_url, target_date)
        DO UPDATE SET
            article_url = EXCLUDED.article_url,
            units_json = EXCLUDED.units_json,
            fetched_at = NOW()
    `, [normUrl, targetDate, articleUrl, JSON.stringify(unitsJson)]);
}

async function getCachedDates(hallUrl) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    if (!usePostgres) {
        const set = new Set(
            Object.values(localStore.minrepo_daily_cache)
                .filter(c => normalizeMinrepoUrl(c.hall_url) === normUrl)
                .map(c => c.target_date)
        );
        return Array.from(set).sort().reverse();
    }
    const { rows } = await pool.query(
        'SELECT DISTINCT target_date FROM minrepo_daily_cache WHERE hall_url = $1 OR hall_url = $2 ORDER BY target_date DESC',
        [normUrl, hallUrl]
    );
    return rows.map(r => r.target_date);
}

/**
 * キャッシュ済みの日付と記事URL（新しい順）。みんレポに直接届かないサーバー（Render）で
 * 記事一覧の代わりに使う → [{ date, url }]
 */
async function getCachedArticles(hallUrl) {
    const normUrl = normalizeMinrepoUrl(hallUrl);
    if (!usePostgres) {
        const byDate = new Map();
        for (const c of Object.values(localStore.minrepo_daily_cache)) {
            if (normalizeMinrepoUrl(c.hall_url) === normUrl && !byDate.has(c.target_date)) {
                byDate.set(c.target_date, { date: c.target_date, url: c.article_url });
            }
        }
        return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
    }
    const { rows } = await pool.query(
        `SELECT DISTINCT ON (target_date) target_date, article_url
           FROM minrepo_daily_cache WHERE hall_url = $1 OR hall_url = $2
          ORDER BY target_date DESC`,
        [normUrl, hallUrl]
    );
    return rows.map(r => ({ date: r.target_date, url: r.article_url }));
}

// ---------------- システム永続状態（スケジューラ最終実行日など） ----------------

/**
 * 取り込み状況（いちばん新しい日付・最後に保存した時刻・保存件数）。ヘルスチェック用
 */
async function getCollectionStatus() {
    if (!usePostgres) {
        const rows = Object.values(localStore.minrepo_daily_cache);
        const latestDate = rows.map(r => r.target_date).sort().pop() || null;
        const lastSavedAt = rows.map(r => r.fetched_at).filter(Boolean).sort().pop() || null;
        return { latestDate, lastSavedAt, savedDays: rows.length };
    }
    const { rows } = await pool.query(
        'SELECT MAX(target_date) AS latest_date, MAX(fetched_at) AS last_saved_at, COUNT(*)::int AS saved_days FROM minrepo_daily_cache'
    );
    const r = rows[0] || {};
    return { latestDate: r.latest_date || null, lastSavedAt: r.last_saved_at || null, savedDays: r.saved_days || 0 };
}

async function getSystemState(key) {
    if (!usePostgres) {
        return localStore.system_state?.[key] || null;
    }
    const { rows } = await pool.query('SELECT value_json FROM system_state WHERE key = $1', [key]);
    return rows[0]?.value_json || null;
}

async function setSystemState(key, valueObj) {
    if (!usePostgres) {
        if (!localStore.system_state) localStore.system_state = {};
        localStore.system_state[key] = valueObj;
        saveLocalStore();
        return;
    }
    await pool.query(`
        INSERT INTO system_state (key, value_json, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (key)
        DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()
    `, [key, JSON.stringify(valueObj)]);
}

/**
 * 全メンバーが登録している活動ホール一覧を取得する（登録ユーザー名・アバター・最新キャッシュ日付き）
 */
async function getAllSharedHalls() {
    if (!usePostgres) {
        return localStore.user_halls.map(h => {
            const owner = localStore.users[h.discord_id];
            const normHallUrl = normalizeMinrepoUrl(h.minrepo_url);
            const dates = Object.values(localStore.minrepo_daily_cache)
                .filter(c => normalizeMinrepoUrl(c.hall_url) === normHallUrl)
                .map(c => c.target_date)
                .sort()
                .reverse();
            return {
                ...h,
                owner_name: owner?.username || 'メンバー',
                owner_avatar: owner?.avatar || null,
                latest_cached_date: dates[0] || null,
                has_floor_map: Boolean(localStore.hall_floor_maps[h.id]?.layout_json || localStore.hall_floor_maps[h.id]?.slots_json?.length)
            };
        }).sort((a, b) => b.id - a.id).slice(0, 100);
    }

    const { rows } = await pool.query(`
        SELECT
            h.id,
            h.discord_id,
            h.hall_name,
            h.minrepo_url,
            h.created_at,
            COALESCE(u.username, 'メンバー') AS owner_name,
            u.avatar AS owner_avatar,
            (SELECT MAX(c.target_date) FROM minrepo_daily_cache c WHERE RTRIM(c.hall_url, '/') = RTRIM(h.minrepo_url, '/')) AS latest_cached_date,
            EXISTS(
                SELECT 1 FROM hall_floor_maps f
                WHERE f.hall_id = h.id AND (f.layout_json IS NOT NULL OR jsonb_array_length(f.slots_json) > 0)
            ) AS has_floor_map
        FROM user_halls h
        LEFT JOIN users u ON u.discord_id = h.discord_id
        ORDER BY h.id DESC
        LIMIT 100
    `);
    return rows;
}

/**
 * 全ユーザーが登録しているユニークなホールURL一覧を取得する（毎日8:00自動取得用）
 */
async function getAllDistinctHallUrls() {
    if (!usePostgres) {
        const map = new Map();
        for (const h of localStore.user_halls) {
            const norm = normalizeMinrepoUrl(h.minrepo_url);
            if (norm && !map.has(norm)) {
                map.set(norm, h.hall_name);
            }
        }
        return Array.from(map.entries()).map(([minrepo_url, hall_name]) => ({ minrepo_url, hall_name }));
    }
    const { rows } = await pool.query('SELECT id, minrepo_url, hall_name FROM user_halls ORDER BY id ASC');
    const map = new Map();
    for (const r of rows) {
        const norm = normalizeMinrepoUrl(r.minrepo_url);
        if (norm && !map.has(norm)) {
            map.set(norm, r.hall_name);
        }
    }
    return Array.from(map.entries()).map(([minrepo_url, hall_name]) => ({ minrepo_url, hall_name }));
}

module.exports = {
    getLastHallChangedAt,
    requestYesterdayFetch,
    getFetchRequestedAt,
    getCollectionStatus,
    initDb,
    isPostgresEnabled: () => usePostgres,
    getGuildSettings,
    saveGuildSettings,
    upsertUser,
    getUser,
    getUserHalls,
    getAllSharedHalls,
    getHallById,
    addUserHall,
    updateUserHall,
    deleteUserHall,
    getFloorMap,
    saveFloorMap,
    getFloorLayout,
    saveFloorLayout,
    saveFloorImage,
    getFloorImage,
    getFloorImagesSize,
    getDailyTotals,
    getUnitHistory,
    getDailyCache,
    saveDailyCache,
    getCachedDates,
    getCachedArticles,
    getAllDistinctHallUrls,
    getSystemState,
    setSystemState
};
