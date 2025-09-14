<<<<<<< HEAD
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { SettingsView } = require('../components/settingsView');
const { saveSettings } = require('../settings');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('settings')
        .setDescription('通話開始通知の設定を行います。')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        const client = interaction.client;
        const guild = interaction.guild;
        const guildId = guild.id;

        const currentSettings = client.settings[guildId] || {};
        const settingsView = new SettingsView(guild, currentSettings);

        const message = await interaction.reply({
            content: "通話開始通知の設定を行います。\n現在の設定が表示されています。",
            components: await settingsView.createComponents(),
            ephemeral: true,
            fetchReply: true
        });

        const filter = i => i.user.id === interaction.user.id;
        const collector = message.createMessageComponentCollector({ filter, time: 120000 }); // 2分間待つ

        let selectedTextChannelId = currentSettings.notification_channel_id || null;
        let selectedVoiceChannelIds = currentSettings.voice_channel_ids || [];

        collector.on('collect', async i => {
            
            if (i.customId === 'text-channel-select') {
                selectedTextChannelId = i.values[0];
                // 選択を反映させるためにUIを更新
                const updatedView = new SettingsView(guild, { notification_channel_id: selectedTextChannelId, voice_channel_ids: selectedVoiceChannelIds });
                await i.update({ components: await updatedView.createComponents() });

            } else if (i.customId === 'voice-channel-select') {
                selectedVoiceChannelIds = i.values;
                const updatedView = new SettingsView(guild, { notification_channel_id: selectedTextChannelId, voice_channel_ids: selectedVoiceChannelIds });
                await i.update({ components: await updatedView.createComponents() });
                
            } else if (i.customId === 'save-settings') {
                if (!selectedTextChannelId || selectedVoiceChannelIds.length === 0) {
                     await i.reply({ content: '⚠️ テキストチャンネルと、監視するボイスチャンネルを最低1つは選択してください。', ephemeral: true});
                    return;
=======
// ↓ MessageFlags を discord.js からインポートする
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, InteractionType, MessageFlags } = require('discord.js');
const { RankRoleView, TierSelectView } = require('../components/rankRoleView');
const { RANK_CATEGORIES, RANK_ROLES } = require('../utils/constants');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rank')
        .setDescription('自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    async execute(interaction, client) {
        if (interaction.type === InteractionType.MessageComponent) {
            const member = interaction.member;
            const guild = interaction.guild;
            if (interaction.customId.startsWith('rank_category_')) {
                const rankCategory = interaction.customId.split('_').pop();
                const view = new TierSelectView(rankCategory);
                
                // ▼▼▼ ephemeral の書き方を修正 ▼▼▼
                await interaction.reply({ 
                    content: "下のプルダウンから詳細なランクを選択してください。", 
                    components: [view], 
                    flags: MessageFlags.Ephemeral // ephemeral: true から変更
                });
                // ▲▲▲ ここまで ▲▲▲

            } else if (interaction.customId === 'tier_select') {
                await interaction.deferReply({ ephemeral: true });
                const selectedRoleName = interaction.values[0];
                const rolesToRemove = member.roles.cache.filter(role => RANK_ROLES.hasOwnProperty(role.name));
                if (rolesToRemove.size > 0) {
                    try {
                        await member.roles.remove(rolesToRemove, '新しいランクに変更するため');
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにあなたのロールを変更する権限がありません。", ephemeral: true });
                    }
                }
                let roleToAdd = guild.roles.cache.find(role => role.name === selectedRoleName);
                if (!roleToAdd) {
                    try {
                        roleToAdd = await guild.roles.create({ name: selectedRoleName, permissions: [], mentionable: true });
                    } catch (e) {
                        return interaction.followUp({ content: "❌ BOTにロールを作成する権限がありません。", ephemeral: true });
                    }
                }
                try {
                    await member.roles.add(roleToAdd, 'ランク設定コマンドによる付与');
                    await interaction.followUp({ content: `✅ あなたのランクを「${selectedRoleName}」に設定しました！`, ephemeral: true });
                } catch (e) {
                    await interaction.followUp({ content: "❌ BOTにあなたへロールを付与する権限がありません。", ephemeral: true });
>>>>>>> 380b325019f3fe37fe919be09bb6a7b92e586e48
                }

                client.settings[guildId] = {
                    notification_channel_id: selectedTextChannelId,
                    voice_channel_ids: selectedVoiceChannelIds,
                };

                saveSettings(client.settings);
                await i.update({ content: '✅ 設定を保存しました！', components: [] });
                collector.stop();
            }
        });

        collector.on('end', (collected, reason) => {
            if (reason === 'time') {
                interaction.editReply({ content: '🕒 タイムアウトしました。設定を続ける場合は、もう一度コマンドを実行してください。', components: [] });
            }
        });
    },
};

