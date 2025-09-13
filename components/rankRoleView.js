const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

class RankRoleView {
    constructor() {
        // ★★★★★ 修正点 ★★★★★
        // this.components が ActionRowBuilder の配列になるように修正
        const row = new ActionRowBuilder();
        for (const categoryId in RANK_CATEGORIES) {
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`rank_category_${categoryId}`)
                    .setLabel(RANK_CATEGORIES[categoryId])
                    .setStyle(ButtonStyle.Primary)
            );
        }
        this.components = [row];
    }
}

class TierSelectView {
    constructor(rankCategory) {
        const row = new ActionRowBuilder();
        
        const options = Object.keys(RANK_ROLES)
            .filter(roleName => RANK_ROLES[roleName].category === rankCategory)
            .map(roleName => ({
                label: roleName,
                value: roleName,
            }));

        if (options.length > 0) {
            row.addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId('tier_select')
                    .setPlaceholder('詳細なランクを選択してください...')
                    .addOptions(options)
            );
        }
        // ★★★★★ 修正点 ★★★★★
        // こちらも ActionRowBuilder の配列を返すようにする
        this.components = [row];
    }
}

module.exports = { RankRoleView, TierSelectView };
