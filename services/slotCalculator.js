const { findMachineSpec } = require('../data/machines');

/**
 * 確率（1/X の X）を安全にフォーマットする
 */
function calcDenom(games, count) {
    if (!games || games <= 0 || !count || count <= 0) return null;
    return Number((games / count).toFixed(2));
}

/**
 * 機械割（出率 %）を算出する
 */
function calcPayoutRate(games, diffCoins) {
    if (!games || games <= 0 || typeof diffCoins !== 'number') return null;
    const totalIn = games * 3;
    const totalOut = totalIn + diffCoins;
    return Number(((totalOut / totalIn) * 100).toFixed(2));
}

/**
 * ジャグラーシリーズのぶどう確率を逆算する
 * IN = 3 * G, OUT = IN + 差枚
 * ぶどう枚数 = OUT - (BB * bb獲得) - (RB * rb獲得) - (G / replayProb * 3) - (G / cherryProb * 2)
 */
function reverseCalculateJugglerGrape(spec, games, diffCoins, bb, rb) {
    if (!spec || spec.series !== 'juggler' || !games || games < 100) return null;
    const p = spec.payouts;
    const totalIn = games * 3;
    const totalOut = totalIn + diffCoins;
    const bonusOut = (bb * p.bb) + (rb * p.rb);
    const replayOut = (games / p.replayProb) * 3;
    const cherryOut = (games / p.cherryProb) * p.cherry;

    const grapeCoins = totalOut - bonusOut - replayOut - cherryOut;
    const grapeCount = grapeCoins / p.mainSmall;
    if (grapeCount <= 0) {
        return { count: 0, prob: null, note: '算出不可（マイナスまたは極端な値）' };
    }
    const prob = Number((games / grapeCount).toFixed(2));
    return {
        count: Math.round(grapeCount),
        prob,
        label: `1/${prob.toFixed(2)}`
    };
}

/**
 * ハナハナシリーズのベル確率を3パターンで逆算する
 * 1. loose（適当押し）: スイカ・チェリーをほぼ取りこぼす前提（小役控除なし）
 * 2. cherry（チェリー狙い）: チェリーのみ奪取、スイカは考慮しない
 * 3. perfect（完全攻略）: チェリー・スイカともに100%奪取
 */
function reverseCalculateHanahanaBell(spec, games, diffCoins, bb, rb) {
    if (!spec || spec.series !== 'hanahana' || !games || games < 100) return null;
    const p = spec.payouts;
    const totalIn = games * 3;
    const totalOut = totalIn + diffCoins;
    const bonusOut = (bb * p.bb) + (rb * p.rb);
    const replayOut = (games / p.replayProb) * 3;
    const cherryOut = (games / p.cherryProb) * p.cherry;
    const watermelonOut = (games / p.watermelonProb) * p.watermelon;

    const calcMode = (extraDeduct) => {
        const bellCoins = totalOut - bonusOut - replayOut - extraDeduct;
        const bellCount = bellCoins / p.mainSmall;
        if (bellCount <= 0) return { count: 0, prob: null, label: '算出不可' };
        const prob = Number((games / bellCount).toFixed(2));
        return {
            count: Math.round(bellCount),
            prob,
            label: `1/${prob.toFixed(2)}`
        };
    };

    return {
        bellPayout: p.mainSmall,
        watermelonPayout: p.watermelon,
        cherryPayout: p.cherry,
        loose: calcMode(0),
        cherry: calcMode(cherryOut),
        perfect: calcMode(cherryOut + watermelonOut)
    };
}

/**
 * 正規近似に基づく項目別適合度スコア（0〜100点）を計算する
 * observedProbDenom: 実測の分母（例: 1/240 -> 240）
 * expectedProbDenom: 理論値の分母（例: 1/255 -> 255）
 * games: 回転数
 */
function calcProbFitScore(games, observedCount, expectedDenom) {
    if (!games || games <= 0 || !expectedDenom || expectedDenom <= 0) return null;
    const p = 1 / expectedDenom;
    const mean = games * p;
    const std = Math.sqrt(games * p * (1 - p));
    if (std <= 0) return 50;
    const z = Math.abs(observedCount - mean) / std;
    // z=0 で 100点、z=2 で約 37点、z=3 で約 11点
    return Math.round(Math.exp(-0.25 * z * z) * 100);
}

/**
 * 機械割（出率）の適合度スコア（0〜100点）
 */
function calcRateFitScore(games, observedRate, expectedRate) {
    if (!games || games <= 0 || observedRate === null || !expectedRate) return null;
    // 回転数が少ないほど出率のブレが大きい（目安: 1000Gで±10%、8000Gで±3.5%）
    const sigma = 10 / Math.sqrt(Math.max(games, 500) / 1000);
    const z = Math.abs(observedRate - expectedRate) / sigma;
    return Math.round(Math.exp(-0.25 * z * z) * 100);
}

/**
 * 項目別スコアから各設定の期待度と推定設定を算出する
 */
function estimateSetting(spec, { games, diffCoins, bb, rb, mainSmallResult }) {
    if (!spec || !spec.specs || !spec.settingLevels || !games || games < 300) {
        return null;
    }

    const totalBonus = (bb || 0) + (rb || 0);
    const observedRate = calcPayoutRate(games, diffCoins);
    // ハナハナはチェリー狙い基準、ジャグラーはぶどう逆算値を小役スコアに使用
    const smallCount = spec.series === 'juggler'
        ? mainSmallResult?.count
        : (spec.series === 'hanahana' ? mainSmallResult?.cherry?.count : null);

    const settingScores = [];

    for (const level of spec.settingLevels) {
        const s = spec.specs[level];
        if (!s) continue;

        const breakdown = {};
        let weightedSum = 0;
        let weightTotal = 0;

        // BBスコア
        if (s.bb && typeof bb === 'number') {
            const sc = calcProbFitScore(games, bb, s.bb);
            breakdown.bb = sc;
            weightedSum += sc * 25;
            weightTotal += 25;
        }

        // RBスコア（ジャグラー・ハナハナでは特に重要度高）
        if (s.rb && typeof rb === 'number') {
            const sc = calcProbFitScore(games, rb, s.rb);
            breakdown.rb = sc;
            weightedSum += sc * 35;
            weightTotal += 35;
        }

        // 合算スコア
        if (s.combined && (typeof bb === 'number' || typeof rb === 'number')) {
            const sc = calcProbFitScore(games, totalBonus, s.combined);
            breakdown.combined = sc;
            weightedSum += sc * 20;
            weightTotal += 20;
        }

        // 逆算小役スコア（ぶどう／ベル）
        if (s.mainSmall && smallCount && smallCount > 0) {
            const sc = calcProbFitScore(games, smallCount, s.mainSmall);
            breakdown.smallRole = sc;
            weightedSum += sc * 15;
            weightTotal += 15;
        }

        // 出率スコア
        if (s.rate && observedRate !== null) {
            const sc = calcRateFitScore(games, observedRate, s.rate);
            breakdown.rate = sc;
            const rateWeight = weightTotal === 0 ? 100 : 10;
            weightedSum += sc * rateWeight;
            weightTotal += rateWeight;
        }

        const totalScore = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
        settingScores.push({
            setting: level,
            score: totalScore,
            breakdown
        });
    }

    if (settingScores.length === 0) return null;

    // スコアから相対期待度（%）を算出（ソフトマックス）
    const maxScore = Math.max(...settingScores.map(x => x.score));
    const exps = settingScores.map(x => Math.exp((x.score - maxScore) / 15));
    const expSum = exps.reduce((a, b) => a + b, 0);

    const distribution = settingScores.map((item, idx) => ({
        ...item,
        probability: Number(((exps[idx] / expSum) * 100).toFixed(1))
    }));

    const best = [...distribution].sort((a, b) => b.score - a.score)[0];

    return {
        settingLevels: spec.settingLevels,
        estimatedSetting: best.setting,
        topScore: best.score,
        topProbability: best.probability,
        bestBreakdown: best.breakdown,
        distribution
    };
}

/**
 * 1台分の出玉データから全解析指標（BB/RB/合算・小役逆算・推定設定）を計算する
 */
function analyzeUnitMetrics(unit) {
    const games = Number(unit.games) || 0;
    // みんレポで差枚が隠れていて分からなかった台。数値としては 0 のままにし、差枚を使う計算はしない
    const diffMissing = unit.diffMissing === true || unit.diff === null;
    const diff = diffMissing ? 0 : (Number(unit.diff) || 0);
    const bb = Number(unit.bb) || 0;
    const rb = Number(unit.rb) || 0;
    const totalBonus = bb + rb;

    const spec = findMachineSpec(unit.machineName);
    const bbProb = calcDenom(games, bb);
    const rbProb = calcDenom(games, rb);
    const combinedProb = calcDenom(games, totalBonus);
    const payoutRate = diffMissing ? null : calcPayoutRate(games, diff);

    let grape = null;
    let hanahanaBell = null;

    if (diffMissing) {
        // 小役の逆算には差枚が要る
    } else if (spec?.series === 'juggler') {
        grape = reverseCalculateJugglerGrape(spec, games, diff, bb, rb);
    } else if (spec?.series === 'hanahana') {
        hanahanaBell = reverseCalculateHanahanaBell(spec, games, diff, bb, rb);
    }

    const settingEstimation = estimateSetting(spec, {
        games,
        diffCoins: diffMissing ? null : diff,
        bb,
        rb,
        mainSmallResult: spec?.series === 'juggler' ? grape : hanahanaBell
    });

    return {
        unitNumber: unit.unitNumber,
        machineName: unit.machineName,
        canonicalMachineName: spec ? spec.name : unit.machineName,
        series: spec ? spec.series : 'other',
        games,
        diff,
        diffMissing,
        bb,
        rb,
        bbProb,
        rbProb,
        combinedProb,
        payoutRate,
        grape,
        hanahanaBell,
        settingEstimation
    };
}

module.exports = {
    calcDenom,
    calcPayoutRate,
    reverseCalculateJugglerGrape,
    reverseCalculateHanahanaBell,
    estimateSetting,
    analyzeUnitMetrics
};
