const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { RANK_CATEGORIES } = require('../utils/constants');

/**
 * ランクカテゴリボタンをDiscordの上限（1行5ボタン）に合わせて複数ActionRowで生成する
 */
function createRankRoleRows() {
    const categories = Object.keys(RANK_CATEGORIES);
    const rows = [];

    for (let i = 0; i < categories.length; i += 5) {
        const chunk = categories.slice(i, i + 5);
        const row = new ActionRowBuilder();
        for (const categoryName of chunk) {
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`rank_category_${categoryName}`)
                    .setLabel(categoryName)
                    .setStyle(ButtonStyle.Secondary)
            );
        }
        rows.push(row);
    }
    return rows;
}

/**
 * 指定カテゴリのティア選択プルダウンを生成する（存在しないカテゴリはnullを返す）
 */
function createTierSelectRow(rankCategory) {
    const tiers = RANK_CATEGORIES[rankCategory];
    if (!Array.isArray(tiers) || tiers.length === 0) return null;

    const options = tiers.map(tier => ({
        label: tier,
        value: tier
    }));

    const selectMenu = new StringSelectMenuBuilder()
        .setCustomId('tier_select')
        .setPlaceholder(`${rankCategory}のティアを選択...`)
        .addOptions(options);

    return new ActionRowBuilder().addComponents(selectMenu);
}

module.exports = { createRankRoleRows, createTierSelectRow };
