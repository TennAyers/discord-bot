const { SlashCommandBuilder, InteractionType, AttachmentBuilder } = require('discord.js');
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

// random関数の実装（random パッケージの代替）
function randomChoice(array) {
    return array[Math.floor(Math.random() * array.length)];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction, client) {
        if (interaction.type === InteractionType.MessageComponent) {
            const mapView = new MapView();
            mapView.bannedMaps = interaction.message.embeds[0].fields[1].value.split('\n').map(s => s.replace('🚫 ', ''));
            
            if (interaction.customId === 'ban_map_select') {
                const selectedMaps = interaction.values;
                mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });
            } else if (interaction.customId === 'draw_map') {
                const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                if (availableMaps.length === 0) {
                    return interaction.reply({ content: "❌ 抽選できるマップがありません！", flags: 64 });
                }
                const chosenMap = randomChoice(availableMaps);
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);
                
                if (!fs.existsSync(imagePath)) {
                    return interaction.reply({ content: `⚠️ 画像ファイルが見つかりません: ${imagePath}`, flags: 64 });
                }
                
                try {
                    const file = new AttachmentBuilder(imagePath, { name: imageFileName });
                    const embed = mapView.createEmbed()
                        .setTitle("🎉 マップ抽選結果！ 🎉")
                        .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                        .setColor(0xffd700)
                        .setImage(`attachment://${imageFileName}`);

                    mapView.components.forEach(row => {
                        if (row.components) {
                            row.components.forEach(comp => comp.setDisabled(true));
                        }
                    });
                    await interaction.update({ embeds: [embed], components: mapView.components, files: [file] });
                } catch (fileError) {
                    console.error('ファイル処理エラー:', fileError);
                    const embed = mapView.createEmbed()
                        .setTitle("🎉 マップ抽選結果！ 🎉")
                        .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                        .setColor(0xffd700);
                    await interaction.update({ embeds: [embed], components: mapView.components });
                }
            } else if (interaction.customId === 'reset_bans') {
                mapView.bannedMaps = [];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });
            }
        } else {
            const mapView = new MapView();
            await interaction.reply({ embeds: [mapView.createEmbed()], components: mapView.components });
        }
    }
};