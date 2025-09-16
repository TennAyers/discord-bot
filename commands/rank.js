// ↓ MessageFlags を discord.js からインポートする
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction, client) {
        // スラッシュコマンドが実行された時
        if (interaction.isChatInputCommand()) {
            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080); //紫色
            const view = new RankRoleView();
            await interaction.reply({ embeds: [embed], components: view.components });
            return;
        }

        // メッセージコンポーネント（ボタンやプルダウン）が操作された時
        if (!interaction.isMessageComponent()) return;

        const member = interaction.member;
        const guild = interaction.guild;

        // カテゴリボタン（アイアン、ブロンズなど）が押された時
        if (interaction.customId.startsWith('rank_category_')) {
            const rankCategory = interaction.customId.split('_').pop();
            const view = new TierSelectView(rankCategory);

            await interaction.reply({
                content: "下のプルダウンから詳細なランクを選択してください。",
                components: [view],
                flags: MessageFlags.Ephemeral // ephemeral: true から変更
            });
        }
        // ティア選択プルダウン（アイアン1、アイアン2など）が選択された時
        else if (interaction.customId === 'tier_select') {
            // 先に応答を保留し、「考え中...」と表示させる（ephemeral: true で本人にしか見えない）
            await interaction.deferReply({ ephemeral: true });

            const selectedRoleName = interaction.values[0];
            const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));

            // 既存のランクロールがあれば削除
            if (rolesToRemove.size > 0) {
                try {
                    await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                } catch (e) {
                    // 保留した応答を編集してエラーメッセージを表示
                    return interaction.editReply({ content: "❌ BOTにあなたのロールを変更する権限がありません。" });
                }
            }

            // 付与するロールを探す
            let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);

            // ロールが存在しなければ作成
            if (!roleToAdd) {
                try {
                    roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                } catch (e) {
                    return interaction.editReply({ content: "❌ BOTにロールを作成する権限がありません。" });
                }
            }

            // 新しいロールを付与
            try {
                await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                await interaction.editReply({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
            } catch (e) {
                await interaction.editReply({ content: "❌ BOTにあなたへロールを付与する権限がありません。" });
            }
        }
    },
};