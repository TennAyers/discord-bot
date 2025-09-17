const {
    Events,
    EmbedBuilder
} = require('discord.js');
const {
    loadSettings
} = require('../settings'); // settings.jsからloadSettingsをインポート

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        // ボットは無視
        if (newState.member.user.bot) return;

        const settings = loadSettings();
        const guildSettings = settings[newState.guild.id];

        // サーバーの設定がない場合は何もしない
        if (!guildSettings) return;

        // --- 1. 既存の通話開始通知機能 ---
        const targetVoiceChannelIds = guildSettings.voice_channel_ids || [];
        const notificationChannelId = guildSettings.notification_channel_id;

        if (targetVoiceChannelIds.length > 0 && notificationChannelId) {
            const oldChannelId = oldState.channelId;
            const newChannelId = newState.channelId;

            // 指定されたVCに、誰かが初めて入室したとき
            if (newChannelId && targetVoiceChannelIds.includes(newChannelId) && oldChannelId !== newChannelId) {
                if (newState.channel.members.size === 1) {
                    const notificationChannel = client.channels.cache.get(notificationChannelId);
                    if (notificationChannel) {
                        const embed = new EmbedBuilder()
                            .setDescription(`**📞 ${newState.member.displayName} が <#${newChannelId}> で通話を始めました**`)
                            .setColor('Green');
                        await notificationChannel.send({
                            embeds: [embed]
                        });
                    }
                }
            }
        }

        // --- 2. 新しい管理用VCログ機能 ---
        const logChannelId = guildSettings.log_channel_id;
        if (logChannelId) {
            const logChannel = client.channels.cache.get(logChannelId);
            if (!logChannel) return; // ログチャンネルが見つからない

            const member = newState.member;
            let embed;

            // VCに入室した
            if (!oldState.channelId && newState.channelId) {
                embed = new EmbedBuilder()
                    .setColor('Blue')
                    .setAuthor({
                        name: `${member.displayName} がVCに参加しました`,
                        iconURL: member.user.displayAvatarURL()
                    })
                    .setDescription(`**チャンネル:** <#${newState.channelId}>`)
                    .setTimestamp();
                await logChannel.send({
                    embeds: [embed]
                });
            }
            // VCから退室した
            else if (oldState.channelId && !newState.channelId) {
                embed = new EmbedBuilder()
                    .setColor('Red')
                    .setAuthor({
                        name: `${member.displayName} がVCから退出しました`,
                        iconURL: member.user.displayAvatarURL()
                    })
                    .setDescription(`**チャンネル:** <#${oldState.channelId}>`)
                    .setTimestamp();
                await logChannel.send({
                    embeds: [embed]
                });
            }
            // VC間を移動した
            else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
                embed = new EmbedBuilder()
                    .setColor('Grey')
                    .setAuthor({
                        name: `${member.displayName} がVCを移動しました`,
                        iconURL: member.user.displayAvatarURL()
                    })
                    .setDescription(`**移動元:** <#${oldState.channelId}>\n**移動先:** <#${newState.channelId}>`)
                    .setTimestamp();
                await logChannel.send({
                    embeds: [embed]
                });
            }
        }
    },
};