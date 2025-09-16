const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

class RankRoleView {
    constructor() {
        // componentsプロパティとしてActionRowの配列を持つ
        this.components = [];
        this.updateComponents();
    }

    updateComponents() {
        this.components = [];
        const rows = [new ActionRowBuilder(), new ActionRowBuilder(), new ActionRowBuilder()];
        const categories = Object.keys(RANK_CATEGORIES);

        for (let i = 0; i < categories.length; i++) {
            const categoryName = categories[i];
            const button = new ButtonBuilder()
                .setCustomId(`rank_category_${categoryName}`)
                .setLabel(categoryName)
                .setStyle(ButtonStyle.Secondary);
            // 5個ごとに次の行に追加する
            rows[Math.floor(i / 5)].addComponents(button);
        }
        // コンポーネントが1つ以上ある行だけを配列に追加
        this.components = rows.filter(r => r.components.length > 0);
    }
}

class TierSelectView extends ActionRowBuilder {
    constructor(rankCategory) {
        super();
        const options = RANK_CATEGORIES[rankCategory].map(tier => ({
            label: tier,
            value: tier
        }));
        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('tier_select')
            .setPlaceholder(`${rankCategory}のティアを選択...`)
            .addOptions(options);
        this.addComponents(selectMenu);
    }
}

module.exports = { RankRoleView, TierSelectView };