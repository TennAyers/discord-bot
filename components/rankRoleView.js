const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

class RankRoleView {
    constructor() {}

    createComponents() {
        const rows = [new ActionRowBuilder(), new ActionRowBuilder(), new ActionRowBuilder()];
        const categories = Object.keys(RANK_CATEGORIES);

        for (let i = 0; i < categories.length; i++) {
            const categoryName = categories[i];
            const button = new ButtonBuilder()
                .setCustomId(`rank_category_${categoryName}`)
                .setLabel(categoryName)
                .setStyle(ButtonStyle.Secondary);
            // ボタンを最大3行に分けて配置します
            rows[Math.floor(i / 5)].addComponents(button);
        }
        // コンポーネントが1つでも入っている行だけを返します
        return rows.filter(r => r.components.length > 0);
    }
}

class TierSelectView {
    constructor(rankCategory) {
        const options = RANK_CATEGORIES[rankCategory].map(tier => ({
            label: tier,
            value: tier
        }));
        this.components = [
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId('tier_select')
                    .setPlaceholder(`${rankCategory}のティアを選択...`)
                    .addOptions(options)
            )
        ];
    }
}

module.exports = { RankRoleView, TierSelectView };