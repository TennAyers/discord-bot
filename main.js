const { Client, Collection, Events, GatewayIntentBits, ActivityType, MessageFlags } from 'discord.js'; // MessageFlagsを追加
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
// ▼▼▼ 全てのコマンドのボタンやメニューに対応できるように修正 ▼▼▼
client.on(Events.InteractionCreate, async interaction => {
    // スラッシュコマンドか、ボタンやメニューなどのコンポーネント操作でなければ処理を終了
    if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) return;

    let command;

    if (interaction.isChatInputCommand()) {
        // スラッシュコマンドの場合
        command = interaction.client.commands.get(interaction.commandName);
    } else if (interaction.isMessageComponent()) {
        // ボタンやプルダウンメニューの場合
        // customIdの接頭辞を見て、どのコマンドのコンポーネントかを判断する
        const customId = interaction.customId;
        let commandName;

        if (customId.startsWith('rank_') || customId.startsWith('tier_')) {
            commandName = 'rank';
        } else if (customId.startsWith('map_')) {
            commandName = 'map';
        } else if (customId.startsWith('team_')) {
            commandName = 'teams';
        } else if (customId.startsWith('settings_')) {
            // settingsコマンドは複数のファイルに分かれている可能性があるため、
            // customIdに応じて適切なコマンドを呼び出すようにする
            // 今回は 'settings' コマンドに集約されていると仮定
            commandName = 'settings';
        }
        // 他にもコンポーネントを使うコマンドがあれば、上記に else if を追加していく

        if (commandName) {
            command = interaction.client.commands.get(commandName);
        }
    }

    if (!command) {
        console.error(`No command matching interaction (${interaction.isChatInputCommand() ? interaction.commandName : interaction.customId}) was found.`);
        // 応答がまだされていない場合のみエラーメッセージを送信
        if (!interaction.replied && !interaction.deferred) {
            try {
                await interaction.reply({ content: 'この操作に対応するコマンドが見つかりませんでした。', flags: MessageFlags.Ephemeral });
            } catch (e) {
                console.error("Failed to reply to unknown interaction:", e);
            }
        }
        return;
    }

    try {
        await command.execute(interaction, client);
    } catch (error) {
        console.error(`Error executing command ${command.data.name}:`, error);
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