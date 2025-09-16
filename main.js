const { Client, Collection, Events, GatewayIntentBits, MessageFlags } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
const { loadSettings, saveSettings } = require('./settings'); // settings.jsをインポート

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

// 設定を読み込んでclientオブジェクトに格納
client.settings = loadSettings(); 

client.commands = new Collection();
client.lobbies = new Collection();
// 一時的な設定を保存するためのCollection
client.tempSettings = new Collection();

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
    // スラッシュコマンドの処理
    if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) {
            console.error(`No command matching ${interaction.commandName} was found.`);
            return;
        }
        try {
            await command.execute(interaction, client);
        } catch (error) {
            console.error(error);
            const replyOptions = { content: 'コマンドの実行中にエラーが発生しました。', flags: MessageFlags.Ephemeral };
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(replyOptions);
            } else {
                await interaction.reply(replyOptions);
            }
        }
    } 
    // ▼▼▼ UI操作の処理をここから追加 ▼▼▼
    // セレクトメニューの処理
    else if (interaction.isStringSelectMenu()) {
        // customIdから`select-menu-type`と`guildId`を分割
        const customIdParts = interaction.customId.split('_');
        const selectMenuType = customIdParts.slice(0, -1).join('_'); // `text-channel-select` など
        const guildId = customIdParts.pop();

        // 念のため、自分のサーバーのインタラクションか確認
        if (guildId !== interaction.guild.id) return;

        const tempGuildSettings = client.tempSettings.get(interaction.guild.id) || {};

        if (selectMenuType === 'text-channel-select') {
            tempGuildSettings.notificationChannelId = interaction.values[0];
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.reply({ content: `✅ 通知チャンネルを <#${interaction.values[0]}> に仮設定しました。\n最後に「設定を保存」ボタンを押してください。`, flags: MessageFlags.Ephemeral });
        } else if (selectMenuType === 'voice-channel-select') {
            tempGuildSettings.voiceChannelIds = interaction.values;
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.reply({ content: `✅ 監視対象のボイスチャンネルを ${interaction.values.length} 件仮設定しました。\n最後に「設定を保存」ボタンを押してください。`, flags: MessageFlags.Ephemeral });
        }
    }
    // ボタンの処理
    else if (interaction.isButton()) {
        if (interaction.customId === 'save-settings') {
            const guildSettings = client.tempSettings.get(interaction.guild.id);
            if (!guildSettings || !guildSettings.notificationChannelId || !guildSettings.voiceChannelIds) {
                return interaction.reply({ content: '❌ 通知チャンネルと監視対象ボイスチャンネルの両方を選択してください。', flags: MessageFlags.Ephemeral });
            }
            
            // client.settingsに保存
            client.settings[interaction.guild.id] = {
                notification_channel_id: guildSettings.notificationChannelId,
                voice_channel_ids: guildSettings.voiceChannelIds
            };

            // settings.jsonに書き込み
            saveSettings(client.settings);
            
            // 一時設定を削除
            client.tempSettings.delete(interaction.guild.id);
            await interaction.reply({ content: '💾 設定を保存しました！', flags: MessageFlags.Ephemeral });
        }
    }
    // ▲▲▲ UI操作の処理はここまで ▲▲▲
});

client.login(process.env.TOKEN);