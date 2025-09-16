const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings_view')
        .setDescription('現在の通話関連設定を表示します。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const settings = client.settings[guildId];

        if (!settings) {
            return interaction.reply({ content: '⚙️ このサーバーにはまだ設定がありません。', ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setTitle('⚙️ 現在の通話関連設定')
            .setColor(0x00bfff);

        // 通話開始通知の設定
        if (settings.notification_channel_id && settings.voice_channel_ids?.length > 0) {
            const notifyChannel = interaction.guild.channels.cache.get(settings.notification_channel_id)?.name || '不明なチャンネル';
            const voiceChannels = settings.voice_channel_ids.map(id => interaction.guild.channels.cache.get(id)?.name || '不明なVC').join('\n');
            embed.addFields(
                { name: '通話開始通知チャンネル', value: `\`${notifyChannel}\``, inline: true },
                { name: '監視対象ボイスチャンネル', value: `\`\`\`\n${voiceChannels}\n\`\`\``, inline: false }
            );
        } else {
             embed.addFields({ name: '通話開始通知', value: '未設定です。' });
        }

        // 入退室ログの設定
        if (settings.log_channel_id) {
            const logChannel = interaction.guild.channels.cache.get(settings.log_channel_id)?.name || '不明なチャンネル';
            embed.addFields({ name: '入退室ログ出力チャンネル', value: `\`${logChannel}\`` });
        } else {
            embed.addFields({ name: '入退室ログ', value: '無効です。' });
        }
        
        await interaction.reply({ embeds: [embed], ephemeral: true });
    },
};