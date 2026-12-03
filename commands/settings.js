const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    MessageFlags
} = require('discord.js');
const { createSettingsEmbed, createSettingsComponents } = require('../components/settingsView');
const db = require('../db');

// 編集途中の設定を一時保持するマップ（`${guildId}:${userId}` -> { data, expiresAt }）
const draftSettings = new Map();
const DRAFT_TTL_MS = 1000 * 60 * 15; // 15分

function cleanupExpiredDrafts() {
    const now = Date.now();
    for (const [key, entry] of draftSettings.entries()) {
        if (now > entry.expiresAt) {
            draftSettings.delete(key);
        }
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知とみんレポ専用チャンネルの設定を行います。（管理者のみ）')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: '❌ このコマンドはサーバー内の管理者のみ実行できます。', flags: MessageFlags.Ephemeral });
        }

        cleanupExpiredDrafts();
        const guildId = interaction.guild.id;
        const draftKey = `${guildId}:${interaction.user.id}`;
        const current = (await db.getGuildSettings(guildId)) || {
            notification_channel_id: null,
            voice_channel_ids: [],
            minrepo_channel_id: null
        };

        draftSettings.set(draftKey, {
            data: {
                notification_channel_id: current.notification_channel_id,
                voice_channel_ids: [...(current.voice_channel_ids || [])],
                minrepo_channel_id: current.minrepo_channel_id
            },
            expiresAt: Date.now() + DRAFT_TTL_MS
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

        // 管理者権限およびギルド内実行を必ず再検証
        if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            await interaction.reply({ content: '❌ この操作はサーバー管理者のみ実行できます。', flags: MessageFlags.Ephemeral });
            return true;
        }

        cleanupExpiredDrafts();
        const guildId = interaction.guild.id;
        const draftKey = `${guildId}:${interaction.user.id}`;
        let entry = draftSettings.get(draftKey);

        if (!entry) {
            const current = await db.getGuildSettings(guildId);
            entry = {
                data: {
                    notification_channel_id: current?.notification_channel_id || null,
                    voice_channel_ids: [...(current?.voice_channel_ids || [])],
                    minrepo_channel_id: current?.minrepo_channel_id || null
                },
                expiresAt: Date.now() + DRAFT_TTL_MS
            };
            draftSettings.set(draftKey, entry);
        } else {
            entry.expiresAt = Date.now() + DRAFT_TTL_MS;
        }

        const draft = entry.data;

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
            draftSettings.delete(draftKey);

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
