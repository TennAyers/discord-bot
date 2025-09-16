const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const { MAP_LIST } = require('../utils/constants');

class MapView {
    constructor() {
        this.bannedMaps = [];
        this.components = []; // ActionRowBuilderの配列を保持します
        this.updateComponents(); // 初期のコンポーネントをセットアップ
    }

    createEmbed() {
        const embed = new EmbedBuilder()
            .setTitle("🗺️ VALORANT マップ抽選")
            .setColor(0x008080); // dark_teal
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

    updateComponents() {
        const rows = [];
        const availableMaps = Object.keys(MAP_LIST).filter(m => !this.bannedMaps.includes(m));
        
        // 抽選対象マップがある場合のみ、選択メニューを表示
        if (availableMaps.length > 0) {
            const options = availableMaps.slice(0, 25).map(mapName => ({ label: mapName, value: mapName }));
            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('ban_map_select')
                .setPlaceholder('BANするマップを選択...')
                .setMinValues(1)
                .setMaxValues(Math.min(options.length, 25))
                .addOptions(options);
            // 選択メニューは単独のActionRowに入れる
            rows.push(new ActionRowBuilder().addComponents(selectMenu));
        }

        const buttonsRow = new ActionRowBuilder();
        const drawButton = new ButtonBuilder()
            .setCustomId('draw_map')
            .setLabel('抽選実行！')
            .setStyle(ButtonStyle.Success)
            .setDisabled(availableMaps.length === 0); // 抽選できるマップがない場合はボタンを無効化

        const resetButton = new ButtonBuilder()
            .setCustomId('reset_bans')
            .setLabel('BANリセット')
            .setStyle(ButtonStyle.Secondary);
            
        buttonsRow.addComponents(drawButton, resetButton);
        // ボタン用のActionRowを追加
        rows.push(buttonsRow);

        this.components = rows;
    }
}

module.exports = { MapView };