const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType
} = require('discord.js');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
    }

    async createComponents() {
        // 送信可能なテキストチャンネルのみをフィルタリング
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === ChannelType.GuildText && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );

        // ボイスチャンネルのみをフィルタリング
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === ChannelType.GuildVoice);

        const options = textChannels.map(ch => ({
            label: ch.name,
            value: ch.id
        })).slice(0, 25);

        // 通話開始通知用
        const notificationChannelSelect = new StringSelectMenuBuilder()
            .setCustomId('notification_channel_select')
            .setPlaceholder('通話開始を通知するチャンネルを選択...')
            .addOptions(options);

        // VC監視用
        const voiceChannelSelect = new StringSelectMenuBuilder()
            .setCustomId('voice_channel_select')
            .setPlaceholder('通知対象のVCを複数選択...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        // VCログ通知用
        const logChannelSelect = new StringSelectMenuBuilder()
            .setCustomId('log_channel_select')
            .setPlaceholder('管理用VCログを通知するチャンネルを選択...')
            .addOptions(options)
            .setRequired(false); // 必須ではない

        const saveButton = new ButtonBuilder()
            .setCustomId('save_settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        return [
            new ActionRowBuilder().addComponents(notificationChannelSelect),
            new ActionRowRowBuilder().addComponents(voiceChannelSelect),
            new ActionRowBuilder().addComponents(logChannelSelect),
            new ActionRowBuilder().addComponents(saveButton),
        ];
    }
}

module.exports = {
    SettingsView
};