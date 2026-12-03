const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { createRankRoleRows, createTierSelectRow } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction) {
        const embed = new EmbedBuilder()
            .setTitle('💎 ランク設定')
            .setDescription('下のボタンから自分のランクを選択してください。')
            .setColor(0x800080);

        await interaction.reply({
            embeds: [embed],
            components: createRankRoleRows()
        });
    },

    /**
     * ボタン・セレクトメニュー操作のハンドラ
     */
    async handleComponent(interaction) {
        const member = interaction.member;
        const guild = interaction.guild;

        if (interaction.customId.startsWith('rank_category_')) {
            const rankCategory = interaction.customId.replace('rank_category_', '');
            const row = createTierSelectRow(rankCategory);

            await interaction.reply({
                content: '下のプルダウンから詳細なランクを選択してください。',
                components: [row],
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        if (interaction.customId === 'tier_select') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const selectedRoleName = interaction.values[0];

            // 既存のランクロールを削除
            const rolesToRemove = member.roles.cache.filter(role => Object.prototype.hasOwnProperty.call(RANK_ROLES, role.name));
            if (rolesToRemove.size > 0) {
                try {
                    await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                } catch (e) {
                    return interaction.followUp({ content: '❌ BOTにあなたのロールを変更する権限がありません。', flags: MessageFlags.Ephemeral });
                }
            }

            // 対象ロールが未作成なら自動作成
            let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
            if (!roleToAdd) {
                try {
                    roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                } catch (e) {
                    return interaction.followUp({ content: '❌ BOTにロールを作成する権限がありません。', flags: MessageFlags.Ephemeral });
                }
            }

            try {
                await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, flags: MessageFlags.Ephemeral });
            } catch (e) {
                await interaction.followUp({ content: '❌ BOTにあなたへロールを付与する権限がありません。', flags: MessageFlags.Ephemeral });
            }
            return true;
        }

        return false;
    }
};
