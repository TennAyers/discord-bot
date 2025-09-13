const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Ping値を計測します'),

    // 引数の順番を(interaction, client)にするのが一般的です
    async execute(interaction, client) { 
        // 1. 最初の返信をする（この時点の時刻を記録する）
        const sent = await interaction.reply({ 
            content: `Pinging...`, 
            ephemeral: true,
            fetchReply: true // 送信したメッセージの情報を取得するために必要
        });

        // 2. APIレイテンシとボットの応答速度を計算
        const apiLatency = Math.round(client.ws.ping);
        const botLatency = sent.createdTimestamp - interaction.createdTimestamp;

        // 3. 結果を編集して表示
        await interaction.editReply({ 
            content: `Pong! 🏓\nAPIレイテンシ: **${apiLatency}**ms 🛰️\nボットの応答速度: **${botLatency}**ms 🤖`
        });
    },
};