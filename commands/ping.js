const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Ping値を計測します'),

    // ★★★★★ 修正点 ★★★★★
    // 引数の順番を (interaction, client) に統一します
    async execute(interaction, client) {
        const sent = await interaction.reply({
            content: `Pinging...`,
            ephemeral: true,
            fetchReply: true
        });

        const apiLatency = Math.round(client.ws.ping);
        const botLatency = sent.createdTimestamp - interaction.createdTimestamp;

        await interaction.editReply({
            content: `Pong! 🏓\nAPIレイテンシ: **${apiLatency}**ms 🛰️\nボットの応答速度: **${botLatency}**ms 🤖`
        });
    },
};
