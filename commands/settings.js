const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder
} = require('discord.js');
const {
    SettingsView
} = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知とログの設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const currentSettings = client.settings[guildId] || {};
        
        const embed = new EmbedBuilder()
            .setTitle('⚙️ サーバー設定')
            .setDescription('ボイスチャンネルの通知とログ設定を管理します。')
            .setColor(0x5865F2)
            .addFields([
                {
                    name: '📢 通知チャンネル',
                    value: currentSettings.notification_channel_id 
                        ? `<#${currentSettings.notification_channel_id}>` 
                        : '未設定',
                    inline: true
                },
                {
                    name: '📋 ログチャンネル',
                    value: currentSettings.log_channel_id 
                        ? `<#${currentSettings.log_channel_id}>` 
                        : '未設定',
                    inline: true
                },
                {
                    name: '🔊 監視対象VC',
                    value: currentSettings.voice_channel_ids && currentSettings.voice_channel_ids.length > 0
                        ? currentSettings.voice_channel_ids.map(id => `<#${id}>`).join('\n')
                        : '未設定',
                    inline: false
                }
            ])
            .setFooter({ text: '下のメニューから設定を変更してください。' });

        await interaction.reply({
            embeds: [embed],
            components: await new SettingsView(interaction.guild).createComponents(),
            flags: 64,
        });
    },
};