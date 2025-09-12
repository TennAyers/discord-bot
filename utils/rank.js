const { RANK_ROLES } = require('./constants');

function getPlayerRank(member) {
    let highestRankValue = -1;
    let highestRankName = "アンランク";

    for (const role of member.roles.cache.values()) {
        if (RANK_ROLES.hasOwnProperty(role.name) && RANK_ROLES[role.name] > highestRankValue) {
            highestRankValue = RANK_ROLES[role.name];
            highestRankName = role.name;
        }
    }
    return { value: highestRankValue !== -1 ? highestRankValue : 0, name: highestRankName };
}

module.exports = { getPlayerRank };