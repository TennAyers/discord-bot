const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js'); // AttachmentBuilder を追加
const { MapView } = require('../components/mapView'); // MapViewクラスを別途定義している前提
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction) {
        // MapViewのインスタンスを作成
        // このクラスは bannedMaps の状態を管理し、EmbedやComponentを生成する役割を持つ
        const mapView = new MapView();

        // 最初に表示するEmbedとComponentを生成
        let embed = mapView.createEmbed();
        let components = mapView.createComponents(); // createComponentsメソッドをMapView内に作ると良い

        const message = await interaction.reply({
            embeds: [embed],
            components: components,
            fetchReply: true // コレクターでメッセージを扱うために必要
        });

        // コマンド実行者からの操作のみを受け付けるフィルター
        const filter = (i) => i.user.id === interaction.user.id;
        
        // 5分間（300000ミリ秒）操作を待ち受けるコレクターを作成
        const collector = message.createMessageComponentCollector({ filter, time: 300000 });

        collector.on('collect', async i => {
            // セレクトメニューでBANするマップが選択された場合
            if (i.customId === 'ban_map_select') {
                const selectedMaps = i.values;
                // 重複を除去しながら、BANマップリストを更新
                mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                
                // EmbedとComponentを更新
                embed = mapView.createEmbed();
                components = mapView.createComponents();
                await i.update({ embeds: [embed], components: components });
            }
            // 抽選ボタンが押された場合
            else if (i.customId === 'draw_map') {
                const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                
                if (availableMaps.length === 0) {
                    return i.reply({ content: "❌ 抽選できるマップがありません！", ephemeral: true });
                }

                // availableMapsからランダムに1つ選ぶ
                const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
                
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);

                if (!fs.existsSync(imagePath)) {
                    return i.reply({ content: `⚠️ 画像ファイルが見つかりません: ${imagePath}`, ephemeral: true });
                }

                const file = new AttachmentBuilder(imagePath, { name: imageFileName });
                
                embed = mapView.createEmbed() // 最新のbannedMapsが反映されたEmbedをベースにする
                    .setTitle("🎉 マップ抽選結果！ 🎉")
                    .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                    .setColor('Gold') // 16進数ではなくカラー名でも指定できます
                    .setImage(`attachment://${imageFileName}`);
                
                // 全てのボタンとメニューを無効化する
                components.forEach(row => row.components.forEach(comp => comp.setDisabled(true)));

                await i.update({ embeds: [embed], components: components, files: [file] });
                collector.stop(); // 抽選が終わったらコレクターを停止
            }
            // リセットボタンが押された場合
            else if (i.customId === 'reset_bans') {
                mapView.bannedMaps = []; // BANマップリストをリセット
                
                // EmbedとComponentを更新
                embed = mapView.createEmbed();
                components = mapView.createComponents();
                await i.update({ embeds: [embed], components: components });
            }
        });

        collector.on('end', (collected, reason) => {
            // タイムアウトした場合、ボタンなどを無効化する
            if (reason === 'time') {
                const timeoutEmbed = EmbedBuilder.from(message.embeds[0]) // 現在のEmbedをコピー
                    .setTitle("🕒 抽選パネルの有効期限が切れました")
                    .setColor("Grey");
                
                components.forEach(row => row.components.forEach(comp => comp.setDisabled(true)));
                interaction.editReply({ embeds: [timeoutEmbed], components: components });
            }
        });
    }
};