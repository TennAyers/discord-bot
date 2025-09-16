const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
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
        
        // client.lobbiesにプレイヤー情報を保存
        client.lobbies.set(interaction.guild.id, {
            players: players.map(m => m),
            spectator: null,
            combinations: []
        });

        const embed = new EmbedBuilder()
            .setTitle("👥 参加者リスト")
            .setColor(0x0000ff)
            .setDescription(players.map((p, i) => `**${i + 1}.** ${p.displayName} (\`${getPlayerRank(p).name}\`)`).join('\n'));
        
        embed.setFooter({ text: `合計: ${players.size}人 | 次に /teams を実行してください。` });
        
        await interaction.reply({ embeds: [embed] });
    },
};