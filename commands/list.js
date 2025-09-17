const { SlashCommandBuilder, EmbedBuilder, Collection } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('list')
        .setDescription('VCの参加者リストを表示し、ロビーを作成します。'),
    async execute(interaction, client) {
        if (!interaction.member.voice.channel) {
            return interaction.reply({ content: "❌ まずVCに参加してください。", flags: 64 });
        }
        
        const players = interaction.member.voice.channel.members.filter(m => !m.user.bot);
        if (players.size === 0) {
            return interaction.reply({ content: "❌ VCに誰もいません。", flags: 64 });
        }

        // プレイヤーを配列に変換し、表示名順でソート
        const sortedPlayers = Array.from(players.values()).sort((a, b) => 
            a.displayName.localeCompare(b.displayName, 'ja', { numeric: true })
        );

        client.lobbies.set(interaction.guild.id, {
            players: sortedPlayers,
            spectator: null,
            combinations: []
        });

        const embed = new EmbedBuilder()
            .setTitle("👥 参加者リスト")
            .setColor(0x0099ff)
            .setDescription(
                sortedPlayers.map((player, index) => {
                    const rank = getPlayerRank(player);
                    return `**${index + 1}.** ${player.displayName} (${rank.name})`;
                }).join('\n')
            )
            .addFields([
                {
                    name: '📊 統計情報',
                    value: [
                        `👤 合計参加者: **${sortedPlayers.length}人**`,
                        `🔊 ボイスチャンネル: **${interaction.member.voice.channel.name}**`,
                        `⏰ 作成時刻: <t:${Math.floor(Date.now() / 1000)}:R>`
                    ].join('\n'),
                    inline: false
                }
            ])
            .setFooter({ 
                text: `次に /teams を実行してチーム分けを開始してください。`,
                iconURL: interaction.guild.iconURL({ dynamic: true })
            })
            .setTimestamp();

        // ランク分布を表示
        const rankCounts = {};
        sortedPlayers.forEach(player => {
            const rank = getPlayerRank(player).name;
            rankCounts[rank] = (rankCounts[rank] || 0) + 1;
        });

        if (Object.keys(rankCounts).length > 1) {
            const rankDistribution = Object.entries(rankCounts)
                .sort(([,a], [,b]) => b - a)
                .map(([rank, count]) => `${rank}: ${count}人`)
                .join(' | ');
            
            embed.addFields([
                {
                    name: '💎 ランク分布',
                    value: rankDistribution,
                    inline: false
                }
            ]);
        }

        await interaction.reply({ embeds: [embed] });
    },
};