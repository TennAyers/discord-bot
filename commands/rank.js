// ↓ MessageFlags を discord.js からインポートする
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        // スラッシュコマンド以外（ボタンやセレクトメニュー）の操作の場合
        if (interaction.isMessageComponent()) {
            const member = interaction.member;
            const guild = interaction.guild;

            // カテゴリ選択ボタンが押された場合
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                
                // ephemeral (一時的な) メッセージでティア選択メニューを返信する
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
                    flags: MessageFlags.Ephemeral
                });

            // ティア選択メニューが操作された場合
            } else if (interaction.customId === 'tier_select') {
                // まずはインタラクションを更新してタイムアウトを防ぐ
                await interaction.update({ content: 'ランクを設定中です…', components: [] });

                const selectedRoleName = interaction.values[0];

                try {
                    // ユーザーが既に持っているランク関連のロールを全て削除する
                    const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                    if (rolesToRemove.size > 0) {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    }

                    // サーバーに選択されたランクのロールが存在するか確認
                    let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                    
                    // 存在しない場合は新しく作成する
                    if (!roleToAdd) {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    }

                    // ユーザーに新しいランクのロールを付与する
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');

                    // 処理完了後、メッセージを編集して成功を伝える
                    await interaction.editReply({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });

                } catch (error) {
                    // エラー処理
                    console.error("ランク設定中にエラーが発生しました:", error);
                    await interaction.editReply({ content: `❌ ランク設定中にエラーが発生しました。BOTが必要な権限（ロールの管理など）を持っているか確認してください。` });
                }
            }
        // スラッシュコマンドが実行された場合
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