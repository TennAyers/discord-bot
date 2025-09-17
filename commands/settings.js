const {
    SlashCommandBuilder,
    PermissionFlagsBits
} = require('discord.js');
const {
    SettingsView
} = require('../components/settingsView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        await interaction.reply({
            content: "通話開始通知の設定を行います。",
            components: await new SettingsView(interaction.guild).createComponents(),
            ephemeral: true,
        });
    },
};