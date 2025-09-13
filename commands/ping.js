const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Ping値を計測します'),

    async execute(interaction) {
        // clientオブジェクトはinteractionから取得します
        const client = interaction.client;
        const msg = await interaction.reply({ content: `計算中...`, ephemeral: true, fetchReply: true });
        
        const latency = msg.createdTimestamp - interaction.createdTimestamp;
        await interaction.editReply({ content: `Pong! 応答速度: ${latency}ms, APIレイテンシ: ${Math.round(client.ws.ping)}ms 🛰️`});
    },
};
