const { RANK_ROLES } = require('./constants');

/**
 * メンバーオブジェクトから最も高いランクの情報を取得します。
 * @param {import('discord.js').GuildMember} member - 情報を取得するメンバー
 * @returns {{label: string, score: number, category: string}} ランク情報オブジェクト
 */
function getPlayerRank(member) {
    let highestRank = { label: "アンランク", score: 0, category: 'unranked' };
    let highestScore = -1;

    // メンバーが持つロールを一つずつチェック
    for (const role of member.roles.cache.values()) {
        // もしロール名がRANK_ROLESに存在し、かつ現在の最高スコアより高ければ更新
        if (RANK_ROLES[role.name] && RANK_ROLES[role.name].score > highestScore) {
            highestScore = RANK_ROLES[role.name].score;
            highestRank = RANK_ROLES[role.name];
        }
    }
    return highestRank;
}

module.exports = { getPlayerRank };

