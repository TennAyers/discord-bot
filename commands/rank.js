const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        // スラッシュコマンドで呼び出された場合
        if (interaction.type === InteractionType.ApplicationCommand) {
            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080);
            const view = new RankRoleView();
            await interaction.reply({ embeds: [embed], components: view.components });
            return;
        }

        // ボタンやメニューで呼び出された場合
        if (interaction.isMessageComponent()) {
            const member = interaction.member;
            const guild = interaction.guild;
            if (interaction.customId.startsWith('rank_category_')) {
                // デバッグ用ログを追加
                console.log(`Received customId: ${interaction.customId}`);
                const rankCategory = interaction.customId.substring('rank_category_'.length);
                console.log(`Extracted rankCategory: ${rankCategory}`);

                if (!RANK_CATEGORIES[rankCategory]) {
                    console.error(`[エラー] RANK_CATEGORIESにキー "${rankCategory}" が見つかりません。`);
                    return interaction.reply({ content: `内部エラーが発生しました。キーが見つかりません: ${rankCategory}`, flags: MessageFlags.Ephemeral });
                }
                const view = new TierSelectView(rankCategory);
                
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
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
                        console.error("ロールの削除に失敗:", e);
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。" });
                    }
                }
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    } catch (e) {
                        console.error("ロールの作成に失敗:", e);
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。" });
                    }
                }
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
                } catch (e) {
                    console.error("ロールの付与に失敗:", e);
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。" });
                }
            }
        }
    },
};