const { SlashCommandBuilder, InteractionType, AttachmentBuilder } = require('discord.js');
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction, client) {
        if (interaction.isChatInputCommand()) {
            const mapView = new MapView();
            await interaction.reply({ embeds: [mapView.createEmbed()], components: mapView.createComponents() });
            return;
        }

        if (!interaction.isMessageComponent()) return;
        
        const mapView = new MapView();
        
        const bannedMapsText = interaction.message.embeds[0]?.fields[1]?.value;
        if (bannedMapsText && bannedMapsText !== "なし") {
            mapView.bannedMaps = bannedMapsText.split('\n').map(s => s.replace(/🚫 /g, ''));
        } else {
            mapView.bannedMaps = [];
        }

        if (interaction.customId === 'ban_map_select') {
            const selectedMaps = interaction.values;
            mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
            await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.createComponents() });
        } else if (interaction.customId === 'draw_map') {
            const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
            if (availableMaps.length === 0) {
                await interaction.reply({ content: "❌ 抽選できるマップがありません！", ephemeral: true });
                return;
            }
            const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
            const imageFileName = MAP_LIST[chosenMap];
            const imagePath = path.join(__dirname, '..', 'images', imageFileName);
            
            if (!fs.existsSync(imagePath)) {
                await interaction.reply({ content: `⚠️ 画像ファイルが見つかりません: ${imagePath}`, ephemeral: true });
                return;
            }

            const file = new AttachmentBuilder(imagePath);
            const embed = mapView.createEmbed()
                .setTitle("🎉 マップ抽選結果！ 🎉")
                .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                .setColor(0xffd700)
                .setImage(`attachment://${imageFileName}`);

            const disabledComponents = mapView.createComponents().map(row => {
                row.components.forEach(comp => comp.setDisabled(true));
                return row;
            });
            
            await interaction.update({ embeds: [embed], components: disabledComponents, files: [file] });

        } else if (interaction.customId === 'reset_bans') {
            mapView.bannedMaps = [];
            await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.createComponents() });
        }
    }
};