const { Events, EmbedBuilder } = require('discord.js');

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
        
        console.log(`[VoiceStateUpdate] Event triggered for ${member.displayName} in guild ${guildId}`);

        if (!targetVoiceChannelIds.length || !notificationChannelId) {
            console.log('[VoiceStateUpdate] No target channels or notification channel set. Exiting.');
            return;
        }

        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;

        // 監視対象のボイスチャンネルに参加したかをチェック
        if (newChannelId && targetVoiceChannelIds.includes(newChannelId)) {
            console.log(`[VoiceStateUpdate] ${member.displayName} joined a tracked channel: ${newState.channel.name}`);
            
            // チャンネルに参加したのが初めてのメンバー（botを除く）かチェック
            const nonBotMembers = newState.channel.members.filter(m => !m.user.bot);
            console.log(`[VoiceStateUpdate] Channel has ${nonBotMembers.size} non-bot members.`);

            if (oldChannelId !== newChannelId && nonBotMembers.size === 1) {
                console.log(`[VoiceStateUpdate] First user condition met. Sending notification.`);
                const notificationChannel = client.channels.cache.get(notificationChannelId);
                if (notificationChannel) {
                    const embed = new EmbedBuilder()
                        .setDescription(`**📞 ${member.displayName} が通話を始めました**`)
                        .setColor('Green');
                    await notificationChannel.send({ embeds: [embed] });
                    console.log(`[VoiceStateUpdate] Notification sent successfully to #${notificationChannel.name}.`);
                } else {
                    console.warn(`[VoiceStateUpdate] Notification channel not found. ID: ${notificationChannelId}`);
                }
            }
        }
    },
};