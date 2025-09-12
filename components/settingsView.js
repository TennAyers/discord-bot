const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');
const {
    saveSettings
} = require('../settings');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
        this.notificationChannelId = null;
        this.voiceChannelIds = [];
    }

    /**
     * コンポーネント（セレクトメニューやボタン）を作成して返す
     * @returns {ActionRowBuilder[]}
     */
    createComponents() {
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const voiceChannels = this.guild.channels.cache.filter(ch => ch.type === 2);

        // テキストチャンネル選択メニュー
        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('text-channel-select')
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));

        // ボイスチャンネル選択メニュー
        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('voice-channel-select')
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({
                label: ch.name,
                value: ch.id
            })).slice(0, 25));
        
        // 保存ボタン
        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        // 各コンポーネントを ActionRowBuilder に配置する
        const textChannelRow = new ActionRowBuilder().addComponents(textSelectMenu);
        const voiceChannelRow = new ActionRowBuilder().addComponents(voiceSelectMenu);
        const buttonRow = new ActionRowBuilder().addComponents(saveButton);

        return [textChannelRow, voiceChannelRow, buttonRow];
    }

    /**
     * セレクトメニューが選択されたときの処理
     * @param {import('discord.js').StringSelectMenuInteraction} interaction 
     */
    async handleSelect(interaction) {
        if (interaction.customId === 'text-channel-select') {
            this.notificationChannelId = interaction.values[0];
            await interaction.deferUpdate(); // 「操作を受け付けました」という応答をする
        } else if (interaction.customId === 'voice-channel-select') {
            this.voiceChannelIds = interaction.values;
            await interaction.deferUpdate();
        }
    }

    /**
     * ボタンがクリックされたときの処理
     * @param {import('discord.js').ButtonInteraction} interaction 
     */
    async handleButtonClick(interaction) {
        if (interaction.customId === 'save-settings') {
            if (this.notificationChannelId && this.voiceChannelIds.length > 0) {
                const bot = interaction.client;
                const guildId = interaction.guild.id;

                // bot.settings がなければ初期化する
                if (!bot.settings[guildId]) {
                    bot.settings[guildId] = {};
                }
                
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
                
                // メッセージを更新して、ボタンなどを消す
                await interaction.update({ embeds: [embed], components: [] });
            } else {
                await interaction.reply({
                    content: "❌ 通知先チャンネルと、監視対象のボイスチャンネルを選択してください。",
                    ephemeral: true // 操作した本人にしか見えないメッセージ
                });
            }
        }
    }
}

module.exports = { SettingsView };