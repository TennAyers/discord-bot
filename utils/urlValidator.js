/**
 * みんレポURLの厳密な検証（SSRF対策）と共通バリデーションユーティリティ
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

function parsePositiveInt(val) {
    const num = Number(val);
    if (!Number.isInteger(num) || num <= 0) return null;
    return num;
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
    parsePositiveInt,
    normalizeUnitNumber
};
