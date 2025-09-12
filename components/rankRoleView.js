const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

class RankRoleView extends ActionRowBuilder {
    constructor() {
        super();
        this.updateComponents();
    }

    updateComponents() {
        this.setComponents([]);
        let row = 0;
        const rows = [new ActionRowBuilder(), new ActionRowBuilder(), new ActionRowBuilder()];
        const categories = Object.keys(RANK_CATEGORIES);

        for (let i = 0; i < categories.length; i++) {
            const categoryName = categories[i];
            const button = new ButtonBuilder()
                .setCustomId(`rank_category_${categoryName}`)
                .setLabel(categoryName)
                .setStyle(ButtonStyle.Secondary);
            rows[Math.floor(i / 5)].addComponents(button);
        }

        this.addComponents(...rows.filter(r => r.components.length > 0).flatMap(r => r.components));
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