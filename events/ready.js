const { Events, ActivityType } = require('discord.js');

module.exports = {
    name: Events.ClientReady,
    once: true,
    async execute(readyClient) {
        console.log(`Ready! Logged in as ${readyClient.user.tag}`);
        console.log('----------参加サーバー----------');
        console.log(readyClient.guilds.cache.map(guild => `${guild.name} || ${guild.memberCount}人`).join('\n'));
        console.log('------------------------------');

        try {
            await readyClient.application.commands.set(readyClient.commands.map(cmd => cmd.data));
            console.log(`Successfully reloaded ${readyClient.commands.size} application (/) commands.`);
        } catch (error) {
            console.error('Failed to reload application (/) commands:', error);
        }

        readyClient.user.setPresence({
            activities: [{ type: ActivityType.Watching, name: 'サーバーと出玉を監視中' }],
            status: 'online'
        });
    },
};
