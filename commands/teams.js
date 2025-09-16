const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

// 渡された配列からk個の要素を選ぶすべての組み合わせを生成する関数
function getCombinations(arr, k) {
    const combinations = [];
    function generate(start, currentCombo) {
        if (currentCombo.length === k) {
            combinations.push([...currentCombo]);
            return;
        }
        for (let i = start; i < arr.length; i++) {
            currentCombo.push(arr[i]);
            generate(i + 1, currentCombo);
            currentCombo.pop();
        }
    }
    generate(0, []);
    return combinations;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('teams')
        .setDescription('参加者をランクに基づいて2チームに分けます。')
        .addUserOption(option => option.setName('spectator1').setDescription('観戦者に指定するユーザー (1人目)').setRequired(false))
        .addUserOption(option => option.setName('spectator2').setDescription('観戦者に指定するユーザー (2人目)').setRequired(false))
        .addUserOption(option => option.setName('spectator3').setDescription('観戦者に指定するユーザー (3人目)').setRequired(false))
        .addUserOption(option => option.setName('spectator4').setDescription('観戦者に指定するユーザー (4人目)').setRequired(false))
        .addIntegerOption(option =>
            option.setName('pattern_number')
                .setDescription('表示したいチーム分けパターンの番号')
                .setRequired(false)
        ),
    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const lobby = client.lobbies.get(guildId);

        if (!lobby || !lobby.players || lobby.players.length === 0) {
            return interaction.reply({ content: "❌ 参加者がいません。先に `/list` を実行してロビーを作成してください。", ephemeral: true });
        }
        
        const patternNumber = interaction.options.getInteger('pattern_number');

        // パターン表示の処理
        if (patternNumber !== null) {
            if (!lobby.combinations || lobby.combinations.length === 0) {
                return interaction.reply({ content: "❌ パターンを表示するには、先に`/teams`で計算を実行してください。", ephemeral: true });
            }
            if (patternNumber < 1 || patternNumber > lobby.combinations.length) {
                return interaction.reply({ content: "❌ 無効なパターン番号です。", ephemeral: true });
            }
            const combo = lobby.combinations[patternNumber - 1];
            const embed = new EmbedBuilder()
                .setTitle(`⚔️ チーム分け結果 (パターン ${patternNumber}) ⚔️`)
                .setColor(0xff4655)
                .setDescription(`**スコア差: ${combo.score_diff}**`)
                .addFields(
                    { name: "アタッカー側", value: combo.team_a.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true },
                    { name: "ディフェンダー側", value: combo.team_b.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true }
                );
            if (lobby.spectators && lobby.spectators.length > 0) {
                embed.addFields({ name: "👁️ 観戦者", value: lobby.spectators.map(p => `\`${p.displayName}\``).join('\n'), inline: false });
            }
            await interaction.reply({ embeds: [embed] });
            client.lobbies.delete(guildId);
            return;
        }

        await interaction.deferReply();

        // --- 観戦者指定ロジック ---
        const spectatorUsers = [
            interaction.options.getUser('spectator1'),
            interaction.options.getUser('spectator2'),
            interaction.options.getUser('spectator3'),
            interaction.options.getUser('spectator4'),
        ].filter(Boolean); // nullを除外

        const spectatorIds = new Set(spectatorUsers.map(u => u.id));
        
        const allPlayers = [...lobby.players];
        const spectators = allPlayers.filter(p => spectatorIds.has(p.id));
        const participants = allPlayers.filter(p => !spectatorIds.has(p.id));

        lobby.spectators = spectators; // ロビー情報に観戦者を保存
        // ------------------------

        const rankedPlayers = participants.map(player => {
            const rankInfo = getPlayerRank(player);
            return { member: player, rankValue: rankInfo.value, rankName: rankInfo.name };
        });

        if (rankedPlayers.length < 2) {
            return interaction.followUp({ content: `❌ チーム分けに必要なプレイヤーが2人未満です。（指定した観戦者を除いて ${rankedPlayers.length}人）`, ephemeral: true });
        }

        if (rankedPlayers.length % 2 !== 0) {
            return interaction.followUp({ content: `❌ チーム分け対象のプレイヤーが奇数です。（指定した観戦者を除いて ${rankedPlayers.length}人）`, ephemeral: true });
        }
        
        let finalEmbed;

        // 参加者が10人の場合は、最適な組み合わせを計算
        if (rankedPlayers.length === 10) {
            const totalScore = rankedPlayers.reduce((sum, p) => sum + p.rankValue, 0);
            let minDiff = Infinity;
            let bestCombinations = [];

            const combinations = getCombinations(rankedPlayers, 5);

            for (const teamA of combinations) {
                const teamAScore = teamA.reduce((sum, p) => sum + p.rankValue, 0);
                const scoreDiff = Math.abs(totalScore - 2 * teamAScore);

                if (scoreDiff < minDiff) {
                    minDiff = scoreDiff;
                    bestCombinations = [teamA];
                } else if (scoreDiff === minDiff) {
                    bestCombinations.push(teamA);
                }
            }
            
            lobby.combinations = bestCombinations.map(teamA => {
                const teamB = rankedPlayers.filter(p => !teamA.includes(p));
                return { team_a: teamA, team_b: teamB, score_diff: minDiff };
            });

            finalEmbed = new EmbedBuilder()
                .setTitle("🔍 チーム分け計算完了")
                .setColor(0x00ff00)
                .setDescription(`スコア差 **${minDiff}** となる最適なチーム分けが **${bestCombinations.length}** 通り見つかりました。`);
            if (spectators.length > 0) {
                finalEmbed.addFields({ name: "👁️ 観戦者", value: spectators.map(p => `\`${p.displayName}\``).join('\n'), inline: false });
            }
            finalEmbed.addFields({ name: "コマンド例", value: "`/teams pattern_number:1` で結果を表示してください。" });
        
        // 10人未満の場合は、貪欲法でチーム分け
        } else {
            rankedPlayers.sort((a, b) => b.rankValue - a.rankValue);
            const teamA = [], teamB = [];
            let scoreA = 0, scoreB = 0;
            
            for (const p of rankedPlayers) {
                if (scoreA <= scoreB) {
                    teamA.push(p);
                    scoreA += p.rankValue;
                } else {
                    teamB.push(p);
                    scoreB += p.rankValue;
                }
            }
            
            finalEmbed = new EmbedBuilder()
                .setTitle("⚔️ チーム分け結果 ⚔️")
                .setColor(0xff4655)
                .setDescription(`**スコア差: ${Math.abs(scoreA - scoreB)}**`)
                .addFields(
                    { name: "アタッカー側", value: teamA.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true },
                    { name: "ディフェンダー側", value: teamB.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true }
                );
            if (spectators.length > 0) {
                finalEmbed.addFields({ name: "👁️ 観戦者", value: spectators.map(p => `\`${p.displayName}\``).join('\n'), inline: false });
            }
            client.lobbies.delete(guildId);
        }
        
        await interaction.followUp({ embeds: [finalEmbed] });
    },
};