const { Client, Collection, Events, GatewayIntentBits, ActivityType } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
const { loadSettings } = require('./settings');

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
    if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) return;

    let command;
    let commandName;

    if (interaction.isChatInputCommand()) {
        commandName = interaction.commandName;
        command = client.commands.get(commandName);
    } else if (interaction.isMessageComponent()) {
        // コンポーネントのcustomIdとコマンド名をマッピング
        const componentCommandMap = {
            'map': ['ban_map_select', 'draw_map', 'reset_bans'],
            'rank': ['rank_category_', 'tier_select'],
            'settings': ['notification_channel_select', 'voice_channel_select', 'log_channel_select', 'save_settings'],
        };

        for (const [cmd, customIds] of Object.entries(componentCommandMap)) {
            // customIdが前方一致または完全一致するかどうかをチェック
            if (customIds.some(id => interaction.customId.startsWith(id))) {
                commandName = cmd;
                command = client.commands.get(commandName);
                break;
            }
        }
    }

    if (!command) {
        console.error(`No command matching interaction (commandName: ${commandName || 'N/A'}, customId: ${interaction.customId}) was found.`);
        return;
    }

    try {
        await command.execute(interaction, client);
    } catch (error) {
        console.error(`Error executing ${commandName}:`, error);
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true }).catch(err => console.error('FollowUp Error:', err));
        } else {
            await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true }).catch(err => console.error('Reply Error:', err));
        }
    }
});


client.once(Events.ClientReady, async c => {
    console.log(`Ready! Logged in as ${c.user.tag}`);
    try {
        await client.application.commands.set(client.commands.map(cmd => cmd.data));
        console.log(`Successfully reloaded ${client.commands.size} application (/) commands.`);
    } catch (error) {
        console.error('Failed to reload application (/) commands:', error);
    }
    const activity = {
        type: ActivityType.Watching,
        name: "サーバーを監視中"
    };
    client.user.setPresence({ activities: [activity], status: 'online' });
});

client.login(process.env.TOKEN);