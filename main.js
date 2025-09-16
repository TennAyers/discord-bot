const { Client, Collection, Events, GatewayIntentBits, ActivityType, MessageFlags } = require('discord.js'); // MessageFlagsをインポート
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
// ▼▼▼ ボタンやプルダウンにも対応できるように修正 ▼▼▼
client.on(Events.InteractionCreate, async interaction => {
    let command;

    if (interaction.isChatInputCommand()) {
        // スラッシュコマンドの場合
        command = interaction.client.commands.get(interaction.commandName);
    } else if (interaction.isMessageComponent()) {
        // ボタンやプルダウンメニューの場合
        // customIdから、どのコマンドに属するかを判断する（今回はrankコマンドに決め打ち）
        // 注: 他のコマンドでもコンポーネントを使う場合は、より良い方法でコマンドを特定する必要があります。
        const customId = interaction.customId;
        if (customId.startsWith('rank_category_') || customId === 'tier_select') {
            command = interaction.client.commands.get('rank');
        } else {
            console.error(`No command matching component with customId ${customId} was found.`);
            // 知らないコンポーネントの場合は、エラーを返して終了
            try {
                await interaction.reply({ content: 'この操作には対応していません。', flags: MessageFlags.Ephemeral });
            } catch (e) {
                console.error("Failed to reply to unknown component interaction:", e);
            }
            return;
        }
    } else {
        // 対応しないインタラクションタイプの場合はここで処理を終了
        return;
    }
    
    if (!command) {
        console.error(`No command matching the interaction was found.`);
        return;
    }

    try {
        await command.execute(interaction, client);
    } catch (error) {
        console.error(error);
        // ▼▼▼ ephemeral の書き方を修正 ▼▼▼
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', flags: MessageFlags.Ephemeral });
        } else {
            await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', flags: MessageFlags.Ephemeral });
        }
    }
});
// ▲▲▲ ここまで修正 ▲▲▲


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