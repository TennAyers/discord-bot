const { Client, Collection, Events, GatewayIntentBits, MessageFlags } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
const { loadSettings, saveSettings } = require('./settings');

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

// 設定を読み込み、UI操作用の一時保存場所も用意
client.settings = loadSettings();
client.tempSettings = new Collection();
client.commands = new Collection();
client.lobbies = new Collection();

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
    // スラッシュコマンド
    if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;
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
    // セレクトメニュー
    else if (interaction.isStringSelectMenu()) {
        await interaction.deferUpdate(); // タイムアウト防止
        const [customId, guildId] = interaction.customId.split('_');
        const tempGuildSettings = client.tempSettings.get(interaction.guild.id) || {};

        if (customId === 'text-channel-select') {
            tempGuildSettings.notificationChannelId = interaction.values[0];
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.followUp({ content: `✅ 通知チャンネルを <#${interaction.values[0]}> に仮設定しました。`, flags: MessageFlags.Ephemeral });
        } else if (customId === 'voice-channel-select') {
            tempGuildSettings.voiceChannelIds = interaction.values;
            client.tempSettings.set(interaction.guild.id, tempGuildSettings);
            await interaction.followUp({ content: `✅ 監視VCを ${interaction.values.length} 件仮設定しました。`, flags: MessageFlags.Ephemeral });
        }
    }
    // ボタン
    else if (interaction.isButton()) {
        if (interaction.customId === 'save-settings') {
            const guildSettings = client.tempSettings.get(interaction.guild.id);
            if (!guildSettings || !guildSettings.notificationChannelId || !guildSettings.voiceChannelIds) {
                return interaction.reply({ content: '❌ 両方のメニューを選択してください。', flags: MessageFlags.Ephemeral });
            }
            client.settings[interaction.guild.id] = guildSettings;
            saveSettings(client.settings);
            client.tempSettings.delete(interaction.guild.id);
            await interaction.reply({ content: '💾 設定を保存しました！', flags: MessageFlags.Ephemeral });
        }
    }
});

client.login(process.env.TOKEN);