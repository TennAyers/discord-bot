const {
    ActionRowBuilder,
    ChannelSelectMenuBuilder,
    ChannelType,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');

/**
 * サーバー設定（通話通知先CH・監視VC・みんレポ専用CH）用のEmbedを作成する
 */
function createSettingsEmbed(currentSettings) {
    const notifText = currentSettings?.notification_channel_id
        ? `<#${currentSettings.notification_channel_id}>`
        : '未設定';
    const vcIds = currentSettings?.voice_channel_ids || [];
    const vcText = vcIds.length > 0
        ? vcIds.map(id => `<#${id}>`).join(', ')
        : '未設定';
    const minrepoText = currentSettings?.minrepo_channel_id
        ? `<#${currentSettings.minrepo_channel_id}>`
        : '未設定（どのチャンネルでも利用可）';

    return new EmbedBuilder()
        .setTitle('⚙️ サーバー設定（DB永続化対応）')
        .setColor(0x5865f2)
        .setDescription('下のプルダウンからチャンネルを選択し、「設定を保存」を押してください。設定はデータベースに保存されます。')
        .addFields(
            { name: '📢 通話開始通知テキストチャンネル', value: notifText, inline: false },
            { name: '🔊 監視するボイスチャンネル', value: vcText, inline: false },
            { name: '🎰 みんレポ専用チャンネル', value: minrepoText, inline: false }
        );
}

/**
 * チャンネル選択メニュー＋保存ボタンを生成する（Discord標準のChannelSelectMenuを使用し25件上限を回避）
 */
function createSettingsComponents(currentSettings) {
    const textSelect = new ChannelSelectMenuBuilder()
        .setCustomId('settings_notif_channel')
        .setPlaceholder('通話開始通知を送るテキストチャンネルを選択...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(0)
        .setMaxValues(1);
    if (currentSettings?.notification_channel_id) {
        textSelect.setDefaultChannels(currentSettings.notification_channel_id);
    }

    const voiceSelect = new ChannelSelectMenuBuilder()
        .setCustomId('settings_voice_channels')
        .setPlaceholder('監視するボイスチャンネルを選択（複数可）...')
        .setChannelTypes(ChannelType.GuildVoice)
        .setMinValues(0)
        .setMaxValues(25);
    if (currentSettings?.voice_channel_ids?.length > 0) {
        voiceSelect.setDefaultChannels(...currentSettings.voice_channel_ids.slice(0, 25));
    }

    const minrepoSelect = new ChannelSelectMenuBuilder()
        .setCustomId('settings_minrepo_channel')
        .setPlaceholder('みんレポ登録・検索の専用チャンネルを選択...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(0)
        .setMaxValues(1);
    if (currentSettings?.minrepo_channel_id) {
        minrepoSelect.setDefaultChannels(currentSettings.minrepo_channel_id);
    }

    const saveButton = new ButtonBuilder()
        .setCustomId('settings_save')
        .setLabel('💾 設定を保存')
        .setStyle(ButtonStyle.Success);

    const clearMinrepoButton = new ButtonBuilder()
        .setCustomId('settings_clear_minrepo')
        .setLabel('みんレポ専用CH制限を解除')
        .setStyle(ButtonStyle.Secondary);

    return [
        new ActionRowBuilder().addComponents(textSelect),
        new ActionRowBuilder().addComponents(voiceSelect),
        new ActionRowBuilder().addComponents(minrepoSelect),
        new ActionRowBuilder().addComponents(saveButton, clearMinrepoButton)
    ];
}

module.exports = {
    createSettingsEmbed,
    createSettingsComponents
};
