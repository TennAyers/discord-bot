const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayerRank } = require('../utils/rank');

// 組み合わせを計算する関数 (変更なし)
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
    async execute(interaction) {
        // --- pattern_number が指定されたときの処理 (変更なし) ---
        const guildId = interaction.guild.id;
        const excludeNumber = interaction.options.getInteger('exclude_number');
        const patternNumber = interaction.options.getInteger('pattern_number');

        if (patternNumber !== null) {
            const lobby = interaction.client.lobbies.get(guildId);
            if (!lobby || !lobby.combinations.length) {
                return interaction.reply({ content: "❌ パターンを表示するには、先に`/list`と`/teams`で計算を実行してください。", ephemeral: true });
            }
            if (patternNumber < 1 || patternNumber > lobby.combinations.length) {
                return interaction.reply({ content: "❌ 無効なパターン番号です。", ephemeral: true });
            }const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
            const { getPlayerRank } = require('../utils/rank');
            
            // 組み合わせを計算する関数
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
                async execute(interaction) {
                    const client = interaction.client;
                    const guildId = interaction.guild.id;
                    const excludeNumber = interaction.options.getInteger('exclude_number');
                    const patternNumber = interaction.options.getInteger('pattern_number');
            
                    if (patternNumber !== null) {
                        const lobby = client.lobbies.get(guildId);
                        if (!lobby || !lobby.combinations.length) {
                            return interaction.reply({ content: "❌ パターンを表示するには、先に`/list`と`/teams`で計算を実行してください。", ephemeral: true });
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
                                { name: "アタッカー側", value: combo.team_a.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true },
                                { name: "ディフェンダー側", value: combo.team_b.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true }
                            );
                        if (lobby.spectator) {
                            embed.addFields({ name: "👁️ 観戦者", value: `\`${lobby.spectator.displayName}\``, inline: false });
                        }
                        await interaction.reply({ embeds: [embed] });
                        client.lobbies.delete(guildId);
                        return;
                    }
            
                    let players;
                    let spectator = null;
                    if (client.lobbies.has(guildId)) {
                        players = [...client.lobbies.get(guildId).players];
                        if (excludeNumber !== null) {
                            if (excludeNumber < 1 || excludeNumber > players.length) {
                                return interaction.reply({ content: "❌ 無効な番号です。", ephemeral: true });
                            }
                            spectator = players.splice(excludeNumber - 1, 1)[0];
                            client.lobbies.get(guildId).spectator = spectator;
                        }
                    }
            
            
            const combo = lobby.combinations[patternNumber - 1];
            const embed = new EmbedBuilder()
                .setTitle(`⚔️ チーム分け結果 (パターン ${patternNumber}) ⚔️`)
                .setColor(0xff4655)
                .setDescription(`**スコア差: ${combo.score_diff}**`)
                .addFields(
                    { name: "アタッカー側", value: combo.team_a.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true },
                    { name: "ディフェンダー側", value: combo.team_b.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true }
                );
            if (lobby.spectator) {
                embed.addFields({ name: "👁️ 観戦者", value: lobby.spectator.displayName, inline: false });
            }
            await interaction.reply({ embeds: [embed] });
            interaction.client.lobbies.delete(guildId);
            return;
        }

        // --- チーム分け計算の処理 ---
        let players;
        let spectator = null;
        if (interaction.client.lobbies.has(guildId)) {
            players = [...interaction.client.lobbies.get(guildId).players];
            if (excludeNumber !== null) {
                if (excludeNumber < 1 || excludeNumber > players.length) {
                    return interaction.reply({ content: "❌ 無効な番号です。", ephemeral: true });
                }
                spectator = players.splice(excludeNumber - 1, 1)[0];
                interaction.client.lobbies.get(guildId).spectator = spectator;
            }
        } else {
             if (excludeNumber !== null) {
                return interaction.reply({ content: "❌ 番号指定での除外には`/list`の実行が必要です。", ephemeral: true });
            }
            if (!interaction.member.voice.channel) {
                return interaction.reply({ content: "❌ `/list`を先に実行するか、VCに参加してください。", ephemeral: true });
            }
            const vcMembers = interaction.member.voice.channel.members.filter(m => !m.user.bot);
            if (vcMembers.size < 2 || vcMembers.size > 10 || vcMembers.size % 2 !== 0) {
                return interaction.reply({ content: `❌ 直接実行はVC人数が2〜10人の偶数の場合のみです。(現在${vcMembers.size}人)`, ephemeral: true });
            }
            players = vcMembers.map(m => m);
            interaction.client.lobbies.set(guildId, { players, spectator: null, combinations: [] });
        }

        await interaction.deferReply();

        // ★★★★★ ここを修正 ★★★★★
        // getPlayerRank(p) は { score: 100, ... } のようなオブジェクトを返すので、
        // .score プロパティを指定して数値を取得します。
        const rankedPlayers = players.map(p => ({ member: p, rank: getPlayerRank(p).score }));
        
        // --- 10人の時の最適な組み合わせ計算 (変更なし) ---
        if (players.length === 10) {
            const totalScore = rankedPlayers.reduce((sum, p) => sum + p.rank, 0);
            let minDiff = Infinity;
            let bestCombinations = [];

            const indices = Array.from({ length: 10 }, (_, i) => i);
            const combinations = getCombinations(indices, 5);

            for (const teamAIndices of combinations) {
                const teamAScore = teamAIndices.reduce((sum, i) => sum + rankedPlayers[i].rank, 0);
                const scoreDiff = Math.abs(totalScore - 2 * teamAScore);
                if (scoreDiff < minDiff) {
                    minDiff = scoreDiff;
                    bestCombinations = [teamAIndices];
                } else if (scoreDiff === minDiff) {
                    bestCombinations.push(teamAIndices);
                }
            }
            interaction.client.lobbies.get(guildId).combinations = bestCombinations.map(indices => {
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
        } else {
            // --- 10人未満の時の簡易的なチーム分け (変更なし) ---
            rankedPlayers.sort((a, b) => b.rank - a.rank);
            const teamA = [], teamB = [];
            let scoreA = 0, scoreB = 0;
            for (const p of rankedPlayers) {
                if (scoreA <= scoreB) {
                    teamA.push(p);
                    scoreA += p.rank;
                } else {
                    teamB.push(p);
                    scoreB += p.rank;
                }
            }
            const embed = new EmbedBuilder()
                .setTitle("⚔️ チーム分け結果 ⚔️")
                .setColor(0xff4655)
                .setDescription(`**スコア差: ${Math.abs(scoreA - scoreB)}**`)
                .addFields(
                    { name: "アタッカー側", value: teamA.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true },
                    { name: "ディフェンダー側", value: teamB.map(p => `\`${p.member.displayName}\``).join('\n'), inline: true }
                );
            if (spectator) {
                embed.addFields({ name: "👁️ 観戦者", value: spectator.displayName, inline: false });
            }
            await interaction.followUp({ embeds: [embed] });
            interaction.client.lobbies.delete(guildId);
        }
    },
};
