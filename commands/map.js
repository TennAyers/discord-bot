const { SlashCommandBuilder, InteractionType, AttachmentBuilder } = require('discord.js'); // AttachmentBuilder を追加
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');
// const random = require('random'); // この行は不要なので削除します

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction, client) {
        if (interaction.isMessageComponent()) {
            const mapView = new MapView();
            if (interaction.message.embeds[0] && interaction.message.embeds[0].fields[1]) {
                const bannedText = interaction.message.embeds[0].fields[1].value;
                if (bannedText !== 'なし') {
                    mapView.bannedMaps = bannedText.split('\n').map(s => s.replace('🚫 ', ''));
                }
            }
            
            if (interaction.customId === 'ban_map_select') {
                const selectedMaps = interaction.values;
                mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });

            } else if (interaction.customId === 'draw_map') {
                await interaction.deferUpdate();
                const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                
                // ▼▼▼ random.choice の代わりに、標準のJavaScriptでランダムに選ぶように修正 ▼▼▼
                const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
                // ▲▲▲ ここまで修正 ▲▲▲
                
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);
                
                if (!fs.existsSync(imagePath)) {
                    console.error(`画像ファイルが見つかりません: ${imagePath}`);
                    return interaction.editReply({ content: `⚠️ 画像ファイルが見つかりません: ${imageFileName}`, embeds: [], components: [] });
                }

                const file = new AttachmentBuilder(imagePath);
                
                const resultEmbed = mapView.createEmbed()
                    .setTitle("🎉 マップ抽選結果！ 🎉")
                    .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                    .setColor(0xffd700)
                    .setImage(`attachment://${imageFileName}`);

                const finalComponents = mapView.components.map(row => {
                    row.components.forEach(comp => comp.setDisabled(true));
                    return row;
                });

                await interaction.editReply({ embeds: [resultEmbed], components: finalComponents, files: [file] });

            } else if (interaction.customId === 'reset_bans') {
                mapView.bannedMaps = [];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });
            }

        } else if (interaction.isChatInputCommand()) {
            await interaction.deferReply();
            const mapView = new MapView();
            await interaction.followUp({ embeds: [mapView.createEmbed()], components: mapView.components });
        }
    }
};