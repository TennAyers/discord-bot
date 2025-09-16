const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { saveSettings } = require('../settings');

// 一時的な設定はサーバーIDごとに管理
let tempSettings = {};

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知や入退室ログの設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;

        // スラッシュコマンドで呼び出された場合
        if (interaction.isChatInputCommand()) {
            // 既存の設定を読み込んで一時データとして保持
            tempSettings[guildId] = { ...client.settings[guildId] } || {};
            await interaction.reply({
                content: "通話関連の設定を行います。各項目を選択して「設定を保存」ボタンを押してください。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
            return;
        }

        // ボタンやメニューで呼び出された場合
        if (interaction.isMessageComponent()) {
            if (!tempSettings[guildId]) {
                // もし一時データがなければ、現在の設定を読み込む
                tempSettings[guildId] = { ...client.settings[guildId] } || {};
            }

            // 各メニューの選択を一時データに保存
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
            // 保存ボタンが押された場合
            else if (interaction.customId === 'save_settings') {
                // 一時データを本データに反映し、ファイルに保存
                client.settings[guildId] = tempSettings[guildId];
                saveSettings(client.settings);
                delete tempSettings[guildId]; // 一時データを削除
                // 元のメッセージを更新して、コンポーネントを削除
                await interaction.update({ content: '🎉 設定を保存しました！', components: [] });
            }
        }
    },
};