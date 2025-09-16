const { SlashCommandBuilder, PermissionFlagsBits, InteractionType } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { saveSettings } = require('../settings');

// ユーザーごとの設定内容を一時的に保存する場所
const userSelections = new Map();

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        // スラッシュコマンドが実行された時
        if (interaction.isChatInputCommand()) {
            const currentSettings = client.settings[interaction.guild.id] || {};
            userSelections.set(interaction.user.id, {
                notificationChannelId: currentSettings.notificationChannelId,
                voiceChannelIds: currentSettings.voiceChannelIds || [],
            });

            await interaction.reply({
                content: "通話開始通知の設定を行います。\n現在の設定を反映したメニューを表示しました。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
            return;
        }

        // メッセージコンポーネント（ボタンやプルダウン）が操作された時
        if (!interaction.isMessageComponent()) return;

        // 一時保存領域からユーザーの選択状況を取得
        const selection = userSelections.get(interaction.user.id);
        if (!selection) {
            await interaction.update({ content: "設定セッションの有効期限が切れました。お手数ですが、もう一度 `/settings` コマンドを実行してください。", components: [] });
            return;
        }

        // プルダウンメニュー（テキストチャンネル選択）
        if (interaction.customId === 'text-channel-select') {
            selection.notificationChannelId = interaction.values[0];
            // 操作には応答済みであることをDiscordに伝える（メッセージは変更しない）
            await interaction.deferUpdate();
        }
        // プルダウンメニュー（ボイスチャンネル選択）
        else if (interaction.customId === 'voice-channel-select') {
            selection.voiceChannelIds = interaction.values;
            await interaction.deferUpdate();
        }
        // ボタン（設定を保存）
        else if (interaction.customId === 'save-settings') {
            if (!selection.notificationChannelId || selection.voiceChannelIds.length === 0) {
                 // updateではなく、followUpで一時的なエラーメッセージを出す
                await interaction.reply({ content: '❌ 通知用チャンネルと、監視対象のボイスチャンネルを両方選択してください。', ephemeral: true });
                return;
            }

            const guildId = interaction.guild.id;
            // サーバーごとの設定オブジェクトがなければ作成
            if (!client.settings[guildId]) {
                client.settings[guildId] = {};
            }
            client.settings[guildId].notificationChannelId = selection.notificationChannelId;
            client.settings[guildId].voiceChannelIds = selection.voiceChannelIds;

            saveSettings(client.settings);
            userSelections.delete(interaction.user.id); // 一時データを削除

            await interaction.update({ content: '✔️ 設定を保存しました！', components: [] });
        }
    },
};