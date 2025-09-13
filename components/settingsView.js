const {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');
const { saveSettings } = require('../settings');

class SettingsView {
    constructor(guild) {
        this.guild = guild;
        this.notificationChannelId = null;
        this.voiceChannelIds = [];
    }

    createComponents() {
        const textChannels = this.guild.channels.cache.filter(
            ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages')
        );
        const textSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('text-channel-select')
            .setPlaceholder('通知を送るテキストチャンネルを選択...')
            .addOptions(textChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        const voiceChannels = this.guild.channels.cache
            .filter(ch => ch.type === 2)
            .sort((a, b) => a.position - b.position);

        const voiceSelectMenu = new StringSelectMenuBuilder()
            .setCustomId('voice-channel-select')
            .setPlaceholder('監視するボイスチャンネルを複数選択できます...')
            .setMinValues(1)
            .setMaxValues(Math.min(voiceChannels.size, 25))
            .addOptions(voiceChannels.map(ch => ({ label: ch.name, value: ch.id })).slice(0, 25));

        const saveButton = new ButtonBuilder()
            .setCustomId('save-settings')
            .setLabel('設定を保存')
            .setStyle(ButtonStyle.Success);

        const resetButton = new ButtonBuilder()
            .setCustomId('reset-settings')
            .setLabel('設定を初期化')
            .setStyle(ButtonStyle.Danger);

        const textChannelRow = new ActionRowBuilder().addComponents(textSelectMenu);
        
        // ★★★★★ 修正点 ★★★★★
        // "ActionRowRowBuilder" のタイプミスを修正
        const voiceChannelRow = new ActionRowBuilder().addComponents(voiceSelectMenu);
        
        const buttonRow = new ActionRowBuilder().addComponents(saveButton, resetButton);

        return [textChannelRow, voiceChannelRow, buttonRow];
    }

    async handleSelect(interaction) {
        if (interaction.customId === 'text-channel-select') {
            this.notificationChannelId = interaction.values[0];
        } else if (interaction.customId === 'voice-channel-select') {
            this.voiceChannelIds = interaction.values;
        }
        await interaction.deferUpdate();
    }

    async handleButtonClick(interaction) {
        const bot = interaction.client;
        const guildId = interaction.guild.id;

        if (interaction.customId === 'save-settings') {
            if (this.notificationChannelId && this.voiceChannelIds.length > 0) {
                const settingsData = {
                    notification_channel_id: this.notificationChannelId,
                    voice_channel_ids: this.voiceChannelIds,
                };
                bot.settings.set(guildId, settingsData);
                saveSettings(Object.fromEntries(bot.settings));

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
                return true;
            } else {
                await interaction.reply({
                    content: "❌ 通知先チャンネルと、監視対象のボイスチャンネルを両方選択してください。",
                    ephemeral: true
                });
                return false;
            }
        }
        
        if (interaction.customId === 'reset-settings') {
            bot.settings.delete(guildId);
            saveSettings(Object.fromEntries(bot.settings));

            const embed = new EmbedBuilder()
                .setTitle("✅ 設定を初期化しました")
                .setDescription("このサーバーの通知設定がリセットされました。")
                .setColor('Green');

            await interaction.update({ embeds: [embed], components: [] });
            return true;
        }
        
        return false;
    }
}

module.exports = { SettingsView };
