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
        // スラッシュコマンドで呼び出された場合
        if (interaction.isChatInputCommand()) {
            const mapView = new MapView();
            await interaction.reply({ embeds: [mapView.createEmbed()], components: mapView.components });
            return;
        }

        // ボタンやメニューで呼び出された場合
        if (interaction.isMessageComponent()) {
            const mapView = new MapView();
            const bannedField = interaction.message.embeds[0].fields[1].value;
            mapView.bannedMaps = bannedField === 'なし' ? [] : bannedField.split('\n').map(s => s.replace('🚫 ', ''));

            if (interaction.isStringSelectMenu() && interaction.customId === 'ban_map_select') {
                const selectedMaps = interaction.values;
                mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });

            } else if (interaction.isButton() && interaction.customId === 'draw_map') {
                await interaction.deferUpdate(); // 「考え中...」の状態にする
                
                const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                if (availableMaps.length === 0) {
                    return interaction.followUp({ content: "❌ 抽選できるマップがありません！", ephemeral: true });
                }
                const chosenMap = availableMaps[Math.floor(Math.random() * availableMaps.length)];
                const imageFileName = MAP_LIST[chosenMap];
                const imagePath = path.join(__dirname, '..', 'images', imageFileName);

                if (!fs.existsSync(imagePath)) {
                    console.error(`画像ファイルが見つかりません: ${imagePath}`);
                    return interaction.editReply({ content: `⚠️ 画像ファイルが見つかりません: ${chosenMap}`, embeds: [], components: [] });
                }

                const file = new AttachmentBuilder(imagePath, { name: imageFileName });
                const embed = mapView.createEmbed()
                    .setTitle("🎉 マップ抽選結果！ 🎉")
                    .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                    .setColor(0xffd700)
                    .setImage(`attachment://${imageFileName}`)
                    .setFields([]); // フィールドをクリアして結果だけ表示

                // 全てのコンポーネントを無効化
                const disabledComponents = interaction.message.components.map(actionRow => {
                    const newActionRow = new ActionRowBuilder().addComponents(
                        actionRow.components.map(component => component.setDisabled(true))
                    );
                    return newActionRow;
                });
                
                await interaction.editReply({ embeds: [embed], components: disabledComponents, files: [file] });

            } else if (interaction.isButton() && interaction.customId === 'reset_bans') {
                mapView.bannedMaps = [];
                mapView.updateComponents();
                await interaction.update({ embeds: [mapView.createEmbed()], components: mapView.components });
            }
        }
    }
};