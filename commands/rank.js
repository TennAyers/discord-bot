const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles), // このコマンドを実行できるのは「ロールの管理」権限を持つ人のみ

    async execute(interaction) {
        // ---- 1. /rank コマンドが実行されたときの処理 ----
        
        // パネルの見た目 (Embed) を作成
        const embed = new EmbedBuilder()
            .setTitle("💎 ランク設定")
            .setDescription("下のボタンから自分のランクのカテゴリを選択してください。\nロールは自動で最新のものに付け替えられます。")
            .setColor(0x800080); // 紫色

        // componentsフォルダからカテゴリボタンのUIを読み込む
        const rankRoleView = new RankRoleView(); 
        
        // パネルを送信
        // fetchReply: true にすることで、送信したメッセージの情報を後から扱えるようにする
        const message = await interaction.reply({
            embeds: [embed],
            components: rankRoleView.components,
            fetchReply: true 
        });

        // ---- 2. パネルのボタン操作を待ち受けるコレクターを作成 ----
        
        // このコレクターは、誰でもボタンを押せるようにフィルターを設定しない
        // 1時間 (3600000ミリ秒) 操作がなければタイムアウト
        const collector = message.createMessageComponentCollector({
            time: 3600000 
        });

        // ボタンが押されるたびに'collect'イベントが発生
        collector.on('collect', async (buttonInteraction) => {
            
            // サーバーのメンバー情報とサーバー情報を取得
            const member = buttonInteraction.member;
            const guild = buttonInteraction.guild;

            // 押されたボタンのIDが 'rank_category_' で始まるかチェック
            if (buttonInteraction.customId.startsWith('rank_category_')) {
                // 'rank_category_gold_platinum' から 'gold_platinum' の部分を取り出す
                const rankCategory = buttonInteraction.customId.split('_').pop();
                
                // カテゴリに応じた詳細ランクのセレクトメニューを作成
                const tierSelectView = new TierSelectView(rankCategory); 
                
                // ---- 3. 詳細ランクのセレクトメニューを一時的なメッセージで表示 ----
                // ephemeral: true なので、ボタンを押した本人にしか見えない
                const selectMessage = await buttonInteraction.reply({
                    content: "下のプルダウンから詳細なランクを選択してください。",
                    components: tierSelectView.components,
                    ephemeral: true,
                    fetchReply: true
                });

                try {
                    // ---- 4. セレクトメニューの操作を1回だけ待つ (60秒間) ----
                    const selectInteraction = await selectMessage.awaitMessageComponent({
                        // 操作できるのはボタンを押した本人だけ
                        filter: i => i.user.id === buttonInteraction.user.id,
                        time: 60000
                    });

                    // ---- 5. セレクトメニューが選択されたときの処理 ----
                    // 処理に時間がかかる可能性があるので、一旦「考え中...」と表示
                    await selectInteraction.deferReply({ ephemeral: true });

                    const selectedRoleName = selectInteraction.values[0];

                    // 以前のランクロールを全て削除する
                    const rolesToRemove = member.roles.cache.filter(role => Object.keys(RANK_ROLES).includes(role.name));
                    if (rolesToRemove.size > 0) {
                        await member.roles.remove(rolesToRemove, '新しいランクロールに変更するため');
                    }
                    
                    // 付与するロールをサーバーから探す
                    let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                    
                    // もしロールが存在しなかったら、新しく作成する
                    if (!roleToAdd) {
                        try {
                            roleToAdd = await guild.roles.create({ 
                                name: selectedRoleName, 
                                mentionable: true // @メンションできるようにする
                            });
                        } catch (e) {
                            console.error("ロールの作成に失敗しました:", e);
                            return selectInteraction.followUp({ content: "❌ エラー: BOTにロールを作成する権限がありません。" });
                        }
                    }

                    // 新しいロールを付与する
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await selectInteraction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！` });
                    
                    // 役目が終わったので、セレクトメニューのメッセージは削除する
                    await buttonInteraction.deleteReply();

                } catch (err) {
                    // 60秒以内にセレクトメニューが操作されなかった場合
                    await buttonInteraction.editReply({ content: '🕒 タイムアウトしました。もう一度ボタンを押し直してください。', components: [] });
                }
            }
        });

        // コレクターがタイムアウトしたときの処理
        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                // 元のパネルのボタンを全て無効化する
                const disabledView = new RankRoleView();
                disabledView.components.forEach(row => 
                    row.components.forEach(comp => comp.setDisabled(true))
                );
                interaction.editReply({ components: disabledView.components });
            }
        });
    },
};
