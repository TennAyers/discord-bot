const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    View,
    InteractionType
} = require('discord.js');
const {
    saveSettings
} = require('../settings');

class SettingsView extends View {
    constructor(guild) {
        super({ timeout: 180000 }); // タイムアウトを180秒に設定
        this.guild = guild;
        this.notificationChannelId = null;
        this.voiceChannelIds = [];

        // UIコンポーネントを初期化
        this.addComponents();
    }

    addComponents() {
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === 2);

        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('text-channel-select')
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('voice-channel-select')
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        this.addComponents(textSelectMenu, voiceSelectMenu, saveButton);
    }
    
    // SelectMenuのコールバック
    async onSelect(interaction) {
        if (interaction.customId === 'text-channel-select') {
            this.notificationChannelId = interaction.values[0];
            await interaction.deferUpdate();
        } else if (interaction.customId === 'voice-channel-select') {
            this.voiceChannelIds = interaction.values;
            await interaction.deferUpdate();
        }
    }

    // Buttonのコールバック
    async onButtonClick(interaction) {
        if (interaction.customId === 'save-settings') {
            if (this.notificationChannelId && this.voiceChannelIds.length > 0) {
                const bot = interaction.client;
                const guildId = interaction.guild.id;
                bot.settings.setdefault(guildId, {});
                bot.settings[guildId]["notification_channel_id"] = this.notificationChannelId;
                bot.settings[guildId]["voice_channel_ids"] = this.voiceChannelIds;
                saveSettings(bot.settings);

                const notiChName = interaction.guild.channels.cache.get(this.notificationChannelId)?.name;
                const vcChNames = this.voiceChannelIds.map(vid => interaction.guild.channels.cache.get(vid)?.name);

                const embed = new EmbedBuilder()
                    .setTitle("✅ 設定を保存しました")
                    .setColor('Green')
                    .addFields(
                        { name: "通知先チャンネル", value: `#${notiChName}`, inline: false },
                        { name: "監視対象ボイスチャンネル", value: vcChNames.map(name => `🔊 ${name}`).join('\n'), inline: false }
                    );

                await interaction.update({ embeds: [embed], components: [] });
                this.stop();
            } else {
                await interaction.reply({
                    content: "❌ 通知先チャンネルと、監視対象のボイスチャンネルを選択してください。",
                    ephemeral: true
                });
            }
        }
    }

    // `onSelect`と`onButtonClick`を統合
    async onInteractionCreate(interaction) {
        if (interaction.isStringSelectMenu()) {
            await this.onSelect(interaction);
        } else if (interaction.isButton()) {
            await this.onButtonClick(interaction);
        }
    }
}
module.exports = { SettingsView };