const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        try {
            // isMessageComponent() で、ボタンやセレクトメニューの操作かどうかを判断します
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
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    }
                    let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                    if (!roleToAdd) {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    }
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, ephemeral: true });
                }
            } else if (interaction.isChatInputCommand()) { // スラッシュコマンドの場合
                const embed = new EmbedBuilder()
                    .setTitle("💎 ランク設定")
                    .setDescription("下のボタンから自分のランクを選択してください。")
                    .setColor(0x800080);
                const view = new RankRoleView();
                // viewインスタンスが持つ components プロパティ(配列)を指定します
                await interaction.reply({ embeds: [embed], components: view.components });
            }
        } catch (error) {
            console.error('ランクコマンドの実行中に致命的なエラーが発生しました:', error);
            // エラーが発生しても、BOTが応答を試みる
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true }).catch(console.error);
            } else {
                await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true }).catch(console.error);
            }
        }
    },
};