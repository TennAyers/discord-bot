const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction) {
        // --- 修正点：最初に deferReply を呼ぶ ---
        // これで3秒の壁を回避し、ユーザーには「考え中...」と表示される
        await interaction.deferReply();

        const mapView = new MapView();
        let embed = mapView.createEmbed();
        let components = mapView.createComponents();

        // deferReplyを使ったので、最初の返信は editReply を使う
        const message = await interaction.editReply({
            embeds: [embed],
            components: components,
            fetchReply: true
        });

        const filter = (i) => i.user.id === interaction.user.id;
        const collector = message.createMessageComponentCollector({ filter, time: 300000 });

        collector.on('collect', async i => {
            // (コレクター内の処理は変更なし)
            if (i.customId === 'ban_map_select') {
                const selectedMaps = i.values;
                mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                
                embed = mapView.createEmbed();
                components = mapView.createComponents();
                await i.update({ embeds: [embed], components: components });
            }
            else if (i.customId === 'draw_map') {
                const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                
                if (availableMaps.length === 0) {
                    return i.reply({ content: "❌ 抽選できるマップがありません！", ephemeral: true });
                }

                const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
                
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);

                if (!fs.existsSync(imagePath)) {
                    return i.reply({ content: `⚠️ 画像ファイルが見つかりません: ${imagePath}`, ephemeral: true });
                }

                const file = new AttachmentBuilder(imagePath, { name: imageFileName });
                
                embed = mapView.createEmbed()
                    .setTitle("🎉 マップ抽選結果！ 🎉")
                    .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                    .setColor('Gold')
                    .setImage(`attachment://${imageFileName}`);
                
                components.forEach(row => row.components.forEach(comp => comp.setDisabled(true)));

                await i.update({ embeds: [embed], components: components, files: [file] });
                collector.stop();
            }
            else if (i.customId === 'reset_bans') {
                mapView.bannedMaps = [];
                
                embed = mapView.createEmbed();
                components = mapView.createComponents();
                await i.update({ embeds: [embed], components: components });
            }
        });

        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                const timeoutEmbed = EmbedBuilder.from(message.embeds[0])
                    .setTitle("🕒 抽選パネルの有効期限が切れました")
                    .setColor("Grey");
                
                components.forEach(row => row.components.forEach(comp => comp.setDisabled(true)));
                interaction.editReply({ embeds: [timeoutEmbed], components: components });
            }
        });
    }
};
