const { isMachineMatch } = require('../data/machines');
const { analyzeUnitMetrics } = require('./slotCalculator');
const { getRecentHallData, getHallUnitsForDate } = require('./minrepoScraper');

function parseFiniteOrDefault(val, defaultVal) {
    if (val === undefined || val === null || val === '') return defaultVal;
    const num = Number(val);
    return Number.isFinite(num) ? num : defaultVal;
}

/**
 * ホールの前日へこみ台／連日へこみ台を解析して抽出する
 */
async function analyzeHallHekomi(hallUrl, options = {}) {
    const mode = options.mode === 'consecutive' ? 'consecutive' : 'yesterday';
    const rawDays = parseFiniteOrDefault(options.days, mode === 'yesterday' ? 1 : 3);
    const days = Math.min(Math.max(Math.round(rawDays), 1), 7);
    const machineQuery = options.machineQuery || 'all';
    const maxDiff = parseFiniteOrDefault(options.maxDiff, -1000);
    const minGames = Math.max(0, parseFiniteOrDefault(options.minGames, 1000));
    const sortBy = options.sortBy || (mode === 'consecutive' ? 'consecutive' : 'totalDiff');
    const limit = Math.min(Math.max(Math.round(parseFiniteOrDefault(options.limit, 20)), 1), 100);

    const fetchDays = mode === 'yesterday' ? 1 : days;
    const dailyList = await getRecentHallData(hallUrl, fetchDays);

    if (!dailyList || dailyList.length === 0) {
        return {
            dates: [],
            totalMatched: 0,
            units: []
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
        const latestDay = entry.daily.find(d => d.date === dates[0]);
        if (!latestDay) continue;

        // 機種フィルタリング（最新日の機種名で照合）
        if (!isMachineMatch(machineQuery, latestDay.machineName)) continue;

        // 最低G数フィルタ（最新日のG数）
        if (latestDay.games < minGames) continue;

        // 連続マイナス日数・連続マイナス期間中の累計差枚を計算
        // 新台入替で過去日に別機種が設置されていた場合はそこで連続判定を打ち切る
        let consecutiveMinusDays = 0;
        let consecutiveDiff = 0;
        let consecutiveGames = 0;
        const sameMachineDaily = [];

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
                if (mode === 'yesterday') sameMachineDaily.push(d);
                break;
            }
        }

        const effectiveDiff = mode === 'consecutive' ? consecutiveDiff : latestDay.diff;
        const effectiveGames = mode === 'consecutive' ? consecutiveGames : latestDay.games;

        if (mode === 'yesterday') {
            if (latestDay.diff > maxDiff) continue;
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
            daily: sameMachineDaily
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
        units: analyzedUnits
    };
}

module.exports = {
    analyzeHallHekomi,
    getAnalyzedUnitsForDate
};
