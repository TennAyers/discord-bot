// commands/settings.js

const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { SettingsView } = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通知設定を行います。'),
    async execute(interaction, client) { // client を受け取る
        const settingsView = new SettingsView(interaction.guild);
        const components = settingsView.createComponents();
        
        // ---- 現在の設定情報を取得して表示 (修正点) ----
        const currentSettings = client.settings.get(interaction.guild.id);
        let notificationChannelName = "未設定";
        let voiceChannelNames = "未設定";

        if (currentSettings) {
            // 通知先チャンネル名の取得
            const notifCh = await interaction.guild.channels.fetch(currentSettings.notification_channel_id).catch(() => null);
            if (notifCh) {
                notificationChannelName = `\`#${notifCh.name}\``;
            }

            // 監視対象チャンネル名の取得
            if (currentSettings.voice_channel_ids?.length > 0) {
                const vcChannels = await Promise.all(
                    currentSettings.voice_channel_ids.map(id => interaction.guild.channels.fetch(id).catch(() => null))
                );
                const validChannels = vcChannels.filter(ch => ch); // 削除されたチャンネルなどを除外
                if (validChannels.length > 0) {
                   voiceChannelNames = validChannels.map(ch => `\`🔊 ${ch.name}\``).join('\n');
                }
            }
        }
        // ---- ここまで ----

        const embed = new EmbedBuilder()
            .setTitle("通知設定")
            .setDescription("通知を送信するチャンネルと、監視対象のボイスチャンネルを設定してください。")
            .addFields( // 現在の設定をフィールドに追加
                { name: "現在の通知先チャンネル", value: notificationChannelName, inline: false },
                { name: "現在の監視対象チャンネル", value: voiceChannelNames, inline: false }
            )
            .setColor('Blue');

        const message = await interaction.reply({ 
            embeds: [embed],
            components: components,
            ephemeral: true
        });

        const filter = (i) => i.user.id === interaction.user.id;
        const collector = message.createMessageComponentCollector({ filter, time: 180000 });

        collector.on('collect', async (i) => {
            if (i.isStringSelectMenu()) {
                await settingsView.handleSelect(i);
            } else if (i.isButton()) {
                // handleButtonClickがtrueを返した場合 (保存 or 初期化成功時) にコレクターを停止 (修正点)
                const shouldStop = await settingsView.handleButtonClick(i);
                if (shouldStop) {
                    collector.stop();
                }
            }
        });
        
        collector.on('end', (collected, reason) => {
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