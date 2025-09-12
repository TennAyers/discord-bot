const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { SettingsView } = require('../components/settingsView'); // 修正したクラスをインポート

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通知設定を行います。'),
    async execute(interaction) {
        // SettingsViewのインスタンスを作成
        const settingsView = new SettingsView(interaction.guild);
        
        // コンポーネントを生成
        const components = settingsView.createComponents();
        
        const embed = new EmbedBuilder()
            .setTitle("通知設定")
            .setDescription("通知を送信するチャンネルと、監視対象のボイスチャンネルを設定してください。")
            .setColor('Blue');

        // メッセージを送信
        const message = await interaction.reply({ 
            embeds: [embed],
            components: components,
            ephemeral: true // 本人にしか見えないメッセージとして送信
        });

        // フィルターを設定（コマンド実行者からの操作のみ受け付ける）
        const filter = (i) => i.user.id === interaction.user.id;

        // コレクターを作成して、インタラクションを待つ
        // 3分間（180000ミリ秒）操作がなければ終了
        const collector = message.createMessageComponentCollector({ filter, time: 180000 });

        collector.on('collect', async (i) => {
            if (i.isStringSelectMenu()) {
                // セレクトメニューが操作されたら、SettingsViewのメソッドを呼ぶ
                await settingsView.handleSelect(i);
            } else if (i.isButton()) {
                // ボタンが押されたら、SettingsViewのメソッドを呼ぶ
                await settingsView.handleButtonClick(i);
                // 保存が成功したらコレクターを停止
                if (settingsView.notificationChannelId && settingsView.voiceChannelIds.length > 0) {
                    collector.stop();
                }
            }
        });
        
        collector.on('end', (collected, reason) => {
            // タイムアウトした場合の処理
            if (reason === 'time') {
                const timeoutEmbed = new EmbedBuilder()
                    .setTitle("設定がタイムアウトしました")
                    .setDescription("3分間操作がなかったため、設定を中断しました。")
                    .setColor("Grey");
                interaction.editReply({ embeds: [timeoutEmbed], components: [] });
            }
        });
    },
};