const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    MessageFlags,
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder
} = require('discord.js');
const db = require('../db');
const { isValidMinrepoUrl } = require('../utils/urlValidator');
const { findMachineSpec, normalizeText, ALL_MACHINES } = require('../data/machines');
const { analyzeHallHekomi } = require('../services/hallAnalyzer');
const {
    createMinrepoPanelMessage,
    createAddHallModal,
    createSearchSetupComponents,
    createCustomSearchModal,
    createAnalysisResultEmbed
} = require('../components/minrepoView');

/**
 * みんレポ専用チャンネル設定がある場合、実行チャンネルをチェックする
 */
async function checkAllowedChannel(interaction) {
    if (!interaction.guild) return true;
    const settings = await db.getGuildSettings(interaction.guild.id);
    if (settings?.minrepo_channel_id && interaction.channelId !== settings.minrepo_channel_id) {
        await interaction.reply({
            content: `❌ みんレポ機能は専用チャンネル（<#${settings.minrepo_channel_id}>）で利用してください。`,
            flags: MessageFlags.Ephemeral
        });
        return false;
    }
    return true;
}

/**
 * ユーザー情報をバックグラウンドでDB同期する（3秒タイムアウト防止）
 */
function syncDiscordUserAsync(user) {
    db.upsertUser({
        discord_id: user.id,
        username: user.globalName || user.username,
        avatar: user.avatar
    }).catch(err => console.error('[syncDiscordUserAsync]', err));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('minrepo')
        .setDescription('みんレポ解析・マイホール登録・へこみ台検索を行います。')
        .addSubcommand(sub =>
            sub.setName('panel')
                .setDescription('専用チャンネルに常設の操作パネルを設置します。（管理者のみ）')
        )
        .addSubcommand(sub =>
            sub.setName('add')
                .setDescription('よく行くホール（店舗名とみんレポURL）を登録します。')
                .addStringOption(opt => opt.setName('name').setDescription('店舗名').setRequired(true).setMaxLength(80))
                .addStringOption(opt => opt.setName('url').setDescription('みんレポのホールURL').setRequired(true).setMaxLength(300))
        )
        .addSubcommand(sub =>
            sub.setName('list')
                .setDescription('登録済みのマイホール一覧を表示します。')
        )
        .addSubcommand(sub =>
            sub.setName('search')
                .setDescription('登録ホールまたはURLから前日・連日へこみ台を検索します。')
                .addStringOption(opt =>
                    opt.setName('mode')
                        .setDescription('検索モード')
                        .setRequired(true)
                        .addChoices(
                            { name: '前日へこみ台', value: 'yesterday' },
                            { name: '連日へこみ台', value: 'consecutive' }
                        )
                )
                .addStringOption(opt => opt.setName('hall').setDescription('マイホール名の一部 または みんレポURL（省略時は1件目のマイホール）').setRequired(false))
                .addStringOption(opt => opt.setName('machine').setDescription('機種名（候補から選択・略称OK、省略時は全機種）').setRequired(false).setAutocomplete(true))
                .addIntegerOption(opt => opt.setName('days').setDescription('連日検索の日数（2〜7日、デフォルト3）').setMinValue(2).setMaxValue(7).setRequired(false))
                .addIntegerOption(opt => opt.setName('max_diff').setDescription('差枚上限（デフォルト -1000、0ならマイナス全般）').setRequired(false))
                .addIntegerOption(opt => opt.setName('min_games').setDescription('最低G数（デフォルト 1000）').setMinValue(0).setRequired(false))
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        syncDiscordUserAsync(interaction.user);

        // パネル設置（管理者のみ）
        if (sub === 'panel') {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
                return interaction.reply({ content: '❌ このコマンドは管理者のみ実行できます。', flags: MessageFlags.Ephemeral });
            }
            const panelMsg = createMinrepoPanelMessage();
            await interaction.reply(panelMsg);
            return;
        }

        if (!(await checkAllowedChannel(interaction))) return;

        // マイホール登録
        if (sub === 'add') {
            const name = interaction.options.getString('name').trim();
            const url = interaction.options.getString('url').trim();
            if (!name || name.length > 80) {
                return interaction.reply({ content: '❌ 店舗名は1〜80文字で入力してください。', flags: MessageFlags.Ephemeral });
            }
            if (!isValidMinrepoUrl(url)) {
                return interaction.reply({ content: '❌ 有効なみんレポ（min-repo.com）のURLを入力してください。', flags: MessageFlags.Ephemeral });
            }
            const hall = await db.addUserHall(interaction.user.id, name, url);
            return interaction.reply({
                content: `✅ マイホールを登録しました！\n**${hall.hall_name}**\n${hall.minrepo_url}\n\n📥 数分以内にデータの取り込みを始めます（10分ほどで直近2週間分）。過去1年分は自動で少しずつ取り込み、約1日でそろいます。`,
                flags: MessageFlags.Ephemeral
            });
        }

        // マイホール一覧
        if (sub === 'list') {
            return await sendHallList(interaction);
        }

        // へこみ台検索
        if (sub === 'search') {
            const mode = interaction.options.getString('mode');
            const hallInput = interaction.options.getString('hall')?.trim() || '';
            const machineQuery = interaction.options.getString('machine')?.trim() || 'all';
            const days = interaction.options.getInteger('days') || (mode === 'consecutive' ? 3 : 1);
            const maxDiff = interaction.options.getInteger('max_diff') ?? -1000;
            const minGames = Math.max(0, interaction.options.getInteger('min_games') ?? 1000);

            let targetUrl = null;
            let hallName = '指定ホール';

            if (/^https?:\/\//i.test(hallInput)) {
                if (!isValidMinrepoUrl(hallInput)) {
                    return interaction.reply({
                        content: '❌ 有効なみんレポ（min-repo.com）のURLを指定してください。',
                        flags: MessageFlags.Ephemeral
                    });
                }
                targetUrl = hallInput;
            } else {
                const halls = await db.getUserHalls(interaction.user.id);
                if (halls.length === 0) {
                    return interaction.reply({
                        content: '❌ マイホールが登録されていません。`/minrepo add` または操作パネルの「🏠 ホール登録」から登録してください。',
                        flags: MessageFlags.Ephemeral
                    });
                }
                const matched = hallInput
                    ? halls.find(h => h.hall_name.includes(hallInput) || String(h.id) === hallInput)
                    : halls[0];
                if (!matched) {
                    return interaction.reply({ content: `❌ 「${hallInput}」に一致するマイホールが見つかりません。`, flags: MessageFlags.Ephemeral });
                }
                targetUrl = matched.minrepo_url;
                hallName = matched.hall_name;
            }

            if (!isValidMinrepoUrl(targetUrl)) {
                return interaction.reply({ content: '❌ 登録されているURLが無効です。', flags: MessageFlags.Ephemeral });
            }

            await interaction.deferReply();
            try {
                const spec = findMachineSpec(machineQuery);
                const result = await analyzeHallHekomi(targetUrl, {
                    mode,
                    days,
                    machineQuery,
                    maxDiff,
                    minGames
                });
                const embed = createAnalysisResultEmbed(hallName, mode, {
                    days,
                    machineQuery,
                    machineLabel: spec ? spec.name : (machineQuery === 'all' ? '全機種' : machineQuery),
                    maxDiff,
                    minGames
                }, result);
                await interaction.editReply({ embeds: [embed] });
            } catch (error) {
                console.error('[minrepo search error]', error);
                await interaction.editReply({ content: '❌ 解析中にエラーが発生しました。ホールURLやみんレポの稼働状況を確認してください。' });
            }
        }
    },

    /**
     * ボタン・セレクトメニュー操作のハンドラ
     */
    /**
     * /minrepo search の機種名の候補（入力に合う機種を最大 25 件）
     */
    async autocomplete(interaction) {
        const focused = interaction.options.getFocused(true);
        if (focused.name !== 'machine') return interaction.respond([]);
        // ひらがなで打ってもカタカナの機種名に当たるようにする
        const q = normalizeText(String(focused.value).replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60)));
        const tag = { juggler: 'ジャグラー', hanahana: 'ハナハナ', smart: 'スマスロ' };
        const hits = ALL_MACHINES.filter(m => !q ||
            normalizeText(m.name).includes(q) || (m.aliases || []).some(a => normalizeText(a).includes(q)));
        await interaction.respond(hits.slice(0, 25).map(m => ({
            name: `[${tag[m.series] || 'その他'}] ${m.name}`.slice(0, 100),
            value: m.id
        })));
    },

    async handleComponent(interaction) {
        const id = interaction.customId;
        if (!id.startsWith('minrepo_')) return false;

        syncDiscordUserAsync(interaction.user);

        // showModal系は3秒タイムアウト防止のためDB問い合わせなしで即座に表示
        if (id === 'minrepo_open_add_modal') {
            await interaction.showModal(createAddHallModal());
            return true;
        }

        if (id.startsWith('minrepo_open_custom_search_')) {
            const parts = id.replace('minrepo_open_custom_search_', '').split('_');
            const mode = parts[0];
            const hallId = parts[1];
            await interaction.showModal(createCustomSearchModal(mode, hallId));
            return true;
        }

        // 専用チャンネル制限チェック
        if (!(await checkAllowedChannel(interaction))) return true;

        // マイホール一覧表示
        if (id === 'minrepo_fetch_yesterday_now') {
            const last = db.getFetchRequestedAt() || 0;
            const already = Date.now() - last < 60 * 1000;
            if (!already) db.requestYesterdayFetch();
            await interaction.reply({
                content: (already ? '⏳ 少し前に依頼済みです。' : '⚡ 前日データの取得を依頼しました。') +
                    '\n1 分以内に取得が始まり、数分で取り込まれます（みんレポにまだ載っていないホールは取れません）。' +
                    '\n終わったら「📉 前日へこみ検索」で確認してください。',
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        if (id === 'minrepo_list_halls') {
            await sendHallList(interaction);
            return true;
        }

        // マイホール削除
        if (id === 'minrepo_delete_hall_select') {
            const hallId = interaction.values[0];
            const deleted = await db.deleteUserHall(hallId, interaction.user.id);
            await interaction.update({
                content: deleted ? '🗑️ 選択したマイホールを削除しました。' : '❌ 削除対象が見つかりませんでした。',
                embeds: [],
                components: []
            });
            return true;
        }

        // 検索開始（前日 / 連日）
        if (id === 'minrepo_start_search_yesterday' || id === 'minrepo_start_search_consecutive') {
            const mode = id.endsWith('consecutive') ? 'consecutive' : 'yesterday';
            const halls = await db.getUserHalls(interaction.user.id);
            if (halls.length === 0) {
                await interaction.reply({
                    content: '❌ 先に「🏠 ホール登録」からよく行くホールを登録してください。',
                    flags: MessageFlags.Ephemeral
                });
                return true;
            }
            await interaction.reply({
                content: mode === 'consecutive'
                    ? '🔥 **連日へこみ検索**：ホールと機種を選択してください（スマスロ等は下のボタンから入力）。'
                    : '📉 **前日へこみ検索**：ホールと機種を選択してください（スマスロ等は下のボタンから入力）。',
                components: createSearchSetupComponents(halls, mode, halls[0].id),
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        // ホール選択変更
        if (id.startsWith('minrepo_select_hall_')) {
            const mode = id.replace('minrepo_select_hall_', '');
            const selectedHallId = interaction.values[0];
            const halls = await db.getUserHalls(interaction.user.id);
            if (halls.length === 0) {
                await interaction.update({
                    content: '❌ 登録されているマイホールがありません。先にホールを登録してください。',
                    components: []
                });
                return true;
            }
            await interaction.update({
                components: createSearchSetupComponents(halls, mode, selectedHallId)
            });
            return true;
        }

        // 機種プルダウン選択 → 即時解析実行（先にdeferReplyしてタイムアウトを防止）
        if (id.startsWith('minrepo_select_machine_') || id.startsWith('minrepo_select_other_')) {
            const parts = id.replace(/^minrepo_select_(machine|other)_/, '').split('_');
            const mode = parts[0];
            const hallId = parts[1];
            const machineId = interaction.values[0];

            await interaction.deferReply();
            const hall = await db.getHallById(hallId, interaction.user.id);
            if (!hall || !isValidMinrepoUrl(hall.minrepo_url)) {
                await interaction.editReply({ content: '❌ ホール情報が見つからないか、URLが無効です。' });
                return true;
            }

            try {
                const spec = findMachineSpec(machineId);
                const days = mode === 'consecutive' ? 3 : 1;
                const result = await analyzeHallHekomi(hall.minrepo_url, {
                    mode,
                    days,
                    machineQuery: machineId,
                    maxDiff: -1000,
                    minGames: 1000
                });
                const embed = createAnalysisResultEmbed(hall.hall_name, mode, {
                    days,
                    machineQuery: machineId,
                    machineLabel: spec ? spec.name : '全機種',
                    maxDiff: -1000,
                    minGames: 1000
                }, result);
                await interaction.editReply({ embeds: [embed] });
            } catch (error) {
                console.error('[minrepo select_machine error]', error);
                await interaction.editReply({ content: '❌ 解析中にエラーが発生しました。時間をおいて再試行してください。' });
            }
            return true;
        }

        return false;
    },

    /**
     * モーダル送信ハンドラ
     */
    async handleModal(interaction) {
        const id = interaction.customId;
        if (!id.startsWith('minrepo_modal_')) return false;

        syncDiscordUserAsync(interaction.user);

        if (!(await checkAllowedChannel(interaction))) return true;

        // ホール登録モーダル送信
        if (id === 'minrepo_modal_add_hall') {
            const name = interaction.fields.getTextInputValue('hall_name').trim();
            const url = interaction.fields.getTextInputValue('minrepo_url').trim();

            if (!name || name.length > 80) {
                await interaction.reply({ content: '❌ 店舗名は1〜80文字で入力してください。', flags: MessageFlags.Ephemeral });
                return true;
            }
            if (!isValidMinrepoUrl(url)) {
                await interaction.reply({
                    content: '❌ 有効なみんレポ（min-repo.com）のURLを入力してください。',
                    flags: MessageFlags.Ephemeral
                });
                return true;
            }

            const hall = await db.addUserHall(interaction.user.id, name, url);
            await interaction.reply({
                content: `✅ マイホールを登録しました！（Web画面にも自動同期されます）\n**${hall.hall_name}**\n${hall.minrepo_url}\n\n📥 数分以内にデータの取り込みを始めます（10分ほどで直近2週間分）。過去1年分は自動で少しずつ取り込み、約1日でそろいます。`,
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        // 詳細検索モーダル送信
        if (id.startsWith('minrepo_modal_search_')) {
            const parts = id.replace('minrepo_modal_search_', '').split('_');
            const mode = parts[0];
            const hallId = parts[1];

            await interaction.deferReply();
            const hall = await db.getHallById(hallId, interaction.user.id);
            if (!hall || !isValidMinrepoUrl(hall.minrepo_url)) {
                await interaction.editReply({ content: '❌ ホール情報が見つからないか、URLが無効です。' });
                return true;
            }

            const machineQuery = interaction.fields.getTextInputValue('machine_query')?.trim() || 'all';
            const maxDiffRaw = interaction.fields.getTextInputValue('max_diff')?.trim();
            const minGamesRaw = interaction.fields.getTextInputValue('min_games')?.trim();
            const maxDiff = maxDiffRaw !== '' && Number.isFinite(Number(maxDiffRaw)) ? Number(maxDiffRaw) : -1000;
            const minGames = minGamesRaw !== '' && Number.isFinite(Number(minGamesRaw)) ? Math.max(0, Number(minGamesRaw)) : 1000;

            let days = 1;
            if (mode === 'consecutive') {
                const daysRaw = interaction.fields.getTextInputValue('days')?.trim();
                days = Math.min(Math.max(Number(daysRaw) || 3, 2), 7);
            }

            try {
                const spec = findMachineSpec(machineQuery);
                const result = await analyzeHallHekomi(hall.minrepo_url, {
                    mode,
                    days,
                    machineQuery,
                    maxDiff,
                    minGames
                });
                const embed = createAnalysisResultEmbed(hall.hall_name, mode, {
                    days,
                    machineQuery,
                    machineLabel: spec ? spec.name : (machineQuery === 'all' ? '全機種' : machineQuery),
                    maxDiff,
                    minGames
                }, result);
                await interaction.editReply({ embeds: [embed] });
            } catch (error) {
                console.error('[minrepo modal_search error]', error);
                await interaction.editReply({ content: '❌ 解析中にエラーが発生しました。時間をおいて再試行してください。' });
            }
            return true;
        }

        return false;
    }
};

/**
 * マイホール一覧と削除メニューを返信するヘルパー
 */
async function sendHallList(interaction) {
    const halls = await db.getUserHalls(interaction.user.id);
    if (halls.length === 0) {
        return interaction.reply({
            content: '📋 登録されているマイホールはまだありません。「🏠 ホール登録」または `/minrepo add` で追加してください。',
            flags: MessageFlags.Ephemeral
        });
    }

    // Embed descriptionの4096文字上限を超えないように件数制限＋切り詰め
    const lines = halls.slice(0, 25).map((h, i) => `**${i + 1}. ${h.hall_name}**\n${h.minrepo_url}`);
    let desc = lines.join('\n\n');
    if (desc.length > 3900) {
        desc = `${desc.slice(0, 3900)}...`;
    }
    if (halls.length > 25) {
        desc += `\n\n※他 ${halls.length - 25} 件はWeb画面で確認できます。`;
    }

    const embed = new EmbedBuilder()
        .setTitle(`📋 ${interaction.user.displayName} さんのマイホール一覧`.slice(0, 256))
        .setColor(0x2ecc71)
        .setDescription(desc);

    const deleteMenu = new StringSelectMenuBuilder()
        .setCustomId('minrepo_delete_hall_select')
        .setPlaceholder('削除したいホールがあれば選択...')
        .addOptions(
            halls.slice(0, 25).map(h => ({
                label: `🗑️ ${h.hall_name}`.slice(0, 100),
                value: String(h.id)
            }))
        );

    return interaction.reply({
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(deleteMenu)],
        flags: MessageFlags.Ephemeral
    });
}
