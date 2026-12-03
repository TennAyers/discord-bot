const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { createSettingsEmbed, createSettingsComponents } = require('../components/settingsView');
const db = require('../db');

// 編集途中の設定を一時保持するマップ（guildId -> draft）
const draftSettings = new Map();

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知とみんレポ専用チャンネルの設定を行います。（管理者のみ）')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        const guildId = interaction.guild.id;
        const current = (await db.getGuildSettings(guildId)) || {
            notification_channel_id: null,
            voice_channel_ids: [],
            minrepo_channel_id: null
        };

        draftSettings.set(guildId, {
            notification_channel_id: current.notification_channel_id,
            voice_channel_ids: [...(current.voice_channel_ids || [])],
            minrepo_channel_id: current.minrepo_channel_id
        });

        await interaction.reply({
            embeds: [createSettingsEmbed(current)],
            components: createSettingsComponents(current),
            flags: MessageFlags.Ephemeral
        });
    },

    /**
     * 設定UIのセレクトメニュー・ボタン操作を処理する
     */
    async handleComponent(interaction) {
        const customId = interaction.customId;
        if (!customId.startsWith('settings_')) return false;

        const guildId = interaction.guild.id;
        let draft = draftSettings.get(guildId);
        if (!draft) {
            const current = await db.getGuildSettings(guildId);
            draft = {
                notification_channel_id: current?.notification_channel_id || null,
                voice_channel_ids: [...(current?.voice_channel_ids || [])],
                minrepo_channel_id: current?.minrepo_channel_id || null
            };
            draftSettings.set(guildId, draft);
        }

        if (customId === 'settings_notif_channel') {
            draft.notification_channel_id = interaction.values[0] || null;
            await interaction.update({
                embeds: [createSettingsEmbed(draft)],
                components: createSettingsComponents(draft)
            });
            return true;
        }

        if (customId === 'settings_voice_channels') {
            draft.voice_channel_ids = interaction.values;
            await interaction.update({
                embeds: [createSettingsEmbed(draft)],
                components: createSettingsComponents(draft)
            });
            return true;
        }

        if (customId === 'settings_minrepo_channel') {
            draft.minrepo_channel_id = interaction.values[0] || null;
            await interaction.update({
                embeds: [createSettingsEmbed(draft)],
                components: createSettingsComponents(draft)
            });
            return true;
        }

        if (customId === 'settings_clear_minrepo') {
            draft.minrepo_channel_id = null;
            await interaction.update({
                embeds: [createSettingsEmbed(draft)],
                components: createSettingsComponents(draft)
            });
            return true;
        }

        if (customId === 'settings_save') {
            const saved = await db.saveGuildSettings(guildId, draft);
            draftSettings.delete(guildId);

            await interaction.update({
                content: '✅ 設定をデータベースに保存しました！（Render再起動後も維持されます）',
                embeds: [createSettingsEmbed(saved)],
                components: createSettingsComponents(saved)
            });
            return true;
        }

        return false;
    }
};
