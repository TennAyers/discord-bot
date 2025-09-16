const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
    }

    async createComponents() {
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === 2);

        // 通話開始通知チャンネル
        const notificationChannelMenu = new StringSelectMenuBuilder()
            .setCustomId('notification_channel_select')
            .setPlaceholder('① 通話開始を通知するチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        // 監視対象ボイスチャンネル
        const voiceChannelMenu = new StringSelectMenuBuilder()
            .setCustomId('voice_channel_select')
            .setPlaceholder('② 通知の対象にするVCを複数選択...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));
        
        // 入退室ログチャンネル
        const logChannelMenu = new StringSelectMenuBuilder()
            .setCustomId('log_channel_select')
            .setPlaceholder('③ [任意] 全ての入退室ログを出力するch...')
            .addOptions(textChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        const saveButton = new ButtonBuilder()
            .setCustomId('save_settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        return [
            new ActionRowBuilder().addComponents(notificationChannelMenu),
            new ActionRowBuilder().addComponents(voiceChannelMenu),
            new ActionRowBuilder().addComponents(logChannelMenu),
            new ActionRowBuilder().addComponents(saveButton),
        ];
    }
}

module.exports = { SettingsView };