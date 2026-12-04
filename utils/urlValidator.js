/**
 * みんレポURLの厳密な検証（SSRF対策）・正規化・日付/数値バリデーション
 */

function isValidMinrepoUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0 || trimmed.length > 500) return false;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        if (parsed.username || parsed.password || parsed.port) return false;
        const host = parsed.hostname.toLowerCase();
        return host === 'min-repo.com' || host.endsWith('.min-repo.com');
    } catch {
        return false;
    }
}

/**
 * みんレポURLを正規化（ホスト小文字化・ハッシュ除去・末尾スラッシュ統一）してキャッシュ重複を防ぐ
 */
function normalizeMinrepoUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    try {
        const parsed = new URL(trimmed);
        parsed.hostname = parsed.hostname.toLowerCase();
        parsed.hash = '';
        if (!parsed.pathname.endsWith('/')) {
            parsed.pathname += '/';
        }
        return parsed.toString();
    } catch {
        return trimmed;
    }
}

function parsePositiveInt(val) {
    const num = Number(val);
    if (!Number.isInteger(num) || num <= 0) return null;
    return num;
}

/**
 * YYYY-MM-DD 形式かつ実在する日付（2026-02-31等を除外）か検証する
 */
function isValidDateString(str) {
    if (typeof str !== 'string') return false;
    const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === mo && dt.getUTCDate() === d;
}

function normalizeUnitNumber(raw) {
    if (raw === null || raw === undefined) return '';
    const s = String(raw).trim();
    if (/^\d+$/.test(s)) {
        return String(parseInt(s, 10));
    }
    return s;
}

module.exports = {
    isValidMinrepoUrl,
    normalizeMinrepoUrl,
    parsePositiveInt,
    isValidDateString,
    normalizeUnitNumber
};
