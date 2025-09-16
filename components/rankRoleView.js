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
        this.components = [row];const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
        const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');
        
        /**
         * ランクカテゴリ選択ボタンのUIを作成・管理するクラス
         */
        class RankRoleView {
            constructor() {
                this.components = [];
                this.buildComponents();
            }
        
            buildComponents() {
                const components = [];
                const categoryIds = Object.keys(RANK_CATEGORIES);
                
                // 1行に5個までボタンを配置する
                const maxButtonsPerRow = 5;
                for (let i = 0; i < categoryIds.length; i += maxButtonsPerRow) {
                    const row = new ActionRowBuilder();
                    const chunk = categoryIds.slice(i, i + maxButtonsPerRow);
                    
                    for (const categoryId of chunk) {
                        const button = new ButtonBuilder()
                            .setCustomId(`rank_category_${categoryId}`)
                            .setLabel(RANK_CATEGORIES[categoryId]) // 日本語のラベル
                            .setStyle(ButtonStyle.Secondary);
                        row.addComponents(button);
                    }
                    components.push(row);
                }
                
                this.components = components;
            }
        }
        
        /**
         * 詳細ランク選択セレクトメニューのUIを作成・管理するクラス
         */
        class TierSelectView {
            constructor(rankCategory) { // 'iron' などのカテゴリIDを受け取る
                this.components = [];
                this.buildComponents(rankCategory);
            }
        
            buildComponents(rankCategory) {
                const row = new ActionRowBuilder();
        
                // 指定されたカテゴリに属するランクだけをフィルタリング
                const options = Object.values(RANK_ROLES)
                    .filter(role => role.category === rankCategory)
                    .map(role => ({
                        label: role.label,
                        value: role.label, // 選択されたときの値
                    }));
        
                if (options.length > 0) {
                    const selectMenu = new StringSelectMenuBuilder()
                        .setCustomId('tier_select')
                        .setPlaceholder(`${RANK_CATEGORIES[rankCategory]}のティアを選択...`)
                        .addOptions(options);
                    row.addComponents(selectMenu);
                    this.components = [row];
                }
            }
        }
        
        module.exports = { RankRoleView, TierSelectView };
        
        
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
