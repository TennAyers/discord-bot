const { isMachineMatch } = require('../data/machines');
const { analyzeUnitMetrics } = require('./slotCalculator');
const { getRecentHallData, getHallUnitsForDate } = require('./minrepoScraper');

/**
 * ホールの前日へこみ台／連日へこみ台を解析して抽出する
 * @param {string} hallUrl みんレポのホールURL
 * @param {object} options 検索条件
 *   - mode: 'yesterday' | 'consecutive'
 *   - days: 連日判定の対象日数（デフォルト3、最大7）
 *   - machineQuery: 機種名またはID（未指定・'all' なら全機種）
 *   - maxDiff: へこみ判定の差枚上限（デフォルト -1000、例: 0 ならマイナス全般）
 *   - minGames: 最低G数（デフォルト 1000）
 *   - sortBy: 'consecutive' | 'totalDiff' | 'yesterdayDiff'
 *   - limit: 返却上限件数（デフォルト 20）
 */
async function analyzeHallHekomi(hallUrl, options = {}) {
    const mode = options.mode || 'yesterday';
    const days = Math.min(Math.max(Number(options.days) || (mode === 'yesterday' ? 1 : 3), 1), 7);
    const machineQuery = options.machineQuery || 'all';
    const maxDiff = options.maxDiff !== undefined && options.maxDiff !== '' ? Number(options.maxDiff) : -1000;
    const minGames = options.minGames !== undefined && options.minGames !== '' ? Number(options.minGames) : 1000;
    const sortBy = options.sortBy || (mode === 'consecutive' ? 'consecutive' : 'totalDiff');
    const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 100);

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
                    latestMachineName: u.machineName,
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
        // 最新日（前日）のデータが存在しない台はスキップ
        const latestDay = entry.daily.find(d => d.date === dates[0]);
        if (!latestDay) continue;

        // 機種フィルタリング（最新日の機種名で照合）
        if (!isMachineMatch(machineQuery, latestDay.machineName)) continue;

        // 最低G数フィルタ（最新日のG数）
        if (latestDay.games < minGames) continue;

        // 差枚が隠れていて分からない台は判定できないので外す（0 として数えると誤判定になる）
        if (latestDay.diffMissing) continue;

        // 連続マイナス日数の計算（最新日から遡る）
        let consecutiveMinusDays = 0;
        let totalDiff = 0;
        let totalGames = 0;

        for (const dateStr of dates) {
            const d = entry.daily.find(x => x.date === dateStr);
            if (!d) break;
            totalDiff += d.diff;
            totalGames += d.games;
            if (d.diff < 0) {
                consecutiveMinusDays++;
            } else {
                break;
            }
        }

        // 累計差枚（取得できた全対象日分）
        const sumDiffAll = entry.daily.reduce((acc, d) => acc + d.diff, 0);
        const sumGamesAll = entry.daily.reduce((acc, d) => acc + d.games, 0);

        if (mode === 'yesterday') {
            if (latestDay.diff > maxDiff) continue;
        } else {
            // 連日へこみモード: 2日以上連続マイナス かつ 累計差枚が maxDiff 以下
            if (consecutiveMinusDays < 2) continue;
            if (sumDiffAll > maxDiff) continue;
        }

        results.push({
            unitNumber: entry.unitNumber,
            machineName: latestDay.machineName,
            canonicalMachineName: latestDay.canonicalMachineName,
            series: latestDay.series,
            latest: latestDay,
            consecutiveMinusDays,
            totalDiff: sumDiffAll,
            totalGames: sumGamesAll,
            daily: entry.daily
        });
    }

    // ソート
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
