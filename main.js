const {
    Client,
    Collection,
    Events,
    GatewayIntentBits,
    ActivityType
} = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const {
    loadSettings,
    saveSettings
} = require('./settings');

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
client.settings = loadSettings(); // settings.jsonから設定を読み込む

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

//--------------------イベントを読み込む--------------------------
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

//--------------------インタラクションを処理する--------------------------
client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand() && !interaction.isButton() && !interaction.isStringSelectMenu()) return;

    if (interaction.isChatInputCommand()) {
        const command = interaction.client.commands.get(interaction.commandName);
        if (!command) {
            console.error(`No command matching ${interaction.commandName} was found.`);
            return;
        }

        try {
            await command.execute(client, interaction);
        } catch (error) {
            console.error(error);
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({
                    content: 'コマンドの実行中にエラーが発生しました。',
                    ephemeral: true
                });
            } else {
                await interaction.reply({
                    content: 'コマンドの実行中にエラーが発生しました。',
                    ephemeral: true
                });
            }
        }
    } else if (interaction.isButton() || interaction.isStringSelectMenu()) {
        if (interaction.customId === 'save-settings') {
            if (!interaction.message.components) return;
            const textSelect = interaction.message.components[0].components[0];
            const voiceSelect = interaction.message.components[1].components[0];

            if (!textSelect.values || textSelect.values.length === 0 || !voiceSelect.values || voiceSelect.values.length === 0) {
                await interaction.reply({
                    content: "❌ 通知先チャンネルと、監視対象のボイスチャンネルを選択してください。",
                    ephemeral: true
                });
                return;
            }

            const notiChId = textSelect.values[0];
            const vcChIds = voiceSelect.values;

            const guildId = interaction.guild.id;
            client.settings[guildId] = {
                notification_channel_id: notiChId,
                voice_channel_ids: vcChIds
            };
            saveSettings(client.settings);

            const notiChName = interaction.guild.channels.cache.get(notiChId)?.name || 'チャンネルが見つかりません';
            const vcChNames = vcChIds.map(id => interaction.guild.channels.cache.get(id)?.name || 'チャンネルが見つかりません');

            const embed = new EmbedBuilder()
                .setTitle("✅ 設定を保存しました")
                .setColor('Green')
                .addFields({
                    name: "通知先チャンネル",
                    value: `#${notiChName}`,
                    inline: false
                }, {
                    name: "監視対象ボイスチャンネル",
                    value: vcChNames.map(name => `🔊 ${name}`).join('\n'),
                    inline: false
                });

            await interaction.update({
                content: null,
                embeds: [embed],
                components: [],
            });
        }
    }
});


client.once(Events.ClientReady, async c => {
    console.log(`Ready! Logged in as ${c.user.tag}`);
    try {
        const data = await client.application.commands.set(client.commands.map(cmd => cmd.data));
        console.log(`Successfully reloaded ${data.size} application (/) commands.`);
    } catch (error) {
        console.error('Failed to reload application (/) commands:', error);
    }
    const activity = {
        type: ActivityType.Watching,
        name: "サーバーを監視中"
    };
    client.user.setPresence({
        activities: [activity],
        status: 'online'
    });
});

client.login(process.env.TOKEN);