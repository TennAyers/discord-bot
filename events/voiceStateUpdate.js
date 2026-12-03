const { Events, EmbedBuilder } = require('discord.js');
const db = require('../db');

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        try {
            const member = newState?.member;
            if (!member || member.user?.bot) return;

            const guildId = newState.guild?.id;
            if (!guildId) return;

            const serverSettings = await db.getGuildSettings(guildId);
            if (!serverSettings) return;

            const targetVoiceChannelIds = Array.isArray(serverSettings.voice_channel_ids)
                ? serverSettings.voice_channel_ids
                : [];
            const notificationChannelId = serverSettings.notification_channel_id;

            if (!targetVoiceChannelIds.length || !notificationChannelId) return;

            const oldChannelId = oldState.channelId;
            const newChannelId = newState.channelId;

            // 監視対象VCへ最初の1人（Bot除く）が入室したときに通知
            if (newChannelId && newState.channel && targetVoiceChannelIds.includes(newChannelId)) {
                const humanMembers = newState.channel.members.filter(m => !m.user.bot);
                if (oldChannelId !== newChannelId && humanMembers.size === 1) {
                    let notificationChannel = client.channels.cache.get(notificationChannelId);
                    if (!notificationChannel) {
                        notificationChannel = await client.channels.fetch(notificationChannelId).catch(() => null);
                    }
                    if (notificationChannel && notificationChannel.isTextBased()) {
                        const embed = new EmbedBuilder()
                            .setDescription(`**📞 ${member.displayName} が <#${newChannelId}> で通話を始めました**`)
                            .setColor('Green')
                            .setTimestamp();
                        await notificationChannel.send({ embeds: [embed] });
                    } else {
                        console.warn(`[VoiceStateUpdate] 送信可能な通知チャンネルが見つかりません ID: ${notificationChannelId}`);
                    }
                }
            }
        } catch (error) {
            console.error('[VoiceStateUpdate Error]', error);
        }
    },
};
