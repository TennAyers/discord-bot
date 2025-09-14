const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        // interaction.type を isMessageComponent() で判定する方が新しい書き方です
        if (interaction.isMessageComponent()) {
            const member = interaction.member;
            const guild = interaction.guild;
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    // viewインスタンスが持つ component プロパティを指定します
                    components: [view.component], 
                    // ephemeralの書き方を新しいものに修正
                    flags: MessageFlags.Ephemeral
                });
            } else if (interaction.customId === 'tier_select') {
                await interaction.deferReply({ ephemeral: true });
                const selectedRoleName = interaction.values[0];
                const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                if (rolesToRemove.size > 0) {
                    try {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。", ephemeral: true });
                    }
                }
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。", ephemeral: true });
                    }
                }
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, ephemeral: true });
                } catch (e) {
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。", ephemeral: true });
                }
            }
        } else { // スラッシュコマンドの場合
            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080);
            const view = new RankRoleView();
            // viewインスタンスが持つ components プロパティ(配列)を指定します
            await interaction.reply({ embeds: [embed], components: view.components });
        }
    },
};