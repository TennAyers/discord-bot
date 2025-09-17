const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        if (interaction.type === InteractionType.MessageComponent) {
            const member = interaction.member;
            const guild = interaction.guild;
            
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
                    flags: 64
                });

            } else if (interaction.customId === 'tier_select') {
                await interaction.deferReply({ flags: 64 });
                const selectedRoleName = interaction.values[0];
                
                // 既存のランクロールを削除
                const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                if (rolesToRemove.size > 0) {
                    try {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    } catch (e) {
                        console.error('ロール削除エラー:', e);
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。" });
                    }
                }
                
                // 新しいロールを取得または作成
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ 
                            name: selectedRoleName, 
                            permissions: [], 
                            mentionable: true 
                        });
                    } catch (e) {
                        console.error('ロール作成エラー:', e);
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。" });
                    }
                }
                
                // ロールを付与
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
                } catch (e) {
                    console.error('ロール付与エラー:', e);
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。" });
                }
            }
        } else {
            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080);
            const view = new RankRoleView();
            await interaction.reply({ embeds: [embed], components: view.components });
        }
    },
};