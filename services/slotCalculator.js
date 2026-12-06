const { findMachineSpec } = require('../data/machines');

/**
 * 確率（1/X の X）を安全にフォーマットする
 */
function calcDenom(games, count) {
    if (!Number.isFinite(games) || games <= 0 || !Number.isFinite(count) || count <= 0) return null;
    return Number((games / count).toFixed(2));
}

/**
 * 機械割（出率 %）を算出する
 */
function calcPayoutRate(games, diffCoins) {
    if (!Number.isFinite(games) || games <= 0 || !Number.isFinite(diffCoins)) return null;
    const totalIn = games * 3;
    const totalOut = totalIn + diffCoins;
    return Number(((totalOut / totalIn) * 100).toFixed(2));
}

/**
 * 逆算結果の共通整形（非現実値・極端な差枚を算出不可として安全にガード）
 */
function formatSmallRoleResult(games, rawCount) {
    if (!Number.isFinite(rawCount) || rawCount < 1) {
        return { count: 0, prob: null, label: '算出不可' };
    }
    const prob = games / rawCount;
    // 1/1.0未満（1Gに1回以上）や 1/100超は極端な引き・欠損データのため算出不可
    if (!Number.isFinite(prob) || prob < 1.0 || prob > 100) {
        return { count: 0, prob: null, label: '算出不可' };
    }
    const roundedProb = Number(prob.toFixed(2));
    return {
        count: Math.round(rawCount),
        prob: roundedProb,
        label: `1/${roundedProb.toFixed(2)}`
    };
}

// 小役の取得率（目押しの仕方ごと）。kenslo65536.com の逆算ページの前提に合わせた値
// ジャグラー: 適当押しでチェリー 2/3・ベル 22.2%・ピエロ 10.1%、完全攻略は全部取る
const JUGGLER_TAKE = {
    loose: { cherry: 2 / 3, bell: 0.222, pierrot: 0.101 },
    perfect: { cherry: 1, bell: 1, pierrot: 1 }
};
// ハナハナ: 適当はチェリー 2/3・スイカ 55.98%、チェリー狙いはチェリーだけ全部、完全は両方全部
const HANAHANA_TAKE = {
    loose: { cherry: 2 / 3, watermelon: 0.5598 },
    cherry: { cherry: 1, watermelon: 0.5598 },
    perfect: { cherry: 1, watermelon: 1 }
};

function canReverseCalc(games, diffCoins, bb, rb) {
    if (!Number.isFinite(games) || games < 100 || !Number.isFinite(diffCoins)) return false;
    return !(bb === null || rb === null || !Number.isFinite(bb) || !Number.isFinite(rb));
}

// 差枚から「ボーナスとリプレイを除いた小役の払出合計」を出す
// 差枚 = 払出 − 投入。リプレイ中は投入しないので 投入 = 3 × (G − リプレイ回数)
function smallRolePayout(p, games, diffCoins, bb, rb) {
    const replays = games / p.replayProb;
    return diffCoins + 3 * (games - replays) - (bb * p.bb) - (rb * p.rb);
}

/**
 * ジャグラーシリーズのぶどう確率を逆算する
 * ぶどう回数 = (小役払出 − チェリー・ベル・ピエロの取れた分の見込み) ÷ ぶどう払出
 * 適当押し（既定。設定推定に使う）と完全攻略（perfect）の 2 通り
 */
function reverseCalculateJugglerGrape(spec, games, diffCoins, bb, rb) {
    if (!spec || spec.series !== 'juggler') return null;
    if (!canReverseCalc(games, diffCoins, bb, rb)) return null;

    const p = spec.payouts;
    const small = smallRolePayout(p, games, diffCoins, bb, rb);
    const calcMode = (take) => {
        const others = (games / p.cherryProb) * p.cherry * take.cherry
            + (p.bellProb ? (games / p.bellProb) * (p.bell || 14) * take.bell : 0)
            + (p.pierrotProb ? (games / p.pierrotProb) * (p.pierrot || 10) * take.pierrot : 0);
        return formatSmallRoleResult(games, (small - others) / p.mainSmall);
    };
    const loose = calcMode(JUGGLER_TAKE.loose);
    return { ...loose, loose, perfect: calcMode(JUGGLER_TAKE.perfect) };
}

/**
 * ハナハナシリーズのベル確率を3パターンで逆算する
 * 1. loose（適当押し）: チェリー 2/3・スイカ約56% を取った前提
 * 2. cherry（チェリー狙い）: チェリーは全部、スイカは適当
 * 3. perfect（完全攻略）: チェリー・スイカともに全部
 */
function reverseCalculateHanahanaBell(spec, games, diffCoins, bb, rb) {
    if (!spec || spec.series !== 'hanahana') return null;
    if (!canReverseCalc(games, diffCoins, bb, rb)) return null;

    const p = spec.payouts;
    const small = smallRolePayout(p, games, diffCoins, bb, rb);
    const cherryOut = (games / p.cherryProb) * p.cherry;
    const watermelonOut = (games / p.watermelonProb) * p.watermelon;
    const calcMode = (take) =>
        formatSmallRoleResult(games, (small - cherryOut * take.cherry - watermelonOut * take.watermelon) / p.mainSmall);

    return {
        bellPayout: p.mainSmall,
        watermelonPayout: p.watermelon,
        cherryPayout: p.cherry,
        loose: calcMode(HANAHANA_TAKE.loose),
        cherry: calcMode(HANAHANA_TAKE.cherry),
        perfect: calcMode(HANAHANA_TAKE.perfect)
    };
}

/**
 * 正規近似に基づく項目別適合度スコア（0〜100点の浮動小数点）を計算する
 */
function calcProbFitScore(games, observedCount, expectedDenom) {
    if (!Number.isFinite(games) || games <= 0 || !Number.isFinite(observedCount) || !expectedDenom || expectedDenom <= 0) {
        return null;
    }
    const p = 1 / expectedDenom;
    const mean = games * p;
    const std = Math.sqrt(games * p * (1 - p));
    if (!Number.isFinite(std) || std <= 0) return 50;
    const z = Math.abs(observedCount - mean) / std;
    return Math.exp(-0.25 * z * z) * 100;
}

/**
 * 機械割（出率）の適合度スコア（0〜100点の浮動小数点）
 */
function calcRateFitScore(games, observedRate, expectedRate) {
    if (!Number.isFinite(games) || games <= 0 || !Number.isFinite(observedRate) || !Number.isFinite(expectedRate)) {
        return null;
    }
    const sigma = 10 / Math.sqrt(Math.max(games, 500) / 1000);
    const z = Math.abs(observedRate - expectedRate) / sigma;
    return Math.exp(-0.25 * z * z) * 100;
}

/**
 * 項目別スコアから各設定の期待度と推定設定を算出する
 * BB/RBが未取得（null）の場合はボーナス系スコアを加算せず出率のみで判定する
 */
function estimateSetting(spec, { games, diffCoins, bb, rb, mainSmallResult }) {
    if (!spec || !spec.specs || !spec.settingLevels || !Number.isFinite(games) || games < 300) {
        return null;
    }

    const hasBb = bb !== null && Number.isFinite(bb);
    const hasRb = rb !== null && Number.isFinite(rb);
    const hasBonusTotal = hasBb && hasRb;
    const totalBonus = hasBonusTotal ? (bb + rb) : null;
    const observedRate = calcPayoutRate(games, diffCoins);

    // ハナハナはチェリー狙い基準、ジャグラーはぶどう逆算値を小役スコアに使用
    const smallCount = spec.series === 'juggler'
        ? (mainSmallResult?.prob !== null ? mainSmallResult?.count : null)
        : (spec.series === 'hanahana' && mainSmallResult?.cherry?.prob !== null ? mainSmallResult?.cherry?.count : null);

    const settingScores = [];

    for (const level of spec.settingLevels) {
        const s = spec.specs[level];
        if (!s) continue;

        const breakdown = {};
        let weightedSum = 0;
        let weightTotal = 0;

        // BBスコア
        if (s.bb && hasBb) {
            const sc = calcProbFitScore(games, bb, s.bb);
            if (sc !== null) {
                breakdown.bb = Math.round(sc);
                weightedSum += sc * 25;
                weightTotal += 25;
            }
        }

        // RBスコア（ジャグラー・ハナハナでは特に重要度高）
        if (s.rb && hasRb) {
            const sc = calcProbFitScore(games, rb, s.rb);
            if (sc !== null) {
                breakdown.rb = Math.round(sc);
                weightedSum += sc * 35;
                weightTotal += 35;
            }
        }

        // 合算スコア（BB/RB両方が取得できている場合のみ算出）
        if (s.combined && hasBonusTotal) {
            const sc = calcProbFitScore(games, totalBonus, s.combined);
            if (sc !== null) {
                breakdown.combined = Math.round(sc);
                weightedSum += sc * 20;
                weightTotal += 20;
            }
        }

        // 逆算小役スコア（ぶどう／ベル）
        if (s.mainSmall && Number.isFinite(smallCount) && smallCount > 0) {
            const sc = calcProbFitScore(games, smallCount, s.mainSmall);
            if (sc !== null) {
                breakdown.smallRole = Math.round(sc);
                weightedSum += sc * 15;
                weightTotal += 15;
            }
        }

        // 出率スコア
        if (s.rate && observedRate !== null) {
            const sc = calcRateFitScore(games, observedRate, s.rate);
            if (sc !== null) {
                breakdown.rate = Math.round(sc);
                const rateWeight = weightTotal === 0 ? 100 : 10;
                weightedSum += sc * rateWeight;
                weightTotal += rateWeight;
            }
        }

        const rawScore = weightTotal > 0 ? (weightedSum / weightTotal) : 0;
        settingScores.push({
            setting: level,
            rawScore,
            score: Math.round(rawScore),
            breakdown
        });
    }

    if (settingScores.length === 0) return null;

    // 丸め前の浮動小数点スコアで softmax と最尤判定を行う（タイブレーク偏りを防止）
    const maxRaw = Math.max(...settingScores.map(x => x.rawScore));
    const exps = settingScores.map(x => Math.exp((x.rawScore - maxRaw) / 15));
    const expSum = exps.reduce((a, b) => a + b, 0) || 1;

    const distribution = settingScores.map((item, idx) => ({
        setting: item.setting,
        score: item.score,
        rawScore: item.rawScore,
        breakdown: item.breakdown,
        probability: Number(((exps[idx] / expSum) * 100).toFixed(1))
    }));

    const best = [...distribution].sort((a, b) => b.rawScore - a.rawScore)[0];

    return {
        settingLevels: spec.settingLevels,
        estimatedSetting: best.setting,
        topScore: best.score,
        topProbability: best.probability,
        bestBreakdown: best.breakdown,
        distribution: distribution.map(({ rawScore, ...rest }) => rest)
    };
}

/**
 * 1台分の出玉データから全解析指標（BB/RB/合算・小役逆算・推定設定）を計算する
 */
function analyzeUnitMetrics(unit) {
    const games = Number.isFinite(Number(unit.games)) ? Number(unit.games) : 0;
    // みんレポで差枚が隠れていて分からなかった台。数値としては 0 のままにし、差枚を使う計算はしない
    const diffMissing = unit.diffMissing === true || unit.diff === null;
    const diff = !diffMissing && Number.isFinite(Number(unit.diff)) ? Number(unit.diff) : 0;
    const bb = (unit.bb !== null && unit.bb !== undefined && Number.isFinite(Number(unit.bb))) ? Number(unit.bb) : null;
    const rb = (unit.rb !== null && unit.rb !== undefined && Number.isFinite(Number(unit.rb))) ? Number(unit.rb) : null;
    const totalBonus = (bb !== null && rb !== null) ? (bb + rb) : null;

    const spec = findMachineSpec(unit.machineName);
    const bbProb = bb !== null ? calcDenom(games, bb) : null;
    const rbProb = rb !== null ? calcDenom(games, rb) : null;
    const combinedProb = totalBonus !== null ? calcDenom(games, totalBonus) : null;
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
