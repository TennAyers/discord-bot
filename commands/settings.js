const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    MessageFlags // MessageFlagsをインポート
} = require('discord.js');
const {
    SettingsView
} = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    // ▼▼▼ 引数の順番を (interaction, client) に修正 ▼▼▼
    async execute(interaction, client) { 
        await interaction.reply({
            content: "通話開始通知の設定を行います。",
            components: await new SettingsView(interaction.guild).createComponents(),
            // ▼▼▼ ephemeral の書き方を修正 ▼▼▼
            flags: MessageFlags.Ephemeral,
        });
    },
};