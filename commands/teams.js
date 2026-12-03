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

// 現在の日時を取得する関数
function getCurrentDateTime() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hour = String(now.getHours()).padStart(2, '0');
    const minute = String(now.getMinutes()).padStart(2, '0');
    return `${year}/${month}/${day} ${hour}:${minute}`;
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

        if (patternNumber !== null) {
            const lobby = client.lobbies.get(guildId);
            if (!lobby || !lobby.combinations || lobby.combinations.length === 0) {
                return interaction.reply({ content: "❌ パターンを表示するには、先に`/list`と`/teams`で計算を実行してください。", ephemeral: true });
            }
            if (patternNumber < 1 || patternNumber > lobby.combinations.length) {
                return interaction.reply({ content: "❌ 無効なパターン番号です。", ephemeral: true });
            }
            const combo = lobby.combinations[patternNumber - 1];
            
            // 新しい表示形式でパターンを表示
            const attackerSide = combo.team_a.map(p => `**@${p.member.displayName}**`).join(' ');
            const defenderSide = combo.team_b.map(p => `**@${p.member.displayName}**`).join(' ');
            const currentTime = getCurrentDateTime();
            
            const embed = new EmbedBuilder()
                .setTitle(`**Boom Botアプリ — ${currentTime}**`)
                .setColor(0xff4655)
                .addFields(
                    { name: "**Attacker Side**", value: attackerSide },
                    { name: "**Defender Side**", value: defenderSide },
                    { 
                        name: "**Information**", 
                        value: `チーム戦力の差：${combo.score_diff.toFixed(1)} 組み合わせ候補：${patternNumber}/${lobby.combinations.length}` 
                    }
                );
            
            if (lobby.spectator) {
                embed.addFields({ name: "**観戦者**", value: `**@${lobby.spectator.displayName}**` });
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
                if (excludeNumber < 0 || excludeNumber >= players.length) {
                    return interaction.reply({ content: "❌ 無効な番号です。", ephemeral: true });
                }
                spectator = players.splice(excludeNumber, 1)[0];
                client.lobbies.get(guildId).spectator = spectator;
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
            players = Array.from(vcMembers.values());
            client.lobbies.set(guildId, { players, spectator: null, combinations: [] });
        }

        await interaction.deferReply();

        const rankedPlayers = players
            .filter(p => p && p.id)
            .map(player => {
                try {
                    const rankInfo = getPlayerRank(player);
                    if (rankInfo && typeof rankInfo.value !== 'undefined') {
                        return { member: player, rank: rankInfo.value };
                    }
                } catch (e) {
                    console.error(`[エラー] ${player.displayName} のランク取得中にエラーが発生しました:`, e);
                }
                console.log(`[警告] ${player.displayName} のランクが取得できませんでした。チーム分けから除外します。`);
                return null;
            })
            .filter(p => p !== null);

        if (rankedPlayers.length < 2) {
            return interaction.followUp({ content: `❌ ランクが設定されている参加者が2人未満のため、チーム分けを実行できません。`, ephemeral: true });
        }

        if (rankedPlayers.length % 2 !== 0) {
            return interaction.followUp({ content: `❌ ランクが設定されている参加者が奇数 (${rankedPlayers.length}人) のため、チーム分けを実行できません。`, ephemeral: true });
        }
        
        // 全ての組み合わせを計算して最適解を見つける
        const totalScore = rankedPlayers.reduce((sum, p) => sum + p.rank, 0);
        let minDiff = Infinity;
        let bestCombinations = [];

        const teamSize = rankedPlayers.length / 2;
        const indices = Array.from({ length: rankedPlayers.length }, (_, i) => i);
        const combinations = getCombinations(indices, teamSize);

        for (const teamAIndices of combinations) {
            const teamAScore = teamAIndices.reduce((sum, i) => sum + rankedPlayers[i].rank, 0);
            const teamBScore = totalScore - teamAScore;
            const scoreDiff = Math.abs(teamAScore - teamBScore);
            
            if (scoreDiff < minDiff) {
                minDiff = scoreDiff;
                bestCombinations = [teamAIndices];
            } else if (scoreDiff === minDiff) {
                bestCombinations.push(teamAIndices);
            }
        }
        
        client.lobbies.get(guildId).combinations = bestCombinations.map(indices => {
            const teamA = indices.map(i => rankedPlayers[i]);
            const teamB = rankedPlayers.filter((_, i) => !indices.includes(i));
            return { team_a: teamA, team_b: teamB, score_diff: minDiff };
        });

        // 最初の組み合わせを表示
        const firstCombo = client.lobbies.get(guildId).combinations[0];
        const attackerSide = firstCombo.team_a.map(p => `**@${p.member.displayName}**`).join(' ');
        const defenderSide = firstCombo.team_b.map(p => `**@${p.member.displayName}**`).join(' ');
        const currentTime = getCurrentDateTime();
        
        const embed = new EmbedBuilder()
            .setTitle(`**Boom Botアプリ — ${currentTime}**`)
            .setColor(0xff4655)
            .addFields(
                { name: "**Attacker Side**", value: attackerSide },
                { name: "**Defender Side**", value: defenderSide },
                { 
                    name: "**Information**", 
                    value: `チーム戦力の差：${minDiff.toFixed(1)} 組み合わせ候補：1/${bestCombinations.length}` 
                }
            );
        
        if (spectator) {
            embed.addFields({ name: "**観戦者**", value: `**@${spectator.displayName}**` });
        }
        
        await interaction.followUp({ embeds: [embed] });
        
        // 複数の候補がある場合は追加メッセージ
        if (bestCombinations.length > 1) {
            const infoEmbed = new EmbedBuilder()
                .setTitle("📊 他の候補")
                .setColor(0x00ff00)
                .setDescription(`他に **${bestCombinations.length - 1}** 通りの同じ戦力差の組み合わせがあります。\n\`/teams pattern_number:2\` などで他のパターンを確認できます。`);
            
            await interaction.followUp({ embeds: [infoEmbed] });
        } else {
            client.lobbies.delete(guildId);
        }
    },
};