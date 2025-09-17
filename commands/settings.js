const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder
} = require('discord.js');
const {
    SettingsView
} = require('../components/settingsView');
const {
    loadSettings
} = require('../settings'); // settings.jsからloadSettingsをインポート

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('サーバーの各種設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(subcommand =>
            subcommand
            .setName('set')
            .setDescription('通話開始通知やVCログ通知の設定パネルを開きます。')
        )
        .addSubcommand(subcommand =>
            subcommand
            .setName('view')
            .setDescription('現在の設定内容を確認します。')
        ),

    async execute(interaction, client) {
        // サブコマンドによって処理を分岐
        if (interaction.options.getSubcommand() === 'set') {
            await interaction.reply({
                content: "通知設定を行います。下のメニューから各種設定を選択・保存してください。",
                components: await new SettingsView(interaction.guild).createComponents(),
                ephemeral: true,
            });
        } else if (interaction.options.getSubcommand() === 'view') {
            const settings = loadSettings();
            const guildSettings = settings[interaction.guild.id] || {};

            // 設定値を取得
            const notificationChannelId = guildSettings.notification_channel_id;
            const voiceChannelIds = guildSettings.voice_channel_ids || [];
            const logChannelId = guildSettings.log_channel_id; // VCログ用チャンネルID

            // IDからチャンネル名を取得
            const notificationChannel = notificationChannelId ? `<#${notificationChannelId}>` : '未設定';
            const voiceChannels = voiceChannelIds.length > 0 ? voiceChannelIds.map(id => `<#${id}>`).join('\n') : '未設定';
            const logChannel = logChannelId ? `<#${logChannelId}>` : '未設定';

            const embed = new EmbedBuilder()
                .setTitle('⚙️ 現在の通知設定')
                .setColor(0x0099ff)
                .addFields({
                    name: '📞 通話開始 通知設定',
                    value: `**通知先チャンネル:** ${notificationChannel}\n**監視対象VC:**\n ${voiceChannels}`,
                    inline: false
                }, {
                    name: '📜 管理用VCログ 設定',
                    value: `**ログ通知先チャンネル:** ${logChannel}`,
                    inline: false
                })
                .setTimestamp();

            await interaction.reply({
                embeds: [embed],
                ephemeral: true
            });
        }
    },
};