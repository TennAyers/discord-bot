const {
    Events,
    EmbedBuilder,
    Colors
} = require('discord.js');

function formatTime() {
    return new Date().toLocaleString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

function getActionDescription(oldState, newState) {
    const oldChannelId = oldState.channelId;
    const newChannelId = newState.channelId;
    
    if (!oldChannelId && newChannelId) {
        return {
            action: 'join',
            description: `<#${newChannelId}> に参加`,
            color: Colors.Green,
            emoji: '🟢'
        };
    } else if (oldChannelId && !newChannelId) {
        return {
            action: 'leave',
            description: `<#${oldChannelId}> から退出`,
            color: Colors.Red,
            emoji: '🔴'
        };
    } else if (oldChannelId && newChannelId && oldChannelId !== newChannelId) {
        return {
            action: 'move',
            description: `<#${oldChannelId}> → <#${newChannelId}> に移動`,
            color: Colors.Blue,
            emoji: '🔄'
        };
    }
    
    // ミュート/ミュート解除などの状態変更
    const changes = [];
    if (oldState.mute !== newState.mute) {
        changes.push(newState.mute ? 'ミュート' : 'ミュート解除');
    }
    if (oldState.deaf !== newState.deaf) {
        changes.push(newState.deaf ? 'スピーカーミュート' : 'スピーカーミュート解除');
    }
    if (oldState.selfMute !== newState.selfMute) {
        changes.push(newState.selfMute ? 'セルフミュート' : 'セルフミュート解除');
    }
    if (oldState.selfDeaf !== newState.selfDeaf) {
        changes.push(newState.selfDeaf ? 'セルフスピーカーミュート' : 'セルフスピーカーミュート解除');
    }
    if (oldState.streaming !== newState.streaming) {
        changes.push(newState.streaming ? '配信開始' : '配信終了');
    }
    if (oldState.selfVideo !== newState.selfVideo) {
        changes.push(newState.selfVideo ? 'カメラオン' : 'カメラオフ');
    }
    
    if (changes.length > 0) {
        return {
            action: 'status',
            description: `<#${newChannelId}> で ${changes.join(', ')}`,
            color: Colors.Yellow,
            emoji: '🟡'
        };
    }
    
    return null;
}

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        const member = newState.member;
        if (member.user.bot) return;

        const guildId = newState.guild.id;
        const serverSettings = client.settings[guildId];
        if (!serverSettings) return;

        const targetVoiceChannelIds = serverSettings.voice_channel_ids || [];
        const notificationChannelId = serverSettings.notification_channel_id;
        const logChannelId = serverSettings.log_channel_id;

        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;
        
        // 監視対象チャンネルに関連するアクションかチェック
        const isTargetAction = targetVoiceChannelIds.includes(oldChannelId) || 
                              targetVoiceChannelIds.includes(newChannelId);

        if (!isTargetAction) return;

        const actionInfo = getActionDescription(oldState, newState);
        if (!actionInfo) return;

        // 通知機能（通話開始のみ）
        if (actionInfo.action === 'join' && notificationChannelId && newState.channel.members.size === 1) {
            const notificationChannel = client.channels.cache.get(notificationChannelId);
            if (notificationChannel) {
                const embed = new EmbedBuilder()
                    .setDescription(`**📞 ${member.displayName} が通話を始めました**`)
                    .setColor(Colors.Green)
                    .addFields([
                        {
                            name: 'チャンネル',
                            value: `<#${newChannelId}>`,
                            inline: true
                        }
                    ])
                    .setTimestamp();

                try {
                    await notificationChannel.send({ embeds: [embed] });
                } catch (error) {
                    console.warn(`通知送信エラー (チャンネル: ${notificationChannelId}):`, error.message);
                }
            }
        }

        // ログ機能（全てのアクション）
        if (logChannelId) {
            const logChannel = client.channels.cache.get(logChannelId);
            if (logChannel) {
                const logEmbed = new EmbedBuilder()
                    .setAuthor({
                        name: member.displayName,
                        iconURL: member.user.displayAvatarURL({ dynamic: true })
                    })
                    .setDescription(`${actionInfo.emoji} ${actionInfo.description}`)
                    .setColor(actionInfo.color)
                    .addFields([
                        {
                            name: 'ユーザー',
                            value: `${member} (${member.user.tag})`,
                            inline: true
                        },
                        {
                            name: 'アクション',
                            value: actionInfo.action,
                            inline: true
                        },
                        {
                            name: '時刻',
                            value: formatTime(),
                            inline: true
                        }
                    ])
                    .setFooter({ 
                        text: `User ID: ${member.id}`,
                        iconURL: newState.guild.iconURL({ dynamic: true })
                    })
                    .setTimestamp();

                // 追加情報
                if (actionInfo.action === 'join' && newState.channel) {
                    logEmbed.addFields([
                        {
                            name: '参加者数',
                            value: `${newState.channel.members.size}人`,
                            inline: true
                        }
                    ]);
                }

                try {
                    await logChannel.send({ embeds: [logEmbed] });
                } catch (error) {
                    console.warn(`ログ送信エラー (チャンネル: ${logChannelId}):`, error.message);
                }
            }
        }
    },
};