const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { saveSettings } = require('../settings');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings_reset')
        .setDescription('このサーバーの通話関連設定をすべてリセットします。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;

        if (client.settings[guildId]) {
            delete client.settings[guildId];
            saveSettings(client.settings);
            await interaction.reply({ content: '✅ このサーバーの通話関連設定をリセットしました。', ephemeral: true });
        } else {
            await interaction.reply({ content: '⚙️ このサーバーには設定がありませんでした。', ephemeral: true });
        }
    },
};