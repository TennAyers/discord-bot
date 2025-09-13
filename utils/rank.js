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

module.exports = { getPlayerRank };const { RANK_ROLES } = require('./constants');

// プレイヤーのメンバーオブジェクトからランク情報を取得する関数
function getPlayerRank(member) {
    // サーバーに存在するすべてのランクロールの名前をリストアップ
    const allRankRoleNames = Object.keys(RANK_ROLES);

    // メンバーが持っているロールの中から、ランクロールに一致するものを探す
    const memberRankRole = member.roles.cache.find(role => allRankRoleNames.includes(role.name));

    // もしランクロールを持っていたら、そのランクの情報を返す
    if (memberRankRole) {
        // 例: 'アイアン1' ロールを持っていれば、{ category: "iron", score: 100 } を返す
        return RANK_ROLES[memberRankRole.name];
    }

    // ランクロールを持っていない場合は、デフォルト値（アンランク相当）を返す
    // デフォルトのスコアは、チーム分けのバランスに影響が少ないように、平均的な値（例：シルバー1）にしても良いかもしれません。
    // 今回は0にしておきます。
    return { category: 'unranked', score: 0 };
}

module.exports = { getPlayerRank };
