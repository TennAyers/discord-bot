const { SlashCommandBuilder } = require('discord.js');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('ping')
		.setDescription('Ping値を計測します'),

	async execute(interaction, client) { // 引数の順番を (interaction, client) に統一
		// 🔽 この中では client を再宣言しない
		await interaction.reply({ content: `計算中`, ephemeral: true });
		// 引数で受け取った client をそのまま使用する
		await interaction.editReply({ content: `Pong! APIレイテンシ : ${Math.round(client.ws.ping)}ms 🛰️`, ephemeral: true });
	},
};