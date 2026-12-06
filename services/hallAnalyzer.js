const db = require('../db');
const { isMachineMatch, normalizeText } = require('../data/machines');
const { analyzeUnitMetrics } = require('./slotCalculator');
const { getRecentHallData, getHallUnitsForDate, fetchHallArticleList, collectHallDataByDateRange } = require('./minrepoScraper');

function parseFiniteOrDefault(val, defaultVal) {
    if (val === undefined || val === null || val === '') return defaultVal;
    const num = Number(val);
    return Number.isFinite(num) ? num : defaultVal;
}

/**
 * ホールの前日へこみ台／連日へこみ台／指定日／指定期間を解析して抽出する
 */
async function analyzeHallHekomi(hallUrl, options = {}) {
    const allowedModes = ['yesterday', 'consecutive', 'date', 'range'];
    const mode = allowedModes.includes(options.mode) ? options.mode : 'yesterday';
    const rawDays = parseFiniteOrDefault(options.days, mode === 'yesterday' ? 1 : 3);
    const days = Math.min(Math.max(Math.round(rawDays), 1), 7);
    const machineQuery = options.machineQuery || 'all';
    const maxDiff = parseFiniteOrDefault(options.maxDiff, -1000);
    const minGames = Math.max(0, parseFiniteOrDefault(options.minGames, 1000));
    const sortBy = options.sortBy || (mode === 'consecutive' ? 'consecutive' : 'totalDiff');
    // limit: 'all' なら条件に合う台をすべて返す（Web で機種を選んだとき）
    const limit = options.limit === 'all'
        ? Infinity
        : Math.min(Math.max(Math.round(parseFiniteOrDefault(options.limit, 20)), 1), 100);

    let dailyList = [];
    if (mode === 'date' && options.startDate) {
        const oneDay = await getHallUnitsForDate(hallUrl, String(options.startDate));
        if (oneDay.units && oneDay.units.length > 0) dailyList = [oneDay];
    } else if (mode === 'range' && options.startDate && options.endDate) {
        const collected = await collectHallDataByDateRange(hallUrl, String(options.startDate), String(options.endDate), 14);
        dailyList = collected.dailyList.filter(d => d.units && d.units.length > 0);
    } else {
        const fetchDays = mode === 'yesterday' ? 1 : days;
        dailyList = await getRecentHallData(hallUrl, fetchDays);
    }

    if (!dailyList || dailyList.length === 0) {
        // 対象日のデータがまだ取り込まれていない（Render は保存済みの分だけで答えるため）
        return {
            dates: [],
            totalMatched: 0,
            units: [],
            noData: true
        };
    }

    // 日付降順（index 0 が最新日＝前日）
    const dates = dailyList.map(d => d.date);

    // 台番ごとに日別データを集約
    const unitHistoryMap = new Map();

    for (const dayData of dailyList) {
        for (const u of dayData.units) {
            if (!unitHistoryMap.has(u.unitNumber)) {
                unitHistoryMap.set(u.unitNumber, {
                    unitNumber: u.unitNumber,
                    daily: []
                });
            }
            const entry = unitHistoryMap.get(u.unitNumber);
            entry.daily.push({
                date: dayData.date,
                ...analyzeUnitMetrics(u)
            });
        }
    }

    const results = [];

    for (const entry of unitHistoryMap.values()) {
        // 期間累計モードでは最終日に休止/欠損した台も最新出現日を代表機種として集計対象にする
        const sortedDaily = [...entry.daily].sort((a, b) => b.date.localeCompare(a.date));
        const latestDay = mode === 'range'
            ? sortedDaily[0]
            : entry.daily.find(d => d.date === dates[0]);
        if (!latestDay) continue;

        // 機種フィルタリング（代表日の機種名で照合）
        if (!isMachineMatch(machineQuery, latestDay.machineName)) continue;

        // 連続マイナス日数・期間集計
        let consecutiveMinusDays = 0;
        let consecutiveDiff = 0;
        let consecutiveGames = 0;
        let rangeDiff = 0;
        let rangeGames = 0;
        const sameMachineDaily = [];
        const rangeDaily = [];

        for (const dateStr of dates) {
            const d = entry.daily.find(x => x.date === dateStr);
            if (!d) continue;
            if (!isMachineMatch(latestDay.machineName, d.machineName)) continue;
            rangeDaily.push(d);
            rangeDiff += d.diff;
            rangeGames += d.games;
        }

        for (const dateStr of dates) {
            const d = entry.daily.find(x => x.date === dateStr);
            if (!d) break;
            if (!isMachineMatch(latestDay.machineName, d.machineName)) break;
            if (d.diff < 0) {
                sameMachineDaily.push(d);
                consecutiveMinusDays++;
                consecutiveDiff += d.diff;
                consecutiveGames += d.games;
            } else {
                if (mode === 'yesterday' || mode === 'date') sameMachineDaily.push(d);
                break;
            }
        }

        const effectiveDiff = mode === 'consecutive'
            ? consecutiveDiff
            : (mode === 'range' ? rangeDiff : latestDay.diff);
        const effectiveGames = mode === 'consecutive'
            ? consecutiveGames
            : (mode === 'range' ? rangeGames : latestDay.games);

        // 最低G数フィルタ（期間モードは期間累計G数、それ以外は最新日G数で判定）
        const gamesForFilter = mode === 'range' ? rangeGames : latestDay.games;
        if (gamesForFilter < minGames) continue;

        // 差枚が隠れていて分からない台は判定できないので外す（0 として数えると誤判定になる）
        if (latestDay.diffMissing) continue;

        if (mode === 'yesterday' || mode === 'date') {
            if (latestDay.diff > maxDiff) continue;
        } else if (mode === 'range') {
            if (rangeDiff > maxDiff) continue;
        } else {
            if (consecutiveMinusDays < 2) continue;
            if (consecutiveDiff > maxDiff) continue;
        }

        results.push({
            unitNumber: entry.unitNumber,
            machineName: latestDay.machineName,
            canonicalMachineName: latestDay.canonicalMachineName,
            series: latestDay.series,
            latest: latestDay,
            consecutiveMinusDays,
            totalDiff: effectiveDiff,
            totalGames: effectiveGames,
            daily: mode === 'range' ? rangeDaily : sameMachineDaily
        });
    }

    results.sort((a, b) => {
        if (sortBy === 'consecutive') {
            if (b.consecutiveMinusDays !== a.consecutiveMinusDays) {
                return b.consecutiveMinusDays - a.consecutiveMinusDays;
            }
            return a.totalDiff - b.totalDiff;
        }
        if (sortBy === 'yesterdayDiff') {
            return a.latest.diff - b.latest.diff;
        }
        return a.totalDiff - b.totalDiff;
    });

    return {
        dates,
        totalMatched: results.length,
        units: results.slice(0, limit)
    };
}

/**
 * 特定日の全設置台データを解析指標付きで取得する（フロアマップ・カレンダー表示用）
 */
async function getAnalyzedUnitsForDate(hallUrl, targetDate) {
    const dayData = await getHallUnitsForDate(hallUrl, targetDate);
    const analyzedUnits = dayData.units.map(u => analyzeUnitMetrics(u));
    return {
        date: dayData.date,
        articleUrl: dayData.articleUrl,
        fromCache: dayData.fromCache,
        notCollected: !!dayData.notCollected,
        units: analyzedUnits
    };
}

/**
 * 新規フロアマップ生成用：最新日の全台データを取得し、機種ごとの連続台番ブロック（島候補）を生成する
 * 最新日が0台または一覧取得障害時は次記事・DBキャッシュ最新日へフォールバックする
 */
async function getHallLayoutSeed(hallUrl) {
    let dayData = null;

    try {
        const articles = await fetchHallArticleList(hallUrl, 5);
        for (const art of (articles || [])) {
            const d = await getHallUnitsForDate(hallUrl, art.date, art.url, art.preloadedUnits || null);
            if (d.units && d.units.length > 0) {
                dayData = d;
                break;
            }
        }
    } catch (err) {
        console.warn('[getHallLayoutSeed live fetch failed, fallback to cache]', err.message);
    }

    if (!dayData) {
        const cachedDates = await db.getCachedDates(hallUrl);
        for (const dt of cachedDates.slice(0, 5)) {
            const cached = await db.getDailyCache(hallUrl, dt);
            if (cached && Array.isArray(cached.units_json) && cached.units_json.length > 0) {
                dayData = { date: dt, units: cached.units_json, fromCache: true };
                break;
            }
        }
    }

    if (!dayData) {
        return { date: null, totalUnits: 0, units: [], blocks: [] };
    }

    const analyzedUnits = (dayData.units || []).map(u => analyzeUnitMetrics(u));

    // 台番の数値昇順でソート
    const sorted = [...analyzedUnits].sort((a, b) => {
        const na = parseInt(a.unitNumber, 10);
        const nb = parseInt(b.unitNumber, 10);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return String(a.unitNumber).localeCompare(String(b.unitNumber));
    });

    // 同一機種（正規化比較）＆連続台番（厳密昇順かつ差3以内）ごとに島候補ブロックへグループ化
    const blocks = [];
    let current = null;

    for (const u of sorted) {
        const num = parseInt(u.unitNumber, 10);
        const normName = normalizeText(u.canonicalMachineName);
        const sameMachine = current && (current._normName === normName || isMachineMatch(current.canonicalName, u.machineName));
        const nearUnit = current && !Number.isNaN(num) && !Number.isNaN(current._lastNum) && num > current._lastNum && (num - current._lastNum) <= 3;

        if (sameMachine && nearUnit) {
            current.unitNumbers.push(String(u.unitNumber));
            current.endUnit = String(u.unitNumber);
            current.count = current.unitNumbers.length;
            current._lastNum = num;
        } else {
            current = {
                id: `blk_${blocks.length + 1}`,
                machineName: u.machineName,
                canonicalName: u.canonicalMachineName,
                series: u.series,
                count: 1,
                startUnit: String(u.unitNumber),
                endUnit: String(u.unitNumber),
                unitNumbers: [String(u.unitNumber)],
                _lastNum: num,
                _normName: normName
            };
            blocks.push(current);
        }
    }

    const cleanBlocks = blocks.map(({ _lastNum, _normName, ...rest }) => rest);

    return {
        date: dayData.date,
        fromCache: dayData.fromCache,
        totalUnits: sorted.length,
        units: sorted,
        blocks: cleanBlocks
    };
}

module.exports = {
    analyzeHallHekomi,
    getAnalyzedUnitsForDate,
    getHallLayoutSeed
};
