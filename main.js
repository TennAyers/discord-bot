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
    // スラッシュコマンド、ボタン、メニュー以外の操作は無視
    if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) return;

    let command;
    let commandName;

    // 操作の種類に応じて、実行すべきコマンド名を取得
    if (interaction.isChatInputCommand()) {
        commandName = interaction.commandName;
    } else if (interaction.isMessageComponent()) {
        // コンポーネント（ボタンやメニュー）が含まれる元のメッセージを呼び出したコマンド名を取得
        // これが最も安定した方法です
        commandName = interaction.message.interaction?.commandName;
    }

    if (commandName) {
        command = client.commands.get(commandName);
    }

    if (!command) {
        console.error(`No command matching interaction (commandName: ${commandName || 'N/A'}, customId: ${interaction.customId || 'N/A'}) was found.`);
        // ユーザーには応答しないことで、さらなるエラーを防ぐ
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
    }const { Client, Collection, Events, GatewayIntentBits, ActivityType } = require('discord.js');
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
        // スラッシュコマンド、ボタン、メニュー以外の操作は無視
        if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) return;
    
        let command;
        let commandName;
    
        // 操作の種類に応じて、実行すべきコマンド名を取得
        if (interaction.isChatInputCommand()) {
            commandName = interaction.commandName;
        } else if (interaction.isMessageComponent()) {
            // コンポーネント（ボタンやメニュー）が含まれる元のメッセージを呼び出したコマンド名を取得
            // これが最も安定した方法です
            commandName = interaction.message.interaction?.commandName;
        }
    
        if (commandName) {
            command = client.commands.get(commandName);
        }
    
        if (!command) {
            console.error(`No command matching interaction (commandName: ${commandName || 'N/A'}, customId: ${interaction.customId || 'N/A'}) was found.`);
            // ユーザーには応答しないことで、さらなるエラーを防ぐ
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
    const activity = {
        type: ActivityType.Watching,
        name: "サーバーを監視中"
    };
    client.user.setPresence({ activities: [activity], status: 'online' });
});

client.login(process.env.TOKEN);