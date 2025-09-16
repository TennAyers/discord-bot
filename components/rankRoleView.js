const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

class RankRoleView {
    constructor() {
        this.components = [];
        this.updateComponents();
    }

    updateComponents() {
        this.components = [];
        const categories = Object.keys(RANK_CATEGORIES);
        const maxButtonsPerRow = 5;
        
        for (let i = 0; i < categories.length; i += maxButtonsPerRow) {
            const row = new ActionRowBuilder();
            const buttons = categories.slice(i, i + maxButtonsPerRow).map(categoryName => 
                new ButtonBuilder()
                    .setCustomId(`rank_category_${categoryName}`)
                    .setLabel(categoryName)
                    .setStyle(ButtonStyle.Secondary)
            );
            row.addComponents(buttons);
            this.components.push(row);
        }
    }
}

class TierSelectView extends ActionRowBuilder {
    constructor(rankCategory) {
        super();
        const tierList = RANK_CATEGORIES[rankCategory];
        
        // tierListが配列であることを確認
        if (!Array.isArray(tierList)) {
            console.error(`Error: Expected an array for rank category "${rankCategory}", but got:`, tierList);
            // エラーを投げるか、空のメニューを作成するなどの対応
            throw new Error(`Invalid data for rank category: ${rankCategory}`);
        }

        const options = tierList.map(tier => ({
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