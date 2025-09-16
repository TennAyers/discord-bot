const { SlashCommandBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { saveSettings } = require('../settings');

let tempSettings = {};

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知や入退室ログの設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;

        if (interaction.isChatInputCommand()) {
            tempSettings[guildId] = { ...client.settings[guildId] } || {}; // 既存の設定を読み込む
            await interaction.reply({
                content: "通話関連の設定を行います。各項目を選択して「設定を保存」ボタンを押してください。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
            return;
        }

        if (interaction.isMessageComponent()) {
            if (!tempSettings[guildId]) tempSettings[guildId] = {};

            if (interaction.customId === 'notification_channel_select') {
                tempSettings[guildId].notification_channel_id = interaction.values[0];
                await interaction.deferUpdate();
            }
            else if (interaction.customId === 'voice_channel_select') {
                tempSettings[guildId].voice_channel_ids = interaction.values;
                await interaction.deferUpdate();
            }
            else if (interaction.customId === 'log_channel_select') {
                tempSettings[guildId].log_channel_id = interaction.values[0];
                await interaction.deferUpdate();
            }
            else if (interaction.customId === 'save_settings') {
                client.settings[guildId] = tempSettings[guildId];
                saveSettings(client.settings);
                delete tempSettings[guildId];
                await interaction.reply({ content: '🎉 設定を保存しました！', flags: MessageFlags.Ephemeral });
            }
        }
    },
};