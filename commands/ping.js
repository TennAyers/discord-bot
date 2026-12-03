const { SlashCommandBuilder, MessageFlags } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Ping値を計測します'),

    async execute(interaction, client) {
        const sent = await interaction.reply({ content: '計算中...', flags: MessageFlags.Ephemeral, withResponse: true });
        const wsPing = client.ws.ping;
        const rtt = sent?.resource?.message
            ? sent.resource.message.createdTimestamp - interaction.createdTimestamp
            : Math.max(0, Date.now() - interaction.createdTimestamp);
        const wsText = wsPing >= 0 ? `${Math.round(wsPing)}ms` : '計測中';
        await interaction.editReply({
            content: `Pong! 応答速度: ${rtt}ms / APIレイテンシ: ${wsText} 🛰️`
        });
    },
};
