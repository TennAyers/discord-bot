const { SlashCommandBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { loadSettings, saveSettings } = require('../settings');

// 一時的に設定を保持する変数
let tempSettings = {};

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        // スラッシュコマンドで呼び出された場合
        if (interaction.isChatInputCommand()) {
            tempSettings[interaction.guild.id] = {
                notification_channel_id: null,
                voice_channel_ids: []
            };
            await interaction.reply({
                content: "通話開始通知の設定を行います。各項目を選択して「設定を保存」ボタンを押してください。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
            return;
        }

        // コンポーネント操作の場合
        if (interaction.isMessageComponent()) {
            const guildId = interaction.guild.id;

            if (!tempSettings[guildId]) {
                 tempSettings[guildId] = { notification_channel_id: null, voice_channel_ids: [] };
            }

            // テキストチャンネル選択
            if (interaction.customId === 'text-channel-select') {
                tempSettings[guildId].notification_channel_id = interaction.values[0];
                await interaction.deferUpdate(); // メッセージを出さずに操作を完了
            }
            // ボイスチャンネル選択
            else if (interaction.customId === 'voice-channel-select') {
                tempSettings[guildId].voice_channel_ids = interaction.values;
                await interaction.deferUpdate(); // メッセージを出さずに操作を完了
            }
            // 保存ボタン
            else if (interaction.customId === 'save-settings') {
                if (!tempSettings[guildId].notification_channel_id || tempSettings[guildId].voice_channel_ids.length === 0) {
                    return interaction.reply({ content: '❌ 通知用チャンネルと監視対象VCの両方を設定してください。', flags: MessageFlags.Ephemeral });
                }
                
                // client.settings に保存し、ファイルにも書き込む
                client.settings[guildId] = tempSettings[guildId];
                saveSettings(client.settings);

                delete tempSettings[guildId]; // 一時データを削除

                await interaction.reply({ content: '🎉 設定を保存しました！', flags: MessageFlags.Ephemeral });
            }
        }
    },
};