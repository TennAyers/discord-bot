const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('list')
        .setDescription('VCの参加者リストを表示し、ロビーを作成します。'),
    async execute(interaction) {
        if (!interaction.member.voice.channel) {
            return interaction.reply({ content: "❌ まずVCに参加してください。", ephemeral: true });
        }
        
        const players = interaction.member.voice.channel.members.filter(m => !m.user.bot);
        if (players.size === 0) {
            return interaction.reply({ content: "❌ VCに誰もいません。", ephemeral: true });
        }

        // ランク取得に時間がかかる可能性があるので、一旦返信を保留にする
        await interaction.deferReply();

        // ロビーにはプレイヤーIDの配列を保存する
        interaction.client.lobbies.set(interaction.guild.id, {
            players: players.map(m => m.id),
            spectator: null,
            combinations: []
        });

        // 全員のランク情報を非同期で取得する
        const playerLines = await Promise.all(
            // Collectionから配列に変換してmapを使う
            players.map(async (p, i) => {
                try {
                    const rank = await getPlayerRank(p);
                    const rankName = rank && rank.name ? rank.name : 'ランク未設定';
                    // mapの第二引数はインデックスではなく、キー（ユーザーID）なので、
                    // 番号を振る場合は別途カウンターを用意するか、配列に変換してから行う
                    // ここではCollectionをArrayに変換してからmapをかける
                    return { displayName: p.displayName, rankName };
                } catch (error) {
                    console.error(`Error fetching rank for ${p.displayName}:`, error);
                    return { displayName: p.displayName, rankName: 'ランク取得エラー' };
                }
            })
        );
        
        const descriptionText = playerLines
            .map((p, i) => `**${i + 1}.** ${p.displayName} (${p.rankName})`)
            .join('\n');

        const embed = new EmbedBuilder()
            .setTitle("👥 参加者リスト")
            .setColor(0x0000ff)
            .setDescription(descriptionText);
            
        embed.setFooter({ text: `合計: ${players.size}人 | 次に /teams を実行してください。` });

        // 保留した返信を編集して、最終的な結果を表示する
        await interaction.editReply({ embeds: [embed] });
    },
};