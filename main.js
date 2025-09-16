const { Client, Collection, Events, GatewayIntentBits, ActivityType } = require('discord.js');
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

//-----------インタラクションを処理する (修正箇所) --------------------------
client.on(Events.InteractionCreate, async interaction => {
    // スラッシュコマンド、ボタン、セレクトメニューなど、あらゆるインタラクションを処理
    // 元のコマンド名を取得しようと試みる
    let commandName;

    if (interaction.isChatInputCommand()) {
        commandName = interaction.commandName;
    } else if (interaction.isMessageComponent()) {
        // コンポーネントの場合、元のメッセージを辿ってコマンド名を見つける
        // これにより、ボットが再起動してもボタンが機能し続ける
        const originalInteraction = interaction.message.interaction;
        if (originalInteraction) {
            commandName = originalInteraction.commandName;
        }
    }
    
    // それでもコマンド名が不明な場合は、customIdから推測する（rank, mapなど）
    if (!commandName && interaction.isMessageComponent()) {
        // customIdの最初の"_"までの部分をコマンド名と仮定 (例: "rank_category_iron" -> "rank")
        const commandPart = interaction.customId.split('_')[0];
        if (client.commands.has(commandPart)) {
            commandName = commandPart;
        }
    }

    const command = client.commands.get(commandName);

    if (!command) {
        // `map` コマンドは特殊なインタラクションIDを持つため、個別に対応
        if (client.commands.has('map')) {
             const mapCommand = client.commands.get('map');
             try {
                await mapCommand.execute(interaction, client);
             } catch (e) { /* ignore */ }
             return;
        }
        console.error(`No command matching interaction (commandName: ${commandName}, customId: ${interaction.customId}) was found.`);
        return;
    }

    try {
        await command.execute(interaction, client);
    } catch (error) {
        console.error(error);
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
        } else {
            // ここで reply する前に、インタラクションがまだ有効か確認
            if (!interaction.isRepliable()) return;
            await interaction.reply({ content: 'コマンドの実行中にエラーが発生しました。', ephemeral: true });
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