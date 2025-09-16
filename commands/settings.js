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

    // ▼▼▼ 全体を修正 ▼▼▼
    async execute(interaction, client) {
        // スラッシュコマンドが実行された時
        if (interaction.type === InteractionType.ApplicationCommand) {
            // 現在の設定を読み込んで、一時保存領域にセット
            const currentSettings = client.settings[interaction.guild.id] || {};
            userSelections.set(interaction.user.id, {
                notificationChannelId: currentSettings.notificationChannelId,
                voiceChannelIds: currentSettings.voiceChannelIds || [],
            });

            await interaction.reply({
                content: "通話開始通知の設定を行います。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
            return;
        }

        // メッセージコンポーネント（ボタンやプルダウン）が操作された時
        if (!interaction.isMessageComponent()) return;

        const selection = userSelections.get(interaction.user.id);
        if (!selection) {
            await interaction.update({ content: "設定セッションの有効期限が切れました。お手数ですが、もう一度 `/settings` コマンドを実行してください。", components: [] });
            return;
        }

        // プルダウンメニュー（テキストチャンネル選択）
        if (interaction.customId === 'text-channel-select') {
            selection.notificationChannelId = interaction.values[0];
            await interaction.reply({ content: `✅ 通知チャンネルを <#${interaction.values[0]}> に仮選択しました。`, ephemeral: true });
        }
        // プルダウンメニュー（ボイスチャンネル選択）
        else if (interaction.customId === 'voice-channel-select') {
            selection.voiceChannelIds = interaction.values;
            await interaction.reply({ content: `✅ 監視ボイスチャンネルを ${interaction.values.length} 件仮選択しました。`, ephemeral: true });
        }
        // ボタン（設定を保存）
        else if (interaction.customId === 'save-settings') {
            if (!selection.notificationChannelId || selection.voiceChannelIds.length === 0) {
                await interaction.reply({ content: '❌ 通知用チャンネルと、監視対象のボイスチャンネルを両方選択してください。', ephemeral: true });
                return;
            }

            const guildId = interaction.guild.id;
            if (!client.settings[guildId]) {
                client.settings[guildId] = {};
            }
            client.settings[guildId].notificationChannelId = selection.notificationChannelId;
            client.settings[guildId].voiceChannelIds = selection.voiceChannelIds;

            saveSettings(client.settings);
            userSelections.delete(interaction.user.id); // 一時データを削除

            await interaction.update({ content: '✔️ 設定を保存しました！', components: [] });
        }

        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                interaction.editReply({ content: '🕒 タイムアウトしました。設定を続ける場合は、もう一度コマンドを実行してください。', components: [] });
            }
        });
    },
};

