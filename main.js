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
    
    try {// ... (InteractionCreateイベントリスナー内)

// settingsコマンドのコンポーネント操作をリッスン
if (interaction.isStringSelectMenu() || interaction.isButton()) {
    if (interaction.customId.endsWith('_select') || interaction.customId === 'save_settings') {

        // ギルドごとの一時的な設定を保持するオブジェクト
        if (!client.tempSettings) client.tempSettings = new Map();
        if (!client.tempSettings.has(interaction.guild.id)) {
            client.tempSettings.set(interaction.guild.id, {});
        }
        const tempGuildSettings = client.tempSettings.get(interaction.guild.id);

        // 各メニューの選択を一時保存
        if (interaction.customId === 'notification_channel_select') {
            tempGuildSettings.notification_channel_id = interaction.values[0];
            await interaction.reply({
                content: `✅ 通話開始通知チャンネルを <#${interaction.values[0]}> に仮設定しました。`,
                ephemeral: true
            });
        } else if (interaction.customId === 'voice_channel_select') {
            tempGuildSettings.voice_channel_ids = interaction.values;
            await interaction.reply({
                content: `✅ 監視対象VCを ${interaction.values.length}件 仮設定しました。`,
                ephemeral: true
            });
        } else if (interaction.customId === 'log_channel_select') {
            tempGuildSettings.log_channel_id = interaction.values[0];
            await interaction.reply({
                content: `✅ 管理用VCログチャンネルを <#${interaction.values[0]}> に仮設定しました。`,
                ephemeral: true
            });
        }
        // 保存ボタンが押されたらファイルに書き込む
        else if (interaction.customId === 'save_settings') {
            const {
                saveSettings,
                loadSettings
            } = require('./settings');
            const allSettings = loadSettings();
            allSettings[interaction.guild.id] = {
                ...allSettings[interaction.guild.id],
                ...tempGuildSettings
            };
            saveSettings(allSettings);

            // 一時設定をクリア
            client.tempSettings.delete(interaction.guild.id);

            await interaction.reply({
                content: '💾 設定を保存しました！',
                ephemeral: true
            });
        }
    }
}

// ...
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