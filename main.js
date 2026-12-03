const { Client, Collection, Events, GatewayIntentBits, ActivityType, MessageFlags } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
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

// ----------- コマンドを読み込む -----------
const slashcommandsPath = path.join(__dirname, 'commands');
const slashcommandFiles = fs.readdirSync(slashcommandsPath).filter(file => file.endsWith('.js'));

for (const file of slashcommandFiles) {
    const slashfilePath = path.join(slashcommandsPath, file);
    const command = require(slashfilePath);
    if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
        console.log(`-> [Loaded Command] ${command.data.name}`);
    } else {
        console.log(`[WARNING] ${slashfilePath} に "data" または "execute" がありません。`);
    }
}

// ----------- イベントを読み込む -----------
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

// ----------- インタラクションを処理する（コマンド・ボタン・プルダウン・モーダル統合） -----------
client.on(Events.InteractionCreate, async interaction => {
    try {
        if (interaction.isChatInputCommand()) {
            const command = client.commands.get(interaction.commandName);
            if (!command) {
                console.error(`No command matching ${interaction.commandName} was found.`);
                return;
            }
            await command.execute(interaction, client);
            return;
        }

        if (interaction.isMessageComponent()) {
            for (const command of client.commands.values()) {
                if (typeof command.handleComponent === 'function') {
                    const handled = await command.handleComponent(interaction, client);
                    if (handled) return;
                }
            }
            return;
        }

        if (interaction.isModalSubmit()) {
            for (const command of client.commands.values()) {
                if (typeof command.handleModal === 'function') {
                    const handled = await command.handleModal(interaction, client);
                    if (handled) return;
                }
            }
            return;
        }
    } catch (error) {
        console.error('[Interaction Error]', error);
        const msg = { content: '処理中にエラーが発生しました。', flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp(msg).catch(() => {});
        } else {
            await interaction.reply(msg).catch(() => {});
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
        name: 'サーバーと出玉を監視中'
    };
    client.user.setPresence({ activities: [activity], status: 'online' });
});

function startBot() {
    if (!process.env.TOKEN) {
        console.warn('[Bot] TOKEN が未設定のため Discord Bot のログインをスキップします（Webサーバーのみ稼働）。');
        return;
    }
    client.login(process.env.TOKEN).catch(err => {
        console.error('[Bot] ログインエラー:', err);
    });
}

module.exports = { client, startBot };
