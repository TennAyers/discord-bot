const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const { MAP_LIST } = require('../utils/constants');

class MapView {
    constructor() {
        this.bannedMaps = [];
    }

    createEmbed() {
        const embed = new EmbedBuilder()
            .setTitle("🗺️ VALORANT マップ抽選")
            .setColor(0x008080);
        const availableMaps = Object.keys(MAP_LIST).filter(m => !this.bannedMaps.includes(m));
        const availableText = availableMaps.length > 0 ? availableMaps.map(m => `✅ ${m}`).join('\n') : "なし";
        const bannedText = this.bannedMaps.length > 0 ? this.bannedMaps.map(m => `🚫 ${m}`).join('\n') : "なし";

        embed.addFields(
            { name: "抽選対象マップ", value: availableText, inline: true },
            { name: "BAN済みマップ", value: bannedText, inline: true }
        );
        embed.setFooter({ text: "下のプルダウンからBANしたいマップを選択してください。" });
        return embed;
    }

    createComponents() {
        const components = [];
        const availableMaps = Object.keys(MAP_LIST).filter(m => !this.bannedMaps.includes(m));
        
        if (availableMaps.length > 0) {
            const options = availableMaps.slice(0, 25).map(mapName => ({ label: mapName, value: mapName }));
            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('ban_map_select')
                .setPlaceholder('BANするマップを選択...')
                .setMinValues(1)
                .setMaxValues(Math.min(options.length, 25))
                .addOptions(options);
            components.push(new ActionRowBuilder().addComponents(selectMenu));
        }

        const buttonsRow = new ActionRowBuilder();
        const drawButton = new ButtonBuilder().setCustomId('draw_map').setLabel('抽選実行！').setStyle(ButtonStyle.Success);
        const resetButton = new ButtonBuilder().setCustomId('reset_bans').setLabel('BANリセット').setStyle(ButtonStyle.Secondary);
        buttonsRow.addComponents(drawButton, resetButton);
        components.push(buttonsRow);
        
        return components;
    }
}

module.exports = { MapView };