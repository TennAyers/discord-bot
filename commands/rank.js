const {
    SlashCommandBuilder,
    EmbedBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    MessageFlags
} = require('discord.js');
const { createRankRoleRows, createTierSelectRow } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.guild) {
            return interaction.reply({ content: '❌ このコマンドはサーバー内でのみ実行できます。', flags: MessageFlags.Ephemeral });
        }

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
        if (!interaction.customId.startsWith('rank_category_') && interaction.customId !== 'tier_select') {
            return false;
        }

        const member = interaction.member;
        const guild = interaction.guild;
        if (!guild || !member) {
            await interaction.reply({ content: '❌ サーバー内でのみ操作できます。', flags: MessageFlags.Ephemeral });
            return true;
        }

        if (interaction.customId.startsWith('rank_category_')) {
            const rankCategory = interaction.customId.replace('rank_category_', '');
            const row = createTierSelectRow(rankCategory);
            if (!row) {
                await interaction.reply({ content: '❌ 無効なランクカテゴリです。', flags: MessageFlags.Ephemeral });
                return true;
            }

            await interaction.reply({
                content: '下のプルダウンから詳細なランクを選択してください。',
                components: [row],
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        if (interaction.customId === 'tier_select') {
            const selectedRoleName = interaction.values[0];
            if (!Object.prototype.hasOwnProperty.call(RANK_ROLES, selectedRoleName)) {
                await interaction.reply({ content: '❌ 無効なランクが選択されました。', flags: MessageFlags.Ephemeral });
                return true;
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            // 既存のランクロールを削除
            const rolesToRemove = member.roles.cache.filter(role => Object.prototype.hasOwnProperty.call(RANK_ROLES, role.name));
            if (rolesToRemove.size > 0) {
                try {
                    await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                } catch (e) {
                    return interaction.followUp({ content: '❌ BOTにあなたのロールを変更する権限がありません。', flags: MessageFlags.Ephemeral });
                }
            }

            // キャッシュ未同期による重複作成を防ぐためfetchも併用
            let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
            if (!roleToAdd) {
                const fetchedRoles = await guild.roles.fetch().catch(() => null);
                roleToAdd = fetchedRoles?.find(role => role.name === selectedRoleName) || null;
            }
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
