const { Client, Collection, Events, GatewayIntentBits, ActivityType } = require('discord.js');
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

// --- 修正点: 設定を読み込んでclientオブジェクトに格納 ---
client.settings = loadSettings(); 
// -----------------------------------------

client.commands = new Collection();
client.lobbies = new Collection();
// --- 追加: 一時的な設定を保存するためのCollection ---
client.tempSettings = new Collection();
// ---------------------------------------------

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
            // 引数の順番を (interaction, client) に統一
            await command.execute(interaction, client);
        } catch (error) {
            console.error(error);
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
            } else {
                await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
            }
        }
    } 
    // --- 追加: セレクトメニューの処理 ---
    else if (interaction.isStringSelectMenu()) {
        const [customId, guildId] = interaction.customId.split('_');
        const tempGuildSettings = client.tempSettings.get(interaction.guild.id) || {};

        if (customId === 'text-channel-select') {
            tempGuildSettings.notificationChannelId = interaction.values[0];
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.reply({ content: `✅ 通知チャンネルを <#${interaction.values[0]}> に設定しました。`, ephemeral: true });
        } else if (customId === 'voice-channel-select') {
            tempGuildSettings.voiceChannelIds = interaction.values;
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.reply({ content: `✅ 監視対象のボイスチャンネルを ${interaction.values.length} 件設定しました。`, ephemeral: true });
        }
    }
    // --- 追加: ボタンの処理 ---
    else if (interaction.isButton()) {
        if (interaction.customId === 'save-settings') {
            const guildSettings = client.tempSettings.get(interaction.guild.id);
            if (!guildSettings || !guildSettings.notificationChannelId || !guildSettings.voiceChannelIds) {
                return interaction.reply({ content: '❌ 通知チャンネルと監視対象ボイスチャンネルの両方を選択してください。', ephemeral: true });
            }
            client.settings[interaction.guild.id] = {
                notification_channel_id: guildSettings.notificationChannelId,
                voice_channel_ids: guildSettings.voiceChannelIds
            };
            saveSettings(client.settings);
            client.tempSettings.delete(interaction.guild.id);
            await interaction.reply({ content: '💾 設定を保存しました！', ephemeral: true });
        }
    }
    // ------------------------------
});

client.login(process.env.TOKEN);