// ▼▼▼ `PermissionFlagsBits` と `MessageFlags` を discord.js から読み込むように修正 ▼▼▼
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { SettingsView } = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        // この行で PermissionFlagsBits を使っているため、上記でのインポートが必要でした
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    // 引数の順番も (interaction, client) に修正
    async execute(interaction, client) {
        await interaction.reply({
            content: "通話開始通知の設定を行います。",
            components: await new SettingsView(interaction.guild).createComponents(),
            // ephemeral の書き方も修正済み
            flags: MessageFlags.Ephemeral
        });
    },
};