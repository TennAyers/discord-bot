const { SlashCommandBuilder, InteractionType, AttachmentBuilder } = require('discord.js');
const { MapView } = require('../components/mapView');
const { MAP_LIST } = require('../utils/constants');
const path = require('node:path');
const fs = require('node:fs');

// random関数の実装（random パッケージの代替）
function randomChoice(array) {
    if (array.length === 0) return null;
    return array[Math.floor(Math.random() * array.length)];
}

// 安全なインタラクション処理
async function safeInteractionReply(interaction, options) {
    try {
        if (interaction.replied || interaction.deferred) {
            return await interaction.editReply(options);
        } else {
            return await interaction.reply(options);
        }
    } catch (error) {
        console.error(`インタラクション応答エラー: ${error.message}`);
        throw error;
    }
}

async function safeInteractionUpdate(interaction, options) {
    try {
        if (interaction.replied) {
            return await interaction.editReply(options);
        } else {
            return await interaction.update(options);
        }
    } catch (error) {
        console.error(`インタラクション更新エラー: ${error.message}`);
        throw error;
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('map')
        .setDescription('VALORANTのマップ抽選するためのパネルを表示します。'),
    async execute(interaction, client) {
        if (interaction.type === InteractionType.MessageComponent) {
            try {
                const mapView = new MapView();
                
                // 既存のBAN済みマップを取得
                if (interaction.message && interaction.message.embeds && interaction.message.embeds[0]) {
                    const embed = interaction.message.embeds[0];
                    const bannedField = embed.fields.find(field => field.name === 'BAN済みマップ');
                    if (bannedField && bannedField.value !== 'なし') {
                        mapView.bannedMaps = bannedField.value
                            .split('\n')
                            .map(s => s.replace('🚫 ', ''))
                            .filter(s => s.trim() !== '');
                    }
                }
                
                if (interaction.customId === 'ban_map_select') {
                    if (!interaction.values || interaction.values.length === 0) {
                        return await safeInteractionReply(interaction, {
                            content: "❌ マップが選択されていません。",
                            flags: 64
                        });
                    }
                    
                    const selectedMaps = interaction.values;
                    mapView.bannedMaps = [...new Set([...mapView.bannedMaps, ...selectedMaps])];
                    mapView.updateComponents();
                    
                    await safeInteractionUpdate(interaction, { 
                        embeds: [mapView.createEmbed()], 
                        components: mapView.components 
                    });
                    
                } else if (interaction.customId === 'draw_map') {
                    const availableMaps = Object.keys(MAP_LIST).filter(m => !mapView.bannedMaps.includes(m));
                    
                    if (availableMaps.length === 0) {
                        return await safeInteractionReply(interaction, { 
                            content: "❌ 抽選できるマップがありません！", 
                            flags: 64 
                        });
                    }
                    
                    const chosenMap = randomChoice(availableMaps);
                    if (!chosenMap) {
                        return await safeInteractionReply(interaction, { 
                            content: "❌ マップの選択に失敗しました。", 
                            flags: 64 
                        });
                    }
                    
                    const imageFileName = MAP_LIST[chosenMap];
                    const imagePath = path.join(__dirname, '..', 'images', imageFileName);
                    
                    // コンポーネントを無効化
                    mapView.components.forEach(row => {
                        if (row.components) {
                            row.components.forEach(comp => {
                                if (comp.setDisabled) comp.setDisabled(true);
                            });
                        }
                    });
                    
                    const embed = mapView.createEmbed()
                        .setTitle("🎉 マップ抽選結果！ 🎉")
                        .setDescription(`**選ばれたマップは...**\n# ${chosenMap}`)
                        .setColor(0xffd700);
                    
                    const updateOptions = { 
                        embeds: [embed], 
                        components: mapView.components 
                    };
                    
                    // 画像ファイルが存在する場合は添付
                    if (fs.existsSync(imagePath)) {
                        try {
                            const file = new AttachmentBuilder(imagePath, { name: imageFileName });
                            embed.setImage(`attachment://${imageFileName}`);
                            updateOptions.files = [file];
                        } catch (fileError) {
                            console.error('ファイル処理エラー:', fileError);
                            // ファイルエラーでも結果は表示
                        }
                    }
                    
                    await safeInteractionUpdate(interaction, updateOptions);
                    
                } else if (interaction.customId === 'reset_bans') {
                    mapView.bannedMaps = [];
                    mapView.updateComponents();
                    
                    await safeInteractionUpdate(interaction, { 
                        embeds: [mapView.createEmbed()], 
                        components: mapView.components 
                    });
                }
                
            } catch (error) {
                console.error('マップコマンドエラー:', error);
                await safeInteractionReply(interaction, {
                    content: "❌ マップ処理中にエラーが発生しました。",
                    flags: 64
                });
            }
        } else {
            // 通常のスラッシュコマンド実行
            const mapView = new MapView();
            await safeInteractionReply(interaction, { 
                embeds: [mapView.createEmbed()], 
                components: mapView.components 
            });
        }
    }
};