const { Client, Collection, Events, GatewayIntentBits, ActivityType } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
const { loadSettings } = require('./settings'); // ★★★ この行を追加 ★★★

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
client.settings = loadSettings(); // ★★★ この行を追加 ★★★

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
    // isMessageComponent() は isButton() や isStringSelectMenu() を含むので、これでOK
    if (interaction.isChatInputCommand() || interaction.isMessageComponent()) {
        let command;
        if (interaction.isChatInputCommand()) {
            command = client.commands.get(interaction.commandName);
        }
        // コンポーネントの場合は、customIdから関連コマンドを特定
        else if (interaction.isMessageComponent()) {
            if (['ban_map_select', 'draw_map', 'reset_bans'].includes(interaction.customId)) {
                command = client.commands.get('map');
            } else if (interaction.customId.startsWith('rank_category_') || interaction.customId === 'tier_select') {
                command = client.commands.get('rank');
            } else if (['text-channel-select', 'voice-channel-select', 'save-settings'].includes(interaction.customId)) {
                command = client.commands.get('settings');
            }
        }
        
        if (!command) {
            console.error(`No command matching interaction was found.`);
            return;
        }

        try {
            await command.execute(interaction, client);
        } catch (error) {
            console.error(error);
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
            } else {
                // コンポーネント操作に対する返信は update, reply, followUp など状況によるため、エラーキャッチは慎重に
                if(interaction.isMessageComponent()){
                     console.error("Component interaction failed, but it was already replied or deferred.");
                } else {
                     await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
                }
            }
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