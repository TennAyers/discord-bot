const { Events, EmbedBuilder } = require('discord.js');

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        const member = newState.member;
        if (member.user.bot) return;

        const guildId = newState.guild.id;
        // client.settings が存在しない場合、またはサーバーの設定がない場合は処理を中断
        if (!client.settings || !client.settings[guildId]) return;

        const serverSettings = client.settings[guildId];
        const targetVoiceChannelIds = serverSettings.voice_channel_ids || [];
        const notificationChannelId = serverSettings.notification_channel_id;

        if (!targetVoiceChannelIds.length || !notificationChannelId) return;

        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;

        // 誰かが監視対象のVCに入室した場合
        if (newChannelId && targetVoiceChannelIds.includes(newChannelId)) {
            // それが移動ではなく、純粋な入室で、かつVCに自分一人が入った場合
            if (oldChannelId !== newChannelId && newState.channel.members.size === 1) {
                const notificationChannel = client.channels.cache.get(notificationChannelId);
                if (notificationChannel) {
                    try {
                        const embed = new EmbedBuilder()
                            .setDescription(`**📞 ${member.displayName} が通話を始めました**`)
                            .setColor('Green');
                        await notificationChannel.send({ embeds: [embed] });
                    } catch (error) {
                        console.error(`通知の送信に失敗しました (チャンネルID: ${notificationChannelId}):`, error);
                    }
                } else {
                    console.warn(`通知チャンネルが見つかりませんでした。ID: ${notificationChannelId}`);
                }
            }
        }
    },
};
// ★★★★★ 修正点 ★★★★★
// ファイルの末尾にあった不要な "}" を削除しました。
