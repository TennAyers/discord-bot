// components/settingsView.js

const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');
const { saveSettings } = require('../settings');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
        this.notificationChannelId = null;
        this.voiceChannelIds = [];
    }

    createComponents() {
        // --- テキストチャンネルの取得 (変更なし) ---
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('text-channel-select')
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        // --- ボイスチャンネルの取得と並び替え (修正点) ---
        const voiceChannels = this.guild.channels.cache
            .filter(ch => ch.type === 2) // ボイスチャンネルのみ
            .sort((a, b) => a.position - b.position); // サーバーの並び順にソート

        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('voice-channel-select')
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        // --- ボタンの作成 (修正点) ---
        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        const resetButton = new ButtonBuilder() // 「初期化」ボタンを追加
            .setCustomId('reset-settings')
            .setLabel('設定を初期化')
            .setStyle(ButtonStyle.Danger);

        const textChannelRow = new ActionRowBuilder().addComponents(textSelectMenu);// components/settingsView.js
        const voiceChannelRow = new ActionRowBuilder().addComponents(voiceSelectMenu);
        const buttonRow = new ActionRowBuilder().addComponents(saveButton, resetButton); // 2つのボタンを同じ行に配置

        return [textChannelRow, voiceChannelRow, buttonRow];
    }

    async handleSelect(interaction) {
        if (interaction.customId === 'text-channel-select') {
            this.notificationChannelId = interaction.values[0];
        } else if (interaction.customId === 'voice-channel-select') {
            this.voiceChannelIds = interaction.values;
        }
        await interaction.deferUpdate();
    }

    async handleButtonClick(interaction) {
        const bot = interaction.client;
        const guildId = interaction.guild.id;

        // ---- 「設定を保存」ボタンの処理 ----
        if (interaction.customId === 'save-settings') {
            if (this.notificationChannelId && this.voiceChannelIds.length > 0) {
                const settingsData = {
                    notification_channel_id: this.notificationChannelId,
                    voice_channel_ids: this.voiceChannelIds,
                };
                bot.settings.set(guildId, settingsData);
                saveSettings(Object.fromEntries(bot.settings));

                const notiChName = interaction.guild.channels.cache.get(this.notificationChannelId)?.name;
                const vcChNames = this.voiceChannelIds.map(vid => interaction.guild.channels.cache.get(vid)?.name);

                const embed = new EmbedBuilder()
                    .setTitle("✅ 設定を保存しました")
                    .setColor('Green')
                    .addFields(
                        { name: "通知先チャンネル", value: `#${notiChName}`, inline: false },
                        { name: "監視対象ボイスチャンネル", value: vcChNames.map(name => `🔊 ${name}`).join('\n'), inline: false }
                    );
                
                await interaction.update({ embeds: [embed], components: [] });
                return true; // コレクターを停止させるために true を返す
            } else {
                await interaction.reply({
                    content: "❌ 通知先チャンネルと、監視対象のボイスチャンネルを両方選択してください。",
                    ephemeral: true
                });
                return false;
            }
        }
        
        // ---- 「設定を初期化」ボタンの処理 (修正点) ----
        if (interaction.customId === 'reset-settings') {
            bot.settings.delete(guildId);
            saveSettings(Object.fromEntries(bot.settings)); // 変更をファイルに保存

            const embed = new EmbedBuilder()
                .setTitle("✅ 設定を初期化しました")
                .setDescription("このサーバーの通知設定がリセットされました。")
                .setColor('Green');

            await interaction.update({ embeds: [embed], components: [] });
            return true; // コレクターを停止させるために true を返す
        }
        
        return false;
    }
}

module.exports = { SettingsView };