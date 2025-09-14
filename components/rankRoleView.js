const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

// RankRoleViewは、ActionRowBuilderを継承するのではなく、
// ボタンが並んだActionRowBuilderの配列を「作成する」クラスに変更します。
class RankRoleView {
    constructor() {
        this.components = []; // このプロパティに完成した部品（ActionRow）を格納する
        this.updateComponents();
    }

    updateComponents() {
        this.components = []; // 一旦リセット
        const categories = Object.keys(RANK_CATEGORIES);
        const maxButtonsPerRow = 5;

        // カテゴリの数に応じて、必要な数の行（ActionRowBuilder）を作成
        for (let i = 0; i < categories.length; i += maxButtonsPerRow) {
            const row = new ActionRowBuilder();
            // 各行にボタンを5つまで追加
            categories.slice(i, i + maxButtonsPerRow).forEach(categoryName => {
                const button = new ButtonBuilder()
                    .setCustomId(`rank_category_${categoryName}`)
                    .setLabel(categoryName)
                    .setStyle(ButtonStyle.Secondary);
                row.addComponents(button);
            });
            this.components.push(row);
        }
    }
}

// こちらも同様に、ActionRowBuilderを継承せず、
// セレクトメニューを持つActionRowBuilderを「作成する」クラスに変更します。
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
        
        // このクラスはActionRowBuilderのインスタンスを1つだけ持つ
        this.component = new ActionRowBuilder().addComponents(selectMenu);
    }
}

module.exports = { RankRoleView, TierSelectView };