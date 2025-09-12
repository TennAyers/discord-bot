const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const { MAP_LIST } = require('../utils/constants');

class MapView {
    constructor() {
        // BANされたマップのリストを管理する
        this.bannedMaps = [];
    }

    /**
     * 現在の bannedMaps の状態に基づいてEmbedを生成する
     * @returns {EmbedBuilder}
     */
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

    /**
     * 現在の bannedMaps の状態に基づいてComponentの配列を生成する
     * @returns {ActionRowBuilder[]}
     */
    createComponents() {
        const components = [];
        
        // --- 1行目: セレクトメニュー ---
        const availableMaps = Object.keys(MAP_LIST).filter(m => !this.bannedMaps.includes(m));
        if (availableMaps.length > 0) {
            const options = availableMaps.map(mapName => ({ label: mapName, value: mapName }));
            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('ban_map_select')
                .setPlaceholder('BANするマップを選択...')
                .setMinValues(1)
                .setMaxValues(options.length)
                .addOptions(options);
            
            // セレクトメニューを乗せた行を作成
            const selectMenuRow = new ActionRowBuilder().addComponents(selectMenu);
            components.push(selectMenuRow);
        }

        // --- 2行目: ボタン ---
        const drawButton = new ButtonBuilder()
            .setCustomId('draw_map')
            .setLabel('抽選実行！')
            .setStyle(ButtonStyle.Success)
            // 抽選対象マップがない場合はボタンを押せなくする
            .setDisabled(availableMaps.length === 0);
        
        const resetButton = new ButtonBuilder()
            .setCustomId('reset_bans')
            .setLabel('BANリセット')
            .setStyle(ButtonStyle.Secondary)
            // BAN済みマップがない場合はボタンを押せなくする
            .setDisabled(this.bannedMaps.length === 0);
        
        // ボタンを乗せた行を作成
        const buttonRow = new ActionRowBuilder().addComponents(drawButton, resetButton);
        components.push(buttonRow);
        
        return components;
    }
}

module.exports = { MapView };