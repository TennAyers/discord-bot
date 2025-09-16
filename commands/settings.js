const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { SettingsView } = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        // ephemeralの書き方を修正済み
        await interaction.reply({
            content: "通話開始通知の設定を行います。\n通知したいチャンネルと、監視したいボイスチャンネルを選択してください。",
            components: await new SettingsView(interaction.guild).createComponents(),
            flags: MessageFlags.Ephemeral
        });
    },
};