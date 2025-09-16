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
        .addIntegerOption(option =>
            option.setName('exclude_number')
                .setDescription('除外したい参加者の番号')
                .setRequired(false)
        )
        .addIntegerOption(option =>
            option.setName('pattern_number')
                .setDescription('表示したいチーム分けパターンの番号')
                .setRequired(false)
        ),
    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const excludeNumber = interaction.options.getInteger('exclude_number');
        const patternNumber = interaction.options.getInteger('pattern_number');
        const lobby = client.lobbies.get(guildId);

        if (!lobby) {
            return interaction.reply({ content: "❌ 先に `/list` を実行してロビーを作成してください。", ephemeral: true });
        }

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
            if (lobby.spectator) {
                embed.addFields({ name: "👁️ 観戦者", value: lobby.spectator.displayName, inline: false });
            }
            await interaction.reply({ embeds: [embed] });
            client.lobbies.delete(guildId); // 結果表示後はロビーを削除
            return;
        }

        await interaction.deferReply();

        let players = [...lobby.players];
        // 観戦者の処理
        if (excludeNumber !== null) {
            if (excludeNumber < 1 || excludeNumber > players.length) {
                return interaction.followUp({ content: "❌ 無効な番号です。", ephemeral: true });
            }
            lobby.spectator = players.splice(excludeNumber - 1, 1)[0];
        }

        // ランク情報を取得し、不正な値を除外
        const rankedPlayers = players.map(player => {
            const rankInfo = getPlayerRank(player);
            return { member: player, rankValue: rankInfo.value, rankName: rankInfo.name };
        }).filter(p => p.rankValue !== undefined && p.rankValue !== null);

        if (rankedPlayers.length < 2) {
            return interaction.followUp({ content: `❌ ランクが設定されている参加者が2人未満のため、チーム分けを実行できません。`, ephemeral: true });
        }

        if (rankedPlayers.length % 2 !== 0) {
            return interaction.followUp({ content: `❌ ランクが設定されている参加者が奇数 (${rankedPlayers.length}人) のため、チーム分けを実行できません。`, ephemeral: true });
        }
        
        // 参加者が10人の場合は、最適な組み合わせを計算
        if (rankedPlayers.length === 10) {
            const totalScore = rankedPlayers.reduce((sum, p) => sum + p.rankValue, 0);
            let minDiff = Infinity;
            let bestCombinations = [];

            const indices = Array.from({ length: 10 }, (_, i) => i);
            const combinations = getCombinations(indices, 5);

            for (const teamAIndices of combinations) {
                const teamAScore = teamAIndices.reduce((sum, i) => sum + rankedPlayers[i].rankValue, 0);
                const scoreDiff = Math.abs(totalScore - 2 * teamAScore);
                if (scoreDiff < minDiff) {
                    minDiff = scoreDiff;
                    bestCombinations = [teamAIndices];
                } else if (scoreDiff === minDiff) {
                    bestCombinations.push(teamAIndices);
                }
            }
            
            lobby.combinations = bestCombinations.map(indices => {
                const teamA = indices.map(i => rankedPlayers[i]);
                const teamB = rankedPlayers.filter((_, i) => !indices.includes(i));
                return { team_a: teamA, team_b: teamB, score_diff: minDiff };
            });

            const embed = new EmbedBuilder()
                .setTitle("🔍 チーム分け計算完了")
                .setColor(0x00ff00)
                .setDescription(`スコア差 **${minDiff}** となる最適なチーム分けが **${bestCombinations.length}** 通り見つかりました。`);
            embed.addFields({ name: "コマンド例", value: "`/teams pattern_number:1` で結果を表示してください。" });
            await interaction.followUp({ embeds: [embed] });

        // 10人以外の場合は、貪欲法でチーム分け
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
            
            const embed = new EmbedBuilder()
                .setTitle("⚔️ チーム分け結果 ⚔️")
                .setColor(0xff4655)
                .setDescription(`**スコア差: ${Math.abs(scoreA - scoreB)}**`)
                .addFields(
                    { name: "アタッカー側", value: teamA.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true },
                    { name: "ディフェンダー側", value: teamB.map(p => `\`${p.member.displayName}\` (${p.rankName})`).join('\n'), inline: true }
                );
            if (lobby.spectator) {
                embed.addFields({ name: "👁️ 観戦者", value: lobby.spectator.displayName, inline: false });
            }
            await interaction.followUp({ embeds: [embed] });
            client.lobbies.delete(guildId); // 結果表示後はロビーを削除
        }
    },
};