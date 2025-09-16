const { Events, ActivityType } = require('discord.js');

module.exports = {
	name: Events.ClientReady,
	once: true,
	async execute(client) {
		console.log(`Ready! Logged in as ${client.user.tag}`);

        try {
            // Bot起動時にコマンドをDiscordに登録
            await client.application.commands.set(client.commands.map(cmd => cmd.data));
            console.log(`Successfully reloaded ${client.commands.size} application (/) commands.`);
        } catch (error) {
            console.error('Failed to reload application (/) commands:', error);
        }

        // Botのステータスを設定
        const activity = {
            type: ActivityType.Watching,
            name: "サーバーを監視中"
        };
        client.user.setPresence({ activities: [activity], status: 'online' });

        // 参加サーバーのリストをログに表示
        console.log("----------参加サーバー----------");
        console.log(client.guilds.cache.map(guild => `${guild.name} || ${guild.memberCount}人`).join("\n"));
        console.log("------------------------------");
	},
};