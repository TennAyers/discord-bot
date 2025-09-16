
const { SlashCommandBuilder, InteractionType, AttachmentBuilder } = require('discord.js');
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction) {
        const mapView = new MapView();
        let bannedMaps = [];

        // 初回の返信
        const message = await interaction.reply({
            embeds: [mapView.createEmbed(bannedMaps)],
            components: mapView.createComponents(bannedMaps),
            fetchReply: true // コレクターを設置するためにメッセージ情報を取得
        });

        // このパネルに対する操作だけを監視するコレクターを作成
        // filter: コマンドを実行した本人からの操作のみ受け付ける
        // time: 5分間（300,000ミリ秒）操作がなければ終了
        const filter = i => i.user.id === interaction.user.id;
        const collector = message.createMessageComponentCollector({ filter, time: 300000 });

        collector.on('collect', async i => {
            if (i.customId === 'ban_map_select') {
                // 重複を除いてBANリストを更新
                bannedMaps = [...new Set([...bannedMaps, ...i.values])];
                await i.update({
                    embeds: [mapView.createEmbed(bannedMaps)],
                    components: mapView.createComponents(bannedMaps)
                });
            } else if (i.customId === 'reset_bans') {
                bannedMaps = [];
                await i.update({
                    embeds: [mapView.createEmbed(bannedMaps)],
                    components: mapView.createComponents(bannedMaps)
                });
            } else if (i.customId === 'draw_map') {
                const availableMaps = Object.keys(MAP_LIST).filter(m => !bannedMaps.includes(m));
                
                // ★★★★★ 修正点 ★★★★★
                // 'random'パッケージの代わりに、標準のJavaScript機能でランダム選択します
                const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
                
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);

                if (!fs.existsSync(imagePath)) {
                     console.error(`画像ファイルが見つかりません: ${imagePath}`);
                     await i.update({ content: `⚠️ 内部エラー: マップ画像が見つかりませんでした。`, embeds:[], components: [] });
                     collector.stop();
                     return;
                }
                const file = new AttachmentBuilder(imagePath);

                const resultEmbed = new EmbedBuilder()
                    .setTitle("🎉 マップ抽選結果！ 🎉")
                    .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                    .setColor(0xffd700) // gold
                    .setImage(`attachment://${imageFileName}`);

                // 全てのコンポーネントを無効化
                const disabledComponents = mapView.createComponents(bannedMaps).map(row => {
                    row.components.forEach(comp => comp.setDisabled(true));
                    return row;
                });

                await i.update({ embeds: [resultEmbed], components: disabledComponents, files: [file] });
                collector.stop(); // 抽選が終わったらコレクターを停止
            }
        });

        collector.on('end', (collected, reason) => {
            // 抽選実行以外でタイムアウトした場合
            if (reason === 'time') {
                const timeoutEmbed = mapView.createEmbed(bannedMaps)
                    .setTitle("🕒 タイムアウトしました")
                    .setFooter({text: "操作を続ける場合は、もう一度コマンドを実行してください。"});

                const disabledComponents = mapView.createComponents(bannedMaps).map(row => {
                    row.components.forEach(comp => comp.setDisabled(true));
                    return row;
                });
                
                interaction.editReply({ embeds: [timeoutEmbed], components: disabledComponents });
            }
        });
    }
};
