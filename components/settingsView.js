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
        const components = [];
        
        // テキストチャンネル選択（通知用）
        const textChannels = this.guild.channels.cache
            .filter(ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages'))
            .sort((a, b) => a.position - b.position); // position順でソート
        
        if (textChannels.size > 0) {
            const notificationSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('notification-channel-select')
                .setPlaceholder('📢 通知を送るテキストチャンネルを選択...')
                .addOptions(textChannels.map(ch => ({
                    label: `# ${ch.name}`,
                    value: ch.id,
                    description: `通話開始の通知を送信`,
                    emoji: '📢'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(notificationSelectMenu));
        }

        // テキストチャンネル選択（ログ用）
        if (textChannels.size > 0) {
            const logSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('log-channel-select')
                .setPlaceholder('📋 ログを送るテキストチャンネルを選択...')
                .addOptions(textChannels.map(ch => ({
                    label: `# ${ch.name}`,
                    value: ch.id,
                    description: `ボイスチャンネルの全アクションをログ`,
                    emoji: '📋'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(logSelectMenu));
        }

        // ボイスチャンネル選択
        const voiceChannels = this.guild.channels.cache
            .filter(ch => ch.type === 2)
            .sort((a, b) => a.position - b.position); // position順でソート
        
        if (voiceChannels.size > 0) {
            const voiceSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('voice-channel-select')
                .setPlaceholder('🔊 監視するボイスチャンネルを複数選択...')
                .setMinValues(1)
                .setMaxValues(Math.min(voiceChannels.size, 25))
                .addOptions(voiceChannels.map(ch => ({
                    label: ch.name,
                    value: ch.id,
                    description: `監視対象: ${ch.members.size}人参加中`,
                    emoji: '🔊'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(voiceSelectMenu));
        }

        // 制御ボタン
        const controlRow = new ActionRowBuilder()
            .addComponents(
                new ButtonBuilder()
                    .setCustomId('save-settings')
                    .setLabel('設定を保存')
                    .setStyle(ButtonStyle.Success)
                    .setEmoji('💾'),
                new ButtonBuilder()
                    .setCustomId('reset-settings')
                    .setLabel('設定をリセット')
                    .setStyle(ButtonStyle.Danger)
                    .setEmoji('🔄')
            );

        components.push(controlRow);

        return components;
    }
}

module.exports = {
    SettingsView
};