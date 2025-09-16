const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Ping値を計測します'),

        async execute(interaction, client) {
        // clientオブジェクトはinteractionから取得します
        const client = interaction.client;

		await interaction.reply({ content: `計算中`, ephemeral: true });        
        const latency = msg.createdTimestamp - interaction.createdTimestamp;
        await interaction.editReply({ content: `Pong! APIレイテンシ : ${Math.round(client.ws.ping)}ms 🛰️`, ephemeral: true });    },
};
