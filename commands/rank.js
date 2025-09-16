// ↓ 必要なモジュールをインポート
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        // ▼▼▼ インタラクションのタイプで処理を分岐 ▼▼▼
        if (interaction.isMessageComponent()) {
            // --- ボタンやプルダウンが操作された場合の処理 ---
            const member = interaction.member;
            const guild = interaction.guild;
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
                    flags: MessageFlags.Ephemeral
                });

            } else if (interaction.customId === 'tier_select') {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                const selectedRoleName = interaction.values[0];
                const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                if (rolesToRemove.size > 0) {
                    try {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。", flags: MessageFlags.Ephemeral });
                    }
                }
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。", flags: MessageFlags.Ephemeral });
                    }
                }
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, flags: MessageFlags.Ephemeral });
                } catch (e) {
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。", flags: MessageFlags.Ephemeral });
                }
            }
        } else if (interaction.isChatInputCommand()) {
            // --- スラッシュコマンドが実行された場合の処理 ---
            
            // ▼▼▼ まず deferReply で応答を予約する ▼▼▼
            await interaction.deferReply({ ephemeral: false }); // ephemeral: false で全員に見えるように

            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080);
            const view = new RankRoleView();

            // ▼▼▼ followUp で最終的なメッセージを送信する ▼▼▼
            await interaction.followUp({ embeds: [embed], components: view.components });
        }
        // ▲▲▲ ここまで修正 ▲▲▲
    },
};