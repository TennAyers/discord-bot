const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle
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

        // --- 修正点: customIdにサーバーIDを含める ---
        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId(`text-channel-select_${this.guild.id}`)
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId(`voice-channel-select_${this.guild.id}`)
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);
        // -----------------------------------------

        return [
            new ActionRowBuilder().addComponents(textSelectMenu),
            new ActionRowRowBuilder().addComponents(voiceSelectMenu),
            new ActionRowBuilder().addComponents(saveButton),
        ];
    }
}

module.exports = {
    SettingsView
};