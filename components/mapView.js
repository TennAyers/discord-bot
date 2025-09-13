const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const { MAP_LIST } = require('../utils/constants');

class MapView {

    /**
     * マップの状況を示すEmbedを作成します。
     * @param {string[]} bannedMaps - BANされているマップの配列
     * @returns {EmbedBuilder}
     */
    createEmbed(bannedMaps = []) {
        const embed = new EmbedBuilder()
            .setTitle("🗺️ VALORANT マップ抽選")
            .setColor(0x008080); // dark_teal

        const availableMaps = Object.keys(MAP_LIST).filter(m => !bannedMaps.includes(m));
        const availableText = availableMaps.length > 0 ? availableMaps.map(m => `✅ ${m}`).join('\n') : "なし";
        const bannedText = bannedMaps.length > 0 ? bannedMaps.map(m => `🚫 ${m}`).join('\n') : "なし";

        embed.addFields(
            { name: "抽選対象マップ", value: availableText, inline: true },
            { name: "BAN済みマップ", value: bannedText, inline: true }
        );
        embed.setFooter({ text: "下のプルダウンからBANしたいマップを選択してください。" });
        return embed;
    }

    /**
     * マップ選択用のコンポーネント（セレクトメニューやボタン）を作成します。
     * @param {string[]} bannedMaps - BANされているマップの配列
     * @returns {ActionRowBuilder[]}
     */
    createComponents(bannedMaps = []) {
        const components = [];
        const availableMaps = Object.keys(MAP_LIST).filter(m => !bannedMaps.includes(m));

        // BAN対象のマップが残っている場合のみセレクトメニューを表示
        if (availableMaps.length > 0) {
            const options = availableMaps.slice(0, 25).map(mapName => ({ label: mapName, value: mapName }));
            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('ban_map_select')
                .setPlaceholder('BANするマップを選択...')
                .setMinValues(1)
                // 選択可能な最大数は、残りのマップ数と25の小さい方
                .setMaxValues(Math.min(options.length, 25))
                .addOptions(options);
            components.push(new ActionRowBuilder().addComponents(selectMenu));
        }

        // ボタンの行
        const buttonsRow = new ActionRowBuilder();
        const drawButton = new ButtonBuilder()
            .setCustomId('draw_map')
            .setLabel('抽選実行！')
            .setStyle(ButtonStyle.Success)
            // 抽選対象マップがなければボタンを押せなくする
            .setDisabled(availableMaps.length === 0);

        const resetButton = new ButtonBuilder()
            .setCustomId('reset_bans')
            .setLabel('BANリセット')
            .setStyle(ButtonStyle.Secondary);

        buttonsRow.addComponents(drawButton, resetButton);
        components.push(buttonsRow);

        return components;
    }
}

module.exports = { MapView };
