const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    EmbedBuilder
} = require('discord.js');
const { getDropdownMachines } = require('../data/machines');

/**
 * 専用チャンネルに常設する操作パネルを生成する
 */
function createMinrepoPanelMessage() {
    const appUrl = process.env.APP_URL || '';

    const embed = new EmbedBuilder()
        .setTitle('🎰 みんレポ へこみ台解析＆設定判別パネル')
        .setColor(0xff4655)
        .setDescription(
            'ユーザーごとによく行くホールを登録し、**前日のへこみ台・連日へこみ台**を解析できます。\n' +
            'ジャグラーのぶどう逆算、ハナハナのベル3パターン逆算、機種別設定段階に応じた設定判別に対応しています。\n\n' +
            '• **🏠 ホール登録**: 店舗名とみんレポURLをマイホールに追加\n' +
            '• **📋 マイホール一覧**: 登録済みホールの確認・削除\n' +
            '• **📉 前日へこみ検索 / 🔥 連日へこみ検索**: 機種を選んで即座に解析\n' +
            '• スラッシュコマンド `/minrepo` でも同じ操作が可能です。'
        );

    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('minrepo_open_add_modal')
            .setLabel('🏠 ホール登録')
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('minrepo_list_halls')
            .setLabel('📋 マイホール一覧')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('minrepo_start_search_yesterday')
            .setLabel('📉 前日へこみ検索')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId('minrepo_start_search_consecutive')
            .setLabel('🔥 連日へこみ検索')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('minrepo_fetch_yesterday_now')
            .setLabel('⚡ 前日データを今すぐ取得')
            .setStyle(ButtonStyle.Secondary)
    );

    const components = [row1];

    if (appUrl && /^https?:\/\//.test(appUrl)) {
        const row2 = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setLabel('🌐 Web画面・フロアマップを開く')
                .setStyle(ButtonStyle.Link)
                .setURL(appUrl)
        );
        components.push(row2);
    }

    return { embeds: [embed], components };
}

/**
 * マイホール登録モーダルを生成する
 */
function createAddHallModal() {
    const modal = new ModalBuilder()
        .setCustomId('minrepo_modal_add_hall')
        .setTitle('🏠 マイホール登録');

    const nameInput = new TextInputBuilder()
        .setCustomId('hall_name')
        .setLabel('店舗名（分かりやすい名前）')
        .setPlaceholder('例: エスパス新宿歌舞伎町店')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(80);

    const urlInput = new TextInputBuilder()
        .setCustomId('minrepo_url')
        .setLabel('みんレポのホールURL（またはレポートURL）')
        .setPlaceholder('例: https://min-repo.com/tag/...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(300);

    modal.addComponents(
        new ActionRowBuilder().addComponents(nameInput),
        new ActionRowBuilder().addComponents(urlInput)
    );
    return modal;
}

/**
 * 検索ステップUI（ホール選択＋ジャグラー/ハナハナ昇順プルダウン＋スマスロ自由入力ボタン）
 */
function createSearchSetupComponents(halls, mode, selectedHallId) {
    const rows = [];

    // 1行目: マイホール選択（空配列時は空配列を返してガード）
    if (!Array.isArray(halls) || halls.length === 0) return [];
    const effectiveHallId = halls.some(h => String(h.id) === String(selectedHallId))
        ? selectedHallId
        : halls[0].id;

    const hallMenu = new StringSelectMenuBuilder()
        .setCustomId(`minrepo_select_hall_${mode}`)
        .setPlaceholder('解析するマイホールを選択...')
        .addOptions(
            halls.slice(0, 25).map(h => ({
                label: (h.hall_name || '名称未設定').slice(0, 100),
                ...(h.minrepo_url ? { description: h.minrepo_url.slice(0, 100) } : {}),
                value: String(h.id),
                default: String(h.id) === String(effectiveHallId)
            }))
        );
    rows.push(new ActionRowBuilder().addComponents(hallMenu));

    // 2行目: ジャグラー・ハナハナ シリーズ別昇順プルダウン（全機種含む）
    const { juggler, hanahana } = getDropdownMachines();
    const machineOptions = [
        { label: '【全機種】すべての機種から抽出', value: 'all' },
        ...juggler.map(m => ({ label: `[ジャグラー] ${m.name}`.slice(0, 100), value: m.id })),
        ...hanahana.map(m => ({ label: `[ハナハナ] ${m.name}`.slice(0, 100), value: m.id }))
    ];

    const machineMenu = new StringSelectMenuBuilder()
        .setCustomId(`minrepo_select_machine_${mode}_${effectiveHallId}`)
        .setPlaceholder('機種を選択（ジャグラー・ハナハナ昇順 / 全機種）...')
        .addOptions(machineOptions.slice(0, 25));
    rows.push(new ActionRowBuilder().addComponents(machineMenu));

    // 3行目: スマスロ・その他の機種プルダウン（25 件まで）
    const { smart, normal } = getDropdownMachines();
    const otherOptions = [
        ...smart.map(m => ({ label: `[スマスロ] ${m.name}`.slice(0, 100), value: m.id })),
        ...normal.map(m => ({ label: `[その他] ${m.name}`.slice(0, 100), value: m.id }))
    ].slice(0, 25);
    if (otherOptions.length) {
        rows.push(new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId(`minrepo_select_other_${mode}_${effectiveHallId}`)
                .setPlaceholder('スマスロ・その他の機種を選択...')
                .addOptions(otherOptions)
        ));
    }

    // 4行目: スマスロ自由入力・詳細条件モーダルを開くボタン
    const customBtn = new ButtonBuilder()
        .setCustomId(`minrepo_open_custom_search_${mode}_${effectiveHallId}`)
        .setLabel('⌨️ 機種名・詳細条件を入力して検索')
        .setStyle(ButtonStyle.Primary);

    rows.push(new ActionRowBuilder().addComponents(customBtn));
    return rows;
}

/**
 * スマスロ機種名（自由入力）＆詳細条件入力モーダル
 */
function createCustomSearchModal(mode, hallId) {
    const modal = new ModalBuilder()
        .setCustomId(`minrepo_modal_search_${mode}_${hallId}`)
        .setTitle(mode === 'consecutive' ? '🔥 連日へこみ詳細検索' : '📉 前日へこみ詳細検索');

    const machineInput = new TextInputBuilder()
        .setCustomId('machine_query')
        .setLabel('機種名（略称OK・空欄なら全機種）')
        .setPlaceholder('例: 北斗 / モンキー / マイジャグ / ドラハナ / からくり')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    const diffInput = new TextInputBuilder()
        .setCustomId('max_diff')
        .setLabel('差枚上限（例: -1000 は -1000枚以下、0 はマイナス全般）')
        .setValue('-1000')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    const gamesInput = new TextInputBuilder()
        .setCustomId('min_games')
        .setLabel('最低回転数（G数）')
        .setValue('1000')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    modal.addComponents(
        new ActionRowBuilder().addComponents(machineInput),
        new ActionRowBuilder().addComponents(diffInput),
        new ActionRowBuilder().addComponents(gamesInput)
    );

    if (mode === 'consecutive') {
        const daysInput = new TextInputBuilder()
            .setCustomId('days')
            .setLabel('対象日数（2〜7日）')
            .setValue('3')
            .setStyle(TextInputStyle.Short)
            .setRequired(false);
        modal.addComponents(new ActionRowBuilder().addComponents(daysInput));
    }

    return modal;
}

/**
 * 解析結果をDiscord Embed（最大10件表示）に整形する
 */
function createAnalysisResultEmbed(hallName, mode, options, result) {
    const modeLabel = mode === 'consecutive' ? `連日へこみ（直近${options.days}日）` : '前日へこみ';
    const dateRange = result.dates.length > 0
        ? (result.dates.length === 1 ? result.dates[0] : `${result.dates[result.dates.length - 1]} 〜 ${result.dates[0]}`)
        : 'データなし';

    const embed = new EmbedBuilder()
        .setTitle(`🎰 ${hallName}｜${modeLabel}`.slice(0, 256))
        .setColor(mode === 'consecutive' ? 0xe74c3c : 0x3498db)
        .setDescription(
            `📅 対象日: **${dateRange}**\n` +
            `🎯 機種: **${String(options.machineLabel || options.machineQuery || '全機種').slice(0, 80)}** / 差枚上限: **${options.maxDiff}枚以下** / 最低G数: **${options.minGames}G**\n` +
            `該当台数: **${result.totalMatched}台**`
        );

    if (result.noData) {
        embed.addFields({
            name: 'データがまだありません',
            value: '対象日のデータがまだ取り込まれていません。データは毎時自動で取り込まれます（新しく登録したホールは過去1年分がそろうまで約1日）。しばらくしてからもう一度お試しください。'
        });
        return embed;
    }

    if (result.units.length === 0) {
        embed.addFields({
            name: '該当なし',
            value: '条件に一致する台が見つかりませんでした。差枚上限や最低G数を緩めて再検索してみてください。'
        });
        return embed;
    }

    // 機種を選んだときは 10 台、全機種のときは 8 台。Embed は全体で 6000 文字までなので、超えそうなら手前で止める
    const machineChosen = options.machineQuery && options.machineQuery !== 'all';
    const displayUnits = result.units.slice(0, machineChosen ? 10 : 8);
    let usedChars = (embed.data.title || '').length + (embed.data.description || '').length + 200;
    let shown = 0;
    for (const u of displayUnits) {
        const l = u.latest;
        const bbStr = l.bbProb ? `1/${l.bbProb}` : '-';
        const rbStr = l.rbProb ? `1/${l.rbProb}` : '-';
        const combStr = l.combinedProb ? `1/${l.combinedProb}` : '-';

        const lines = [];
        if (mode === 'consecutive') {
            lines.push(`🔥 **${u.consecutiveMinusDays}日連続マイナス**｜累計: **${u.totalDiff > 0 ? '+' : ''}${u.totalDiff}枚**`);
            const daySummary = u.daily.map(d => `${d.date.slice(5)}: ${d.diff > 0 ? '+' : ''}${d.diff}枚(${d.games}G)`).join(' / ');
            lines.push(`📆 ${daySummary}`);
        } else {
            lines.push(`📉 差枚: **${l.diff > 0 ? '+' : ''}${l.diff}枚**｜G数: **${l.games}G**｜出率: **${l.payoutRate ?? '-'}%**`);
        }

        lines.push(`🎯 BB: ${l.bb ?? '-'} (${bbStr})｜RB: ${l.rb ?? '-'} (${rbStr})｜合算: **${combStr}**`);

        // 小役逆算
        if (l.grape && l.grape.prob) {
            lines.push(`🍇 ぶどう逆算: 適当 **${l.grape.label}** (約${l.grape.count}回)` +
                (l.grape.perfect?.prob ? ` / 完全 **${l.grape.perfect.label}**` : ''));
        } else if (l.hanahanaBell) {
            const hb = l.hanahanaBell;
            lines.push(
                `🔔 ベル逆算(払出${hb.bellPayout}枚/スイカ${hb.watermelonPayout}枚): ` +
                `適当 **${hb.loose.label}** / チェリー **${hb.cherry.label}** / 完全 **${hb.perfect.label}**`
            );
        }

        // 推定設定
        if (l.settingEstimation) {
            const se = l.settingEstimation;
            const bd = se.bestBreakdown || {};
            const bdParts = [];
            if (bd.bb !== undefined) bdParts.push(`BB:${bd.bb}`);
            if (bd.rb !== undefined) bdParts.push(`RB:${bd.rb}`);
            if (bd.combined !== undefined) bdParts.push(`合算:${bd.combined}`);
            if (bd.smallRole !== undefined) bdParts.push(`小役:${bd.smallRole}`);
            if (bd.rate !== undefined) bdParts.push(`出率:${bd.rate}`);
            lines.push(
                `⭐ 推定設定: **設定${se.estimatedSetting}** (${se.topProbability}% / ${se.settingLevels.length}段階) ` +
                `[スコア ${se.topScore}点: ${bdParts.join(' ')}]`
            );
        }

        const field = {
            name: `#${u.unitNumber}番台｜${u.canonicalMachineName}`.slice(0, 256),
            value: lines.join('\n').slice(0, 1024)
        };
        if (usedChars + field.name.length + field.value.length > 5800) break;
        usedChars += field.name.length + field.value.length;
        embed.addFields(field);
        shown++;
    }
    embed.setDescription(`${embed.data.description}（上位${shown}台を表示）`);

    if (process.env.APP_URL) {
        embed.setFooter({ text: `全件詳細・フロアマップはWeb画面でも確認できます` });
    }
    return embed;
}

module.exports = {
    createMinrepoPanelMessage,
    createAddHallModal,
    createSearchSetupComponents,
    createCustomSearchModal,
    createAnalysisResultEmbed
};
