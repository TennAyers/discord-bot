const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction) {
        if (interaction.type === InteractionType.MessageComponent) {
            const member = interaction.member;
            const guild = interaction.guild;
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                await interaction.reply({ content: "下のプルダウンから詳細なランクを選択してください。", components: [view], ephemeral: true });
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
        } else {
            const embed = new EmbedBuilder()
                .setTitle("💎 ランク設定")
                .setDescription("下のボタンから自分のランクを選択してください。")
                .setColor(0x800080);
            const view = new RankRoleView();
            await interaction.reply({ embeds: [embed], components: view.components });
        }
    },
};const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants'); // RANK_CATEGORIESは使われていないので削除

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles), // 実行に必要な権限
    async execute(interaction) {
        // ---- スラッシュコマンド実行時の処理 ----
        
        // 1. パネルの初回表示
        const embed = new EmbedBuilder()
            .setTitle("💎 ランク設定")
            .setDescription("下のボタンから自分のランクを選択してください。\nロールは自動で付け替えられます。")
            .setColor(0x800080); // Purple

        const rankRoleView = new RankRoleView(); // カテゴリボタンのView
        const message = await interaction.reply({
            embeds: [embed],
            components: rankRoleView.components,
            fetchReply: true // 送信したメッセージの情報を取得するため
        });

        // 2. このメッセージに対するボタン操作を待ち受けるコレクターを作成
        // フィルター: コマンド実行者本人からの操作のみ受け付ける
        // 1時間 (3600000ミリ秒) 操作がなければ終了
        const collector = message.createMessageComponentCollector({
            filter: i => i.user.id === interaction.user.id,
            time: 3600000 
        });

        collector.on('collect', async buttonInteraction => {
            // ---- ボタンが押されたときの処理 ----
            const member = buttonInteraction.member;
            const guild = buttonInteraction.guild;

            // 3. カテゴリボタンが押されたら、詳細ランクのセレクトメニューを一時的なメッセージで表示
            if (buttonInteraction.customId.startsWith('rank_category_')) {
                const rankCategory = buttonInteraction.customId.split('_').pop();
                const tierSelectView = new TierSelectView(rankCategory); // 詳細ランクのセレクトメニューView
                
                const selectMessage = await buttonInteraction.reply({
                    content: "下のプルダウンから詳細なランクを選択してください。",
                    components: [tierSelectView],
                    ephemeral: true, // 操作した本人にしか見えない
                    fetchReply: true
                });

                try {
                    // 4. セレクトメニューの操作を1回だけ待つ (60秒間)
                    const selectInteraction = await selectMessage.awaitMessageComponent({
                        filter: i => i.user.id === buttonInteraction.user.id,
                        time: 60000
                    });

                    // ---- セレクトメニューが選択されたときの処理 ----
                    await selectInteraction.deferReply({ ephemeral: true });

                    const selectedRoleName = selectInteraction.values[0];

                    // 5. 既存のランクロールを全て削除
                    // Object.keys(RANK_ROLES) を使うと、RANK_ROLESに定義されたロール名のみを対象にできる
                    const rolesToRemove = member.roles.cache.filter(role => Object.keys(RANK_ROLES).includes(role.name));
                    if (rolesToRemove.size > 0) {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    }
                    
                    // 6. 新しいロールを探す、なければ作成する
                    let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                    if (!roleToAdd) {
                        try {
                            roleToAdd = await guild.roles.create({ 
                                name: selectedRoleName, 
                                // 色など、必要に応じて設定
                                // color: RANK_ROLES[selectedRoleName]?.color || 'Default',
                                mentionable: true 
                            });
                        } catch (e) {
                            return selectInteraction.followUp({ content: "❌ BOTにロールを作成する権限がありません。" });
                        }
                    }

                    // 7. 新しいロールを付与
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await selectInteraction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
                    
                    // 処理が終わったら、一時的なセレクトメニューのメッセージは消しておく
                    await buttonInteraction.deleteReply();

                } catch (err) {
                    // 60秒以内にセレクトメニューが操作されなかった場合
                    await buttonInteraction.editReply({ content: 'タイムアウトしました。', components: [] });
                }
            }
        });

        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                // コレクターがタイムアウトしたら、元のパネルのボタンを無効化する
                const disabledView = new RankRoleView();
                disabledView.components.forEach(row => 
                    row.components.forEach(comp => comp.setDisabled(true))
                );
                interaction.editReply({ components: disabledView.components });
            }
        });
    },
};