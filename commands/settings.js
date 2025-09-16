const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { saveSettings } = require('../settings');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
        
    async execute(interaction) {
        const client = interaction.client;
        const guild = interaction.guild;
        const guildId = guild.id;

        const currentSettings = client.settings[guildId] || {};
        const settingsView = new SettingsView(guild, currentSettings);

        const message = await interaction.reply({
            content: "通話開始通知の設定を行います。\n現在の設定が表示されています。",
            components: await settingsView.createComponents(),
            ephemeral: true,
            fetchReply: true
        });

        const filter = i => i.user.id === interaction.user.id;
        const collector = message.createMessageComponentCollector({ filter, time: 120000 }); // 2分間待つ

        let selectedTextChannelId = currentSettings.notification_channel_id || null;
        let selectedVoiceChannelIds = currentSettings.voice_channel_ids || [];

        collector.on('collect', async i => {
            
            if (i.customId === 'text-channel-select') {
                selectedTextChannelId = i.values[0];
                // 選択を反映させるためにUIを更新
                const updatedView = new SettingsView(guild, { notification_channel_id: selectedTextChannelId, voice_channel_ids: selectedVoiceChannelIds });
                await i.update({ components: await updatedView.createComponents() });

            } else if (i.customId === 'voice-channel-select') {
                selectedVoiceChannelIds = i.values;
                const updatedView = new SettingsView(guild, { notification_channel_id: selectedTextChannelId, voice_channel_ids: selectedVoiceChannelIds });
                await i.update({ components: await updatedView.createComponents() });
                
            } else if (i.customId === 'save-settings') {
                if (!selectedTextChannelId || selectedVoiceChannelIds.length === 0) {
                     await i.reply({ content: '⚠️ テキストチャンネルと、監視するボイスチャンネルを最低1つは選択してください。', ephemeral: true});
                    return;
                }

                client.settings[guildId] = {
                    notification_channel_id: selectedTextChannelId,
                    voice_channel_ids: selectedVoiceChannelIds,
                };

                saveSettings(client.settings);
                await i.update({ content: '✅ 設定を保存しました！', components: [] });
                collector.stop();
            }
        });

        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                interaction.editReply({ content: '🕒 タイムアウトしました。設定を続ける場合は、もう一度コマンドを実行してください。', components: [] });
            }
        });
    },
};

