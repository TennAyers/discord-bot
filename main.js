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

//-----------インタラクションを処理する--------------------------
client.on(Events.InteractionCreate, async interaction => {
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
            // 各コマンドでメッセージコンポーネントを処理
            if (interaction.customId.startsWith('rank_category_') || interaction.customId === 'tier_select') {
                const rankCommand = client.commands.get('rank');
                if (rankCommand) await rankCommand.execute(interaction, client);
            } else if (interaction.customId === 'ban_map_select' || interaction.customId === 'draw_map' || interaction.customId === 'reset_bans') {
                const mapCommand = client.commands.get('map');
                if (mapCommand) await mapCommand.execute(interaction, client);
            } else if (interaction.customId === 'text-channel-select' || interaction.customId === 'voice-channel-select' || interaction.customId === 'save-settings') {
                // settings コマンドの処理
                await handleSettingsInteraction(interaction, client);
            } else {
                // 未知のインタラクション
                console.log(`未知のインタラクション: ${interaction.customId}`);
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply({ content: '不明なインタラクションです。', flags: 64 });
                }
            }
        }
    } catch (error) {
        console.error('インタラクション処理中にエラー:', error);
        try {
            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', flags: 64 });
            } else if (interaction.deferred) {
                await interaction.editReply({ content: 'コマンドの実行中にエラーが発生しました。' });
            }
        } catch (followupError) {
            console.error('エラー応答の送信に失敗:', followupError);
        }
    }
});

// 設定関連のインタラクション処理
async function handleSettingsInteraction(interaction, client) {
    const guildId = interaction.guild.id;
    
    try {
        if (interaction.customId === 'text-channel-select') {
            if (!client.settings[guildId]) client.settings[guildId] = {};
            client.settings[guildId].notification_channel_id = interaction.values[0];
            await interaction.reply({ content: '通知チャンネルを設定しました。', flags: 64 });
        } else if (interaction.customId === 'voice-channel-select') {
            if (!client.settings[guildId]) client.settings[guildId] = {};
            client.settings[guildId].voice_channel_ids = interaction.values;
            await interaction.reply({ content: '監視するボイスチャンネルを設定しました。', flags: 64 });
        } else if (interaction.customId === 'save-settings') {
            saveSettings(client.settings);
            await interaction.reply({ content: '設定を保存しました！', flags: 64 });
        }
    } catch (error) {
        console.error('設定処理中にエラー:', error);
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: '設定処理中にエラーが発生しました。', flags: 64 });
        }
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

client.login(process.env.TOKEN);