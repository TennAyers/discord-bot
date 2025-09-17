const { Client, Collection, Events, GatewayIntentBits, ActivityType, InteractionType } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const { loadSettings, saveSettings } = require('./settings');
require('dotenv').config();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildVoiceStates,
    ],
});

client.commands = new Collection();
client.lobbies = new Collection();

// 設定を読み込み
client.settings = loadSettings();

// インタラクション処理の追跡
const processedInteractions = new Set();

//-----------コマンドを読み込む--------------------------
const slashcommandsPath = path.join(__dirname, 'commands');
const slashcommandFiles = fs.readdirSync(slashcommandsPath).filter(file => file.endsWith('.js'));

for (const file of slashcommandFiles) {
    const slashfilePath = path.join(slashcommandsPath, file);
    const command = require(slashfilePath);
    if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
        console.log(`-> [Loaded Command] ${command.data.name}`);
    } else {
        console.log(`[WARNING] The command at ${slashfilePath} is missing a required "data" or "execute" property.`);
    }
}

//-----------イベントを読み込む--------------------------
const eventsPath = path.join(__dirname, 'events');
const eventsFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));

for (const file of eventsFiles) {
    const eventfilePath = path.join(eventsPath, file);
    const event = require(eventfilePath);
    if (event.once) {
        client.once(event.name, (...args) => event.execute(...args, client));
    } else {
        client.on(event.name, (...args) => event.execute(...args, client));
    }
    console.log(`-> [Loaded Event] ${event.name}`);
}

// インタラクション応答の安全な処理
async function safeReply(interaction, options) {
    if (processedInteractions.has(interaction.id)) {
        console.log(`既に処理済みのインタラクション: ${interaction.id}`);
        return;
    }

    try {
        if (interaction.replied) {
            console.log(`既に応答済み: ${interaction.id}`);
            return;
        }
        
        if (interaction.deferred) {
            await interaction.editReply(options);
        } else {
            await interaction.reply(options);
        }
        
        processedInteractions.add(interaction.id);
        
        // 5分後に処理済みリストから削除（メモリリーク防止）
        setTimeout(() => {
            processedInteractions.delete(interaction.id);
        }, 300000);
        
    } catch (error) {
        console.error(`インタラクション応答エラー (ID: ${interaction.id}):`, error.message);
    }
}

// インタラクション更新の安全な処理
async function safeUpdate(interaction, options) {
    if (processedInteractions.has(interaction.id)) {
        console.log(`既に処理済みのインタラクション: ${interaction.id}`);
        return;
    }

    try {
        if (interaction.replied) {
            await interaction.editReply(options);
        } else {
            await interaction.update(options);
        }
        
        processedInteractions.add(interaction.id);
        
        setTimeout(() => {
            processedInteractions.delete(interaction.id);
        }, 300000);
        
    } catch (error) {
        console.error(`インタラクション更新エラー (ID: ${interaction.id}):`, error.message);
    }
}

//-----------インタラクションを処理する--------------------------
client.on(Events.InteractionCreate, async interaction => {
    // 既に処理されたインタラクションをスキップ
    if (processedInteractions.has(interaction.id)) {
        console.log(`重複インタラクションをスキップ: ${interaction.id}`);
        return;
    }

    try {
        // スラッシュコマンドの場合
        if (interaction.isChatInputCommand()) {
            const command = client.commands.get(interaction.commandName);
            if (!command) {
                console.error(`No command matching ${interaction.commandName} was found.`);
                return;
            }
            await command.execute(interaction, client);
        }
        // ボタンやセレクトメニューなどのメッセージコンポーネントの場合
        else if (interaction.isMessageComponent()) {
            const customId = interaction.customId.split('_')[0]; // IDの最初の部分を取得
            
            if (interaction.customId.startsWith('rank_category_') || interaction.customId === 'tier_select') {
                const rankCommand = client.commands.get('rank');
                if (rankCommand) await rankCommand.execute(interaction, client);
            } else if (['ban', 'draw', 'reset'].includes(customId)) {
                const mapCommand = client.commands.get('map');
                if (mapCommand) await mapCommand.execute(interaction, client);
            } else if (['notification-channel-select', 'log-channel-select', 'voice-channel-select', 'save-settings', 'reset-settings'].includes(interaction.customId) || 
                       interaction.customId.includes('channel-select')) {
                await handleSettingsInteraction(interaction, client);
            } else {
                console.log(`未対応のインタラクション: ${interaction.customId}`);
                await safeReply(interaction, { 
                    content: '申し訳ございませんが、このインタラクションは現在サポートされていません。', 
                    flags: 64 
                });
            }
        }
    } catch (error) {
        console.error(`インタラクション処理中にエラー (ID: ${interaction.id}):`, error);
        
        // エラー時の応答は一度だけ試行
        if (!processedInteractions.has(interaction.id)) {
            try {
                await safeReply(interaction, { 
                    content: 'コマンドの処理中にエラーが発生しました。しばらく待ってからもう一度お試しください。', 
                    flags: 64 
                });
            } catch (replyError) {
                console.error(`エラー応答に失敗 (ID: ${interaction.id}):`, replyError.message);
            }
        }
    }
});

// 設定関連のインタラクション処理
async function handleSettingsInteraction(interaction, client) {
    const guildId = interaction.guild.id;
    const customId = interaction.customId.split('-')[0];
    
    try {
        if (!client.settings[guildId]) client.settings[guildId] = {};

        if (customId === 'notification' && interaction.customId.includes('channel-select')) {
            client.settings[guildId].notification_channel_id = interaction.values[0];
            const channel = interaction.guild.channels.cache.get(interaction.values[0]);
            await safeReply(interaction, { 
                content: `📢 通知チャンネルを **#${channel.name}** に設定しました。`, 
                flags: 64 
            });
        } else if (customId === 'log' && interaction.customId.includes('channel-select')) {
            client.settings[guildId].log_channel_id = interaction.values[0];
            const channel = interaction.guild.channels.cache.get(interaction.values[0]);
            await safeReply(interaction, { 
                content: `📋 ログチャンネルを **#${channel.name}** に設定しました。`, 
                flags: 64 
            });
        } else if (customId === 'voice' && interaction.customId.includes('channel-select')) {
            client.settings[guildId].voice_channel_ids = interaction.values;
            const channels = interaction.values.map(id => 
                interaction.guild.channels.cache.get(id)?.name || 'Unknown'
            );
            await safeReply(interaction, { 
                content: `🔊 監視対象VC: **${channels.join(', ')}** (${channels.length}個)`, 
                flags: 64 
            });
        } else if (interaction.customId === 'save-settings') {
            saveSettings(client.settings);
            const settings = client.settings[guildId];
            let summary = '💾 **設定を保存しました！**\n\n';
            
            if (settings.notification_channel_id) {
                const notifChannel = interaction.guild.channels.cache.get(settings.notification_channel_id);
                summary += `📢 通知: #${notifChannel?.name || 'Unknown'}\n`;
            }
            if (settings.log_channel_id) {
                const logChannel = interaction.guild.channels.cache.get(settings.log_channel_id);
                summary += `📋 ログ: #${logChannel?.name || 'Unknown'}\n`;
            }
            if (settings.voice_channel_ids?.length > 0) {
                const voiceChannels = settings.voice_channel_ids
                    .map(id => interaction.guild.channels.cache.get(id)?.name || 'Unknown')
                    .join(', ');
                summary += `🔊 監視対象: ${voiceChannels}`;
            }
            
            await safeReply(interaction, { content: summary, flags: 64 });
        } else if (interaction.customId === 'reset-settings') {
            client.settings[guildId] = {};
            saveSettings(client.settings);
            await safeReply(interaction, { 
                content: '🔄 **設定をリセットしました。**\n全ての設定が初期化されました。', 
                flags: 64 
            });
        }
    } catch (error) {
        console.error(`設定処理中にエラー (ID: ${interaction.id}):`, error);
        await safeReply(interaction, { content: '設定処理中にエラーが発生しました。', flags: 64 });
    }
}

client.once(Events.ClientReady, async c => {
    console.log(`Ready! Logged in as ${c.user.tag}`);
    console.log("----------参加サーバー----------")
    console.log(client.guilds.cache.map(guild => `${guild.name} || ${guild.memberCount}人`).join("\n"))
    console.log("------------------------------")
    
    const activity = {
        type: ActivityType.Watching,
        name: "サーバーを監視中"
    };
    client.user.setPresence({ activities: [activity], status: 'online' });
});

// 定期的な処理済みインタラクションのクリーンアップ（1時間ごと）
setInterval(() => {
    const oldSize = processedInteractions.size;
    processedInteractions.clear();
    console.log(`処理済みインタラクションリストをクリーンアップしました (${oldSize} -> 0)`);
}, 3600000);

client.login(process.env.TOKEN);