const {
    Events,
    EmbedBuilder
} = require('discord.js');

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        const member = newState.member;
        if (member.user.bot) return;

        const guildId = newState.guild.id;
        if (!client.settings[guildId]) return;

        const serverSettings = client.settings[guildId];
        const targetVoiceChannelIds = serverSettings.voice_channel_ids || [];
        const notificationChannelId = serverSettings.notification_channel_id;

        if (!targetVoiceChannelIds.length || !notificationChannelId) return;

        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;

        if (newChannelId && targetVoiceChannelIds.includes(newChannelId)) {
            if (oldChannelId !== newChannelId && newState.channel.members.size === 1) {
                const notificationChannel = client.channels.cache.get(notificationChannelId);
                if (notificationChannel) {
                    const embed = new EmbedBuilder()
                        .setDescription(`**📞 ${member.displayName} が通話を始めました**`)
                        .setColor('Green');
                    await notificationChannel.send({
                        embeds: [embed]
                    });
                } else {
                    console.warn(`通知チャンネルが見つかりませんでした。ID: ${notificationChannelId}`);
                }
            }
        }
    },
};