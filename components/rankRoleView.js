const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

class RankRoleView {
    constructor() {
        this.components = [];
        this.updateComponents();
    }

    updateComponents() {
        this.components = [];
        const categories = Object.keys(RANK_CATEGORIES);
        const rows = [];
        let currentRow = new ActionRowBuilder();
        
        for (let i = 0; i < categories.length; i++) {
            const categoryName = categories[i];
            const button = new ButtonBuilder()
                .setCustomId(`rank_category_${categoryName}`)
                .setLabel(categoryName)
                .setStyle(ButtonStyle.Secondary);
            
            currentRow.addComponents(button);
            
            // 5つのボタンごとに新しい行を作成
            if ((i + 1) % 5 === 0 || i === categories.length - 1) {
                rows.push(currentRow);
                currentRow = new ActionRowBuilder();
            }
        }
        
        this.components = rows;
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