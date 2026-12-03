const {
    ActionRowBuilder,
    ChannelSelectMenuBuilder,
    ChannelType,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');

<<<<<<< HEAD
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
=======
class SettingsView {
    constructor(guild) {
        this.guild = guild;
    }

    async createComponents() {
        const components = [];
        
        // テキストチャンネル選択（通知用）
        const textChannels = this.guild.channels.cache
            .filter(ch => ch.type === 0 && ch.permissionsFor(this.guild.members.me).has('SendMessages'))
            .sort((a, b) => a.position - b.position); // position順でソート
        
        if (textChannels.size > 0) {
            const notificationSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('notification-channel-select')
                .setPlaceholder('📢 通知を送るテキストチャンネルを選択...')
                .addOptions(textChannels.map(ch => ({
                    label: `# ${ch.name}`,
                    value: ch.id,
                    description: `通話開始の通知を送信`,
                    emoji: '📢'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(notificationSelectMenu));
        }

        // テキストチャンネル選択（ログ用）
        if (textChannels.size > 0) {
            const logSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('log-channel-select')
                .setPlaceholder('📋 ログを送るテキストチャンネルを選択...')
                .addOptions(textChannels.map(ch => ({
                    label: `# ${ch.name}`,
                    value: ch.id,
                    description: `ボイスチャンネルの全アクションをログ`,
                    emoji: '📋'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(logSelectMenu));
        }

        // ボイスチャンネル選択
        const voiceChannels = this.guild.channels.cache
            .filter(ch => ch.type === 2)
            .sort((a, b) => a.position - b.position); // position順でソート
        
        if (voiceChannels.size > 0) {
            const voiceSelectMenu = new StringSelectMenuBuilder()
                .setCustomId('voice-channel-select')
                .setPlaceholder('🔊 監視するボイスチャンネルを複数選択...')
                .setMinValues(1)
                .setMaxValues(Math.min(voiceChannels.size, 25))
                .addOptions(voiceChannels.map(ch => ({
                    label: ch.name,
                    value: ch.id,
                    description: `監視対象: ${ch.members.size}人参加中`,
                    emoji: '🔊'
                })).slice(0, 25));
            
            components.push(new ActionRowBuilder().addComponents(voiceSelectMenu));
        }

        // 制御ボタン
        const controlRow = new ActionRowBuilder()
            .addComponents(
                new ButtonBuilder()
                    .setCustomId('save-settings')
                    .setLabel('設定を保存')
                    .setStyle(ButtonStyle.Success)
                    .setEmoji('💾'),
                new ButtonBuilder()
                    .setCustomId('reset-settings')
                    .setLabel('設定をリセット')
                    .setStyle(ButtonStyle.Danger)
                    .setEmoji('🔄')
            );

        components.push(controlRow);

        return components;
>>>>>>> 3fa9a2480a5674d3481b3a831d122e0884f7431d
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
