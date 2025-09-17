const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
        this.notificationChannelId = null;
        this.voiceChannelIds = [];
    }

    async createComponents() {
        const components = [];
        
        // テキストチャンネル選択
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        
        if (textChannels.size > 0) {
            const textSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('text-channel-select')
                .setPlaceholder('通知を送るテキストチャンネルを選択...')
                .addOptions(textChannels.map(ch => ({
                    label: ch.name,
                    value: ch.id,
                    description: `#${ch.name}`
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(textSelectMenu));
        }

        // ボイスチャンネル選択
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === 2);
        
        if (voiceChannels.size > 0) {
            const voiceSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('voice-channel-select')
                .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
                .setMinValues(1)
                .setMaxValues(Math.min(voiceChannels.size, 25))
                .addOptions(voiceChannels.map(ch => ({
                    label: ch.name,
                    value: ch.id,
                    description: `🔊 ${ch.name}`
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(voiceSelectMenu));
        }

        // 保存ボタン
        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success)
            .setEmoji('💾');

        components.push(new ActionRowBuilder().addComponents(saveButton));

        return components;
    }
}

module.exports = {
    SettingsView
};