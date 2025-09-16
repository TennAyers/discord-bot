const { Events, EmbedBuilder } = require('discord.js');

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState, client) {
        const member = newState.member;
        if (member.user.bot) return;

        const guildId = newState.guild.id;
        const settings = client.settings[guildId];
        if (!settings) return;

        // --- 1. 通話開始通知ロジック (従来通り) ---
        const notifyChannelId = settings.notification_channel_id;
        const targetVcIds = settings.voice_channel_ids || [];
        
        if (notifyChannelId && targetVcIds.length > 0) {
            const newChannelId = newState.channelId;
            const oldChannelId = oldState.channelId;

            if (newChannelId && targetVcIds.includes(newChannelId)) {
                const nonBotMembers = newState.channel.members.filter(m => !m.user.bot);
                if (oldChannelId !== newChannelId && nonBotMembers.size === 1) {
                    const notifyChannel = client.channels.cache.get(notifyChannelId);
                    if (notifyChannel) {
                        const embed = new EmbedBuilder()
                            .setDescription(`**📞 ${member.displayName} が通話を始めました**`)
                            .setColor('Green');
                        await notifyChannel.send({ embeds: [embed] });
                    }
                }
            }
        }

        // --- 2. 管理者向け入退室ログロジック (新規追加) ---
        const logChannelId = settings.log_channel_id;
        if (!logChannelId) return;

        const logChannel = client.channels.cache.get(logChannelId);
        if (!logChannel) {
            console.warn(`Log channel not found for guild ${guildId}. ID: ${logChannelId}`);
            return;
        }

        let embed;
        // 参加
        if (!oldState.channel && newState.channel) {
            embed = new EmbedBuilder()
                .setDescription(`**✅ ${member.displayName}** が \`${newState.channel.name}\` に参加しました。`)
                .setColor('Blue');
        }
        // 退出
        else if (oldState.channel && !newState.channel) {
            embed = new EmbedBuilder()
                .setDescription(`**❌ ${member.displayName}** が \`${oldState.channel.name}\` から退出しました。`)
                .setColor('Red');
        }
        // 移動
        else if (oldState.channel && newState.channel && oldState.channel.id !== newState.channel.id) {
            embed = new EmbedBuilder()
                .setDescription(`**🔄 ${member.displayName}** が \`${oldState.channel.name}\` から \`${newState.channel.name}\` に移動しました。`)
                .setColor('Grey');
        }
        
        if (embed) {
            await logChannel.send({ embeds: [embed.setTimestamp()] });
        }
    },
};