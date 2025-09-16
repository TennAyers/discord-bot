const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('list')
        .setDescription('VCの参加者リストを表示し、ロビーを作成します。'),
    async execute(interaction, client) {
        // コマンド実行者がVCに参加しているかチェック
        if (!interaction.member.voice.channel) {
            return interaction.reply({ content: "❌ まずVCに参加してください。", ephemeral: true });
        }

        // VCに参加しているBOT以外のユーザーを取得
        const players = interaction.member.voice.channel.members.filter(m => !m.user.bot);

        // VCに誰もいなければエラーメッセージを返す
        if (players.size === 0) {
            return interaction.reply({ content: "❌ VCに誰もいません。", ephemeral: true });
        }
        
        // client.lobbies にサーバーIDをキーとしてプレイヤー情報を保存
        // CollectionをArrayに変換して保存することで、後の処理で扱いやすくします
        const playerArray = Array.from(players.values());
        
        client.lobbies.set(interaction.guild.id, {
            players: playerArray,
            spectator: null, // 'spectator' は古いので 'spectators' を使うのが望ましいですが、既存のロジックに合わせています
            spectators: [],
            combinations: []
        });

        // 番号付きの参加者リストを整形して作成
        const playerListText = playerArray.map((player, index) => {
            const rankInfo = getPlayerRank(player);
            // ${index + 1}. の部分が通し番号になります
            return `**${index + 1}.** \`${player.displayName}\` (\`${rankInfo.name}\`)`;
        }).join('\n');

        // 埋め込みメッセージを作成
        const embed = new EmbedBuilder()
            .setTitle("👥 参加者リスト")
            .setColor(0x0000ff) // 青色
            .setDescription(playerListText);
        
        embed.setFooter({ text: `合計: ${players.size}人 | 次に /teams を実行してください。` });
        
        // 埋め込みメッセージで応答
        await interaction.reply({ embeds: [embed] });
    },
};