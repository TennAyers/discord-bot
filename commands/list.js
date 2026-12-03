const { SlashCommandBuilder, EmbedBuilder, Collection } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('list')
        .setDescription('VCの参加者リストを表示し、ロビーを作成します。'),
    async execute(interaction, client) {
        if (!interaction.member.voice.channel) {
            return interaction.reply({ content: "❌ まずVCに参加してください。", ephemeral: true });
        }
        const players = interaction.member.voice.channel.members.filter(m => !m.user.bot);
        if (players.size === 0) {
            return interaction.reply({ content: "❌ VCに誰もいません。", ephemeral: true });
        }
        
        client.lobbies.set(interaction.guild.id, {
            players: players.map(m => m),
            spectator: null,
            combinations: []
        });

        // 新しい表示形式
        const playersList = players.map((p, i) => {
            const rankInfo = getPlayerRank(p);
            return `${i} - **@${p.displayName}**`;
        }).join(' ');

        const embed = new EmbedBuilder()
            .setTitle(`**メンバーの詳細情報　(${players.size}/${players.size})**`)
            .setColor(0x0000ff)
            .addFields(
                { name: "**IgnoreID**", value: playersList },
                { 
                    name: "**✔ IgnoreIDを使用すると、指定のメンバーを除外した状態でチーム分けができます。**", 
                    value: "例）/teams exclude_number:5 や /teams exclude_number:7" 
                }
            );

        await interaction.reply({ embeds: [embed] });
    },
};