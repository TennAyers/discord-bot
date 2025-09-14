const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

// ActionRowBuilderを継承(extends)しない、独立したクラスとして設計します。
class RankRoleView {
    constructor() {
        // このクラスは、完成した「行」の部品(ActionRow)を配列として持ちます。
        this.components = [];
        this.updateComponents();
    }

    updateComponents() {
        this.components = []; // 配列を初期化
        const categories = Object.keys(RANK_CATEGORIES);
        const maxButtonsPerRow = 5; // 1行あたりの最大ボタン数

        // カテゴリの数に応じて、行(ActionRowBuilder)を必要なだけ作成します
        for (let i = 0; i < categories.length; i += maxButtonsPerRow) {
            const row = new ActionRowBuilder();
            // 5個ずつボタンを切り出して行に追加します
            categories.slice(i, i + maxButtonsPerRow).forEach(categoryName => {
                const button = new ButtonBuilder()
                    .setCustomId(`rank_category_${categoryName}`)
                    .setLabel(categoryName)
                    .setStyle(ButtonStyle.Secondary);
                row.addComponents(button);
            });
            // 完成した行を配列に追加します
            this.components.push(row);
        }
    }
}

// こちらも同様にActionRowBuilderの継承をやめます。
class TierSelectView {
    constructor(rankCategory) {
        const options = RANK_CATEGORIES[rankCategory].map(tier => ({
            label: tier,
            value: tier
        }));

        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('tier_select')
            .setPlaceholder(`${rankCategory}のティアを選択...`)
            .addOptions(options);
        
        // このクラスは、セレクトメニューが1つ入ったActionRowの部品を1つだけ持ちます。
        this.component = new ActionRowBuilder().addComponents(selectMenu);
    }
}

module.exports = { RankRoleView, TierSelectView };