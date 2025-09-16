const { Events, ActivityType } = require('discord.js');

module.exports = {
	name: Events.ClientReady,
	once: true,
	async execute(client) { // clientを受け取るように修正
		console.log(`Ready! Logged in as ${client.user.tag}`);
        console.log("----------参加サーバー----------")
        console.log(client.guilds.cache.map(guild => `${guild.name} || ${guild.memberCount}人`).join("\n"))
        console.log("------------------------------")
		
		// --- 修正点: main.jsから処理を移管 ---
		try {
			await client.application.commands.set(client.commands.map(cmd => cmd.data));
			console.log(`Successfully reloaded ${client.commands.size} application (/) commands.`);
		} catch (error) {
			console.error('Failed to reload application (/) commands:', error);
		}
		const activity = {
			type: ActivityType.Watching,
			name: "サーバーを監視中"
		};
		client.user.setPresence({ activities: [activity], status: 'online' });
		// ------------------------------------
	},
};