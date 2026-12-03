const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { parsePositiveInt } = require('../utils/urlValidator');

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
    nextHallId: 1
};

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
        connectionString: dbUrl,
        ssl: isLocalHost ? false : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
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

async function addUserHall(discordId, hallName, minrepoUrl) {
    const cleanName = String(hallName).trim().slice(0, 80);
    const cleanUrl = String(minrepoUrl).trim();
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

    const cleanName = String(hallName).trim().slice(0, 80);
    const cleanUrl = String(minrepoUrl).trim();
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

// ---------------- みんレポ日別キャッシュ ----------------

async function getDailyCache(hallUrl, targetDate) {
    const key = `${hallUrl}__${targetDate}`;
    if (!usePostgres) {
        return localStore.minrepo_daily_cache[key] || null;
    }
    const { rows } = await pool.query(
        'SELECT hall_url, target_date, article_url, units_json, fetched_at FROM minrepo_daily_cache WHERE hall_url = $1 AND target_date = $2',
        [hallUrl, targetDate]
    );
    return rows[0] || null;
}

async function saveDailyCache(hallUrl, targetDate, articleUrl, unitsJson) {
    const key = `${hallUrl}__${targetDate}`;
    if (!usePostgres) {
        localStore.minrepo_daily_cache[key] = {
            hall_url: hallUrl,
            target_date: targetDate,
            article_url: articleUrl,
            units_json: unitsJson,
            fetched_at: new Date().toISOString()
        };
        saveLocalStore();
        return;
    }
    await pool.query(`
        INSERT INTO minrepo_daily_cache (hall_url, target_date, article_url, units_json, fetched_at)
        VALUES ($1, $2, $3, $4::jsonb, NOW())
        ON CONFLICT (hall_url, target_date)
        DO UPDATE SET
            article_url = EXCLUDED.article_url,
            units_json = EXCLUDED.units_json,
            fetched_at = NOW()
    `, [hallUrl, targetDate, articleUrl, JSON.stringify(unitsJson)]);
}

async function getCachedDates(hallUrl) {
    if (!usePostgres) {
        return Object.values(localStore.minrepo_daily_cache)
            .filter(c => c.hall_url === hallUrl)
            .map(c => c.target_date)
            .sort()
            .reverse();
    }
    const { rows } = await pool.query(
        'SELECT target_date FROM minrepo_daily_cache WHERE hall_url = $1 ORDER BY target_date DESC',
        [hallUrl]
    );
    return rows.map(r => r.target_date);
}

module.exports = {
    initDb,
    isPostgresEnabled: () => usePostgres,
    getGuildSettings,
    saveGuildSettings,
    upsertUser,
    getUser,
    getUserHalls,
    getHallById,
    addUserHall,
    updateUserHall,
    deleteUserHall,
    getFloorMap,
    saveFloorMap,
    getDailyCache,
    saveDailyCache,
    getCachedDates
};
