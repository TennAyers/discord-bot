const {
    Events,
    EmbedBuilder
} = require('discord.js');

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) { // client を引数として受け取るように修正
        const member = newState.member;
        if (member.user.bot) return;

        const guildId = newState.guild.id;
        // client.settings から設定を読み込むように修正
        if (!client.settings[guildId]) return;

        const serverSettings = client.settings[guildId];
        // 設定ファイルからキーを 'voice_channel_ids' と 'notification_channel_id' に修正
        const targetVoiceChannelIds = serverSettings.voiceChannelIds || [];
        const notificationChannelId = serverSettings.notificationChannelId;


        if (!targetVoiceChannelIds.length || !notificationChannelId) return;

        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;

        // ユーザーが監視対象のボイスチャンネルに参加した時
        if (newChannelId && targetVoiceChannelIds.includes(newChannelId)) {
            // チャンネルの移動があり、かつ、参加したチャンネルの人数が1人（最初に入った人）の場合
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