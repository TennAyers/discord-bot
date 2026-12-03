const { RANK_ROLES } = require('./constants');

function getPlayerRank(member) {
    let highestRankValue = -1;
    let highestRankName = "アンランク";

    // メンバーが持つロールを一つずつチェック
    for (const role of member.roles.cache.values()) {
        // RANK_ROLESにそのロール名が存在し、かつ現在の最高ランクより高い場合
        if (RANK_ROLES.hasOwnProperty(role.name) && RANK_ROLES[role.name] > highestRankValue) {
            highestRankValue = RANK_ROLES[role.name];
            highestRankName = role.name;
        }
    }

    // ランクが見つからなかった場合は0（アンランク）を、見つかった場合はそのランクの値を返す
    return { value: highestRankValue !== -1 ? highestRankValue : 0, name: highestRankName };
}

module.exports = { getPlayerRank };