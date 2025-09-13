const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');

class SettingsView {
    constructor(guild, currentSettings = {}) {
        this.guild = guild;
        this.currentSettings = currentSettings;
    }

    async createComponents() {
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === ChannelType.GuildText && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === ChannelType.GuildVoice);

        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('text-channel-select')
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({
                label: ch.name,
                value: ch.id,
                // 現在の設定値であればデフォルトで選択状態にする
                default: this.currentSettings.notification_channel_id === ch.id
            })).slice(0, 25));

        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('voice-channel-select')
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(0) // 0も許可
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({
                label: ch.name,
                value: ch.id,
                // 現在の設定値に含まれていればデフォルトで選択状態にする
                default: this.currentSettings.voice_channel_ids?.includes(ch.id)
            })).slice(0, 25));

        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        return [
            new ActionRowBuilder().addComponents(textSelectMenu),
            new ActionRowBuilder().addComponents(voiceSelectMenu),
            new ActionRowBuilder().addComponents(saveButton),
        ];
    }
}

module.exports = { SettingsView };
