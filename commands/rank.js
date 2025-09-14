const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        // ボタンやセレクトメニューが操作された場合
        if (interaction.isMessageComponent()) {
            const member = interaction.member;
            const guild = interaction.guild;

            // カテゴリボタンが押された場合
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
                    flags: MessageFlags.Ephemeral // ephemeral: true から推奨される書き方に変更
                });

            // ランクのセレクトメニューが操作された場合
            } else if (interaction.customId === 'tier_select') {
                await interaction.deferReply({ ephemeral: true });
                const selectedRoleName = interaction.values[0];

                // メンバーが既に持っているランクロールを全て探す
                const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                
                // 古いランクロールがあれば削除する
                if (rolesToRemove.size > 0) {
                    try {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    } catch (e) {
                        console.error("ロールの削除中にエラー:", e);
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。", ephemeral: true });
                    }
                }

                // 付与したいロールを探す
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                
                // ロールが存在しなければ、新しく作成する
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    } catch (e) {
                        console.error("ロールの作成中にエラー:", e);
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。", ephemeral: true });
                    }
                }

                // 新しいロールを付与する
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, ephemeral: true });
                } catch (e) {
                    console.error("ロールの付与中にエラー:", e);
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。", ephemeral: true });
                }
            }
        // スラッシュコマンド `/rank` が実行された場合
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