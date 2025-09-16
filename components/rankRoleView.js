const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

class RankRoleView {
    createComponents() {
        const rows = [new ActionRowBuilder(), new ActionRowBuilder(), new ActionRowBuilder()];
        const categories = Object.keys(RANK_CATEGORIES);

        for (let i = 0; i < categories.length; i++) {
            const categoryName = categories[i];
            const button = new ButtonBuilder()
                // IDを "rank:rank_category_..." に変更
                .setCustomId(`rank:rank_category_${categoryName}`)
                .setLabel(categoryName)
                .setStyle(ButtonStyle.Secondary);
            rows[Math.floor(i / 5)].addComponents(button);
        }
        return rows.filter(r => r.components.length > 0);
    }
}

class TierSelectView {
    constructor(rankCategory) {
        // この部分でエラーが発生しているため、デバッグ情報を追加
        if (!Array.isArray(RANK_CATEGORIES[rankCategory])) {
            console.error(`[Error] RANK_CATEGORIESにキー "${rankCategory}" が見つからないか、値が配列ではありません。`);
            // エラーが発生してもBotが落ちないように空の配列を一時的に使用
            this.components = [];
            return;
        }

        const options = RANK_CATEGORIES[rankCategory].map(tier => ({
            label: tier,
            value: tier
        }));
        this.components = [
            new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    // IDを "rank:tier_select" に変更
                    .setCustomId('rank:tier_select')
                    .setPlaceholder(`${rankCategory}のティアを選択...`)
                    .addOptions(options)
            )
        ];
    }
}

module.exports = { RankRoleView, TierSelectView };