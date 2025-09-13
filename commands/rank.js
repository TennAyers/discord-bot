const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),

    async execute(interaction) {
        // Embedを作成
        const embed = new EmbedBuilder()
            .setTitle("💎 ランク設定")
            .setDescription("下のボタンから自分のランクのカテゴリを選択してください。\nロールは自動で最新のものに付け替えられます。")
            .setColor(0x800080); // 紫色

        // コンポーネントを作成
        const rankRoleView = new RankRoleView();

        // パネルを送信
        const message = await interaction.reply({
            embeds: [embed],
            components: rankRoleView.components,
            fetchReply: true
        });

        // ボタンとセレクトメニューの操作を待ち受けるコレクターを作成
        const collector = message.createMessageComponentCollector({
            time: 3600000 // 1時間
        });

        collector.on('collect', async i => {
            try {
                // カテゴリボタンが押された場合
                if (i.customId.startsWith('rank_category_')) {
                    const rankCategory = i.customId.replace('rank_category_', '');
                    const tierSelectView = new TierSelectView(rankCategory);

                    await i.reply({
                        content: "下のプルダウンから詳細なランクを選択してください。",
                        components: tierSelectView.components,
                        ephemeral: true
                    });
                }
                // 詳細ランクのセレクトメニューが選択された場合
                else if (i.customId === 'tier_select') {
                    await i.deferReply({ ephemeral: true });

                    const member = i.member;
                    const guild = i.guild;
                    const selectedRoleName = i.values[0];

                    const allRankRoleNames = Object.keys(RANK_ROLES);
                    const rolesToRemove = member.roles.cache.filter(role => allRankRoleNames.includes(role.name));
                    
                    if (rolesToRemove.size > 0) {
                        await member.roles.remove(rolesToRemove, '新しいランクロールへの変更');
                    }
                    
                    let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);

                    if (!roleToAdd) {
                        roleToAdd = await guild.roles.create({
                            name: selectedRoleName,
                            mentionable: true
                        });
                    }
                    
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');

                    await i.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
                }
            } catch (error) {
                console.error('ランク設定中のエラー:', error);
                if (!i.replied && !i.deferred) {
                    await i.reply({ content: '❌ 処理中にエラーが発生しました。BOTの権限を確認してください。', ephemeral: true });
                } else {
                    await i.followUp({ content: '❌ 処理中にエラーが発生しました。BOTの権限を確認してください。', ephemeral: true });
                }
            }
        });

        collector.on('end', () => {
            const disabledView = new RankRoleView();
            disabledView.components.forEach(row => 
                row.components.forEach(comp => comp.setDisabled(true))
            );
            interaction.editReply({ components: disabledView.components });
        });
    },
};

