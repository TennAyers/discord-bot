/**
 * 現存する6号機ジャグラー全種・ハナハナ全種（BT機含む）・主要スマスロ/ノーマル機の
 * スペック・小役払出・設定段階・表記ゆれ正規化辞書
 */

// 文字列の正規化（全角→半角、大文字→小文字、記号・スペース除去）
function normalizeText(str) {
    if (!str) return '';
    return String(str)
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[！!？?・･～〜~\-ー―‐―()（）「」『』【】[\]\s　]/g, '')
        .replace(/ⅴ/g, '5')
        .replace(/ⅳ/g, '4')
        .replace(/ⅲ/g, '3')
        .replace(/ⅱ/g, '2')
        .replace(/ⅰ/g, '1')
        .replace(/iii/g, '3')
        .replace(/ii/g, '2');
}

// ---------------- ジャグラーシリーズ（昇順・全8機種） ----------------
// 共通: ぶどう8枚 / ベル14枚 / ピエロ10枚 / リプレイ 1/7.298 / 6段階設定
// チェリー（取れる分の確率と払出）・ベル/ピエロ確率・ぶどう確率は kenslo65536.com の逆算ページの値に合わせた
const JUGGLER_MACHINES = [
    {
        id: 'im_juggler_ex',
        name: 'アイムジャグラーEX',
        series: 'juggler',
        aliases: ['アイム', 'sアイム', 'sアイムジャグラー', 'アイムジャグラー', 'ネオアイム', 'ネオアイムジャグラー', 'ネオアイムジャグラーex', '6号機アイム'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 252, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 35.6, bell: 14, bellProb: 1092.27, pierrot: 10, pierrotProb: 1092.27 },
        specs: {
            '1': { bb: 273.1, rb: 439.8, combined: 168.5, mainSmall: 6.02, rate: 97.0 },
            '2': { bb: 269.7, rb: 399.6, combined: 161.0, mainSmall: 6.02, rate: 98.0 },
            '3': { bb: 269.7, rb: 331.0, combined: 148.6, mainSmall: 6.02, rate: 99.5 },
            '4': { bb: 259.0, rb: 315.1, combined: 142.2, mainSmall: 6.02, rate: 101.1 },
            '5': { bb: 259.0, rb: 255.0, combined: 128.5, mainSmall: 6.02, rate: 103.3 },
            '6': { bb: 255.0, rb: 255.0, combined: 127.5, mainSmall: 5.78, rate: 105.5 }
        }
    },
    {
        id: 'ultra_miracle_juggler',
        name: 'ウルトラミラクルジャグラー',
        series: 'juggler',
        aliases: ['ウルトラミラクル', 'ウルミラ', 'ミラクルジャグラー', 'sウルトラミラクルジャグラー'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 35.027, bell: 14, bellProb: 1024, pierrot: 10, pierrotProb: 1024 },
        specs: {
            '1': { bb: 267.5, rb: 425.6, combined: 164.3, mainSmall: 5.93, rate: 97.0 },
            '2': { bb: 261.1, rb: 402.1, combined: 158.3, mainSmall: 5.93, rate: 98.1 },
            '3': { bb: 256.0, rb: 350.5, combined: 147.9, mainSmall: 5.93, rate: 99.8 },
            '4': { bb: 242.7, rb: 322.8, combined: 138.6, mainSmall: 5.93, rate: 102.1 },
            '5': { bb: 233.2, rb: 297.9, combined: 130.8, mainSmall: 5.87, rate: 104.5 },
            '6': { bb: 216.3, rb: 277.7, combined: 121.6, mainSmall: 5.81, rate: 108.1 }
        }
    },
    {
        id: 'gogo_juggler_3',
        name: 'ゴーゴージャグラー3',
        series: 'juggler',
        aliases: ['ゴージャグ', 'ゴージャグ3', 'ゴーゴージャグラー', 'sゴーゴージャグラー3', 'gogoジャグラー3'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 33.539, bell: 14, bellProb: 1092.27, pierrot: 10, pierrotProb: 1092.27 },
        specs: {
            '1': { bb: 259.0, rb: 354.2, combined: 149.6, mainSmall: 6.25, rate: 97.2 },
            '2': { bb: 258.0, rb: 332.7, combined: 145.3, mainSmall: 6.20, rate: 98.2 },
            '3': { bb: 257.0, rb: 306.2, combined: 139.7, mainSmall: 6.15, rate: 99.4 },
            '4': { bb: 254.0, rb: 268.6, combined: 130.5, mainSmall: 6.07, rate: 101.6 },
            '5': { bb: 247.3, rb: 247.3, combined: 123.7, mainSmall: 6.00, rate: 103.8 },
            '6': { bb: 234.9, rb: 234.9, combined: 117.4, mainSmall: 5.92, rate: 106.5 }
        }
    },
    {
        id: 'juggler_girls_ss',
        name: 'ジャグラーガールズSS',
        series: 'juggler',
        aliases: ['ガールズss', 'ジャグラーガールズ', 'sジャグラーガールズss'],
        exactAliases: ['ガールズ'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 33.335, bell: 14, bellProb: 1092.27, pierrot: 10, pierrotProb: 1092.27 },
        specs: {
            '1': { bb: 273.1, rb: 381.0, combined: 159.1, mainSmall: 6.01, rate: 97.0 },
            '2': { bb: 270.8, rb: 350.5, combined: 152.8, mainSmall: 6.01, rate: 98.3 },
            '3': { bb: 260.1, rb: 316.6, combined: 142.8, mainSmall: 6.01, rate: 100.2 },
            '4': { bb: 250.1, rb: 281.3, combined: 132.4, mainSmall: 6.01, rate: 102.6 },
            '5': { bb: 243.6, rb: 270.8, combined: 128.3, mainSmall: 5.92, rate: 104.3 },
            '6': { bb: 226.0, rb: 252.1, combined: 119.2, mainSmall: 5.89, rate: 107.5 }
        }
    },
    {
        id: 'happy_juggler_v3',
        name: 'ハッピージャグラーV III',
        series: 'juggler',
        aliases: ['ハッピー', 'ハッピージャグラー', 'ハッピージャグラーv3', 'ハッピージャグラーviii', 'sハッピージャグラーviii'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 4, replayProb: 7.298, cherryProb: 56.594, bell: 14, bellProb: 655.36, pierrot: 10, pierrotProb: 655.36 },
        specs: {
            '1': { bb: 273.1, rb: 397.2, combined: 161.8, mainSmall: 6.04, rate: 97.0 },
            '2': { bb: 270.8, rb: 362.1, combined: 154.9, mainSmall: 6.01, rate: 98.1 },
            '3': { bb: 263.2, rb: 332.7, combined: 146.9, mainSmall: 5.98, rate: 99.9 },
            '4': { bb: 254.0, rb: 300.6, combined: 137.7, mainSmall: 5.86, rate: 102.9 },
            '5': { bb: 239.2, rb: 273.1, combined: 127.5, mainSmall: 5.84, rate: 105.8 },
            '6': { bb: 226.0, rb: 256.0, combined: 120.0, mainSmall: 5.82, rate: 108.4 }
        }
    },
    {
        id: 'funky_juggler_2',
        name: 'ファンキージャグラー2',
        series: 'juggler',
        aliases: ['ファンキー', 'ファンキー2', 'ファンキージャグラー', 'sファンキージャグラー2'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 33.729, bell: 14, bellProb: 1092.27, pierrot: 10, pierrotProb: 1092.27 },
        specs: {
            '1': { bb: 266.4, rb: 439.8, combined: 165.9, mainSmall: 5.94, rate: 97.0 },
            '2': { bb: 259.0, rb: 407.1, combined: 158.3, mainSmall: 5.93, rate: 98.5 },
            '3': { bb: 256.0, rb: 366.1, combined: 150.7, mainSmall: 5.88, rate: 99.8 },
            '4': { bb: 249.2, rb: 322.8, combined: 140.6, mainSmall: 5.83, rate: 102.0 },
            '5': { bb: 240.1, rb: 299.3, combined: 133.2, mainSmall: 5.80, rate: 104.3 },
            '6': { bb: 219.9, rb: 262.1, combined: 119.6, mainSmall: 5.77, rate: 109.0 }
        }
    },
    {
        id: 'my_juggler_5',
        name: 'マイジャグラーV',
        series: 'juggler',
        aliases: ['マイジャグ', 'マイジャグ5', 'マイジャグv', 'マイジャグラー', 'マイジャグラー5', 'sマイジャグラーv'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 2, replayProb: 7.298, cherryProb: 34.62, bell: 14, bellProb: 1024, pierrot: 10, pierrotProb: 1024 },
        specs: {
            '1': { bb: 273.1, rb: 409.6, combined: 163.8, mainSmall: 5.91, rate: 97.0 },
            '2': { bb: 270.8, rb: 385.5, combined: 159.1, mainSmall: 5.87, rate: 98.0 },
            '3': { bb: 266.4, rb: 336.1, combined: 148.6, mainSmall: 5.83, rate: 99.9 },
            '4': { bb: 254.0, rb: 290.0, combined: 135.4, mainSmall: 5.80, rate: 102.8 },
            '5': { bb: 240.1, rb: 268.6, combined: 126.8, mainSmall: 5.76, rate: 105.3 },
            '6': { bb: 229.1, rb: 229.1, combined: 114.6, mainSmall: 5.67, rate: 109.4 }
        }
    },
    {
        id: 'mr_juggler',
        name: 'ミスタージャグラー',
        series: 'juggler',
        aliases: ['ミスター', 'mrジャグラー', 'sミスタージャグラー'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, cherry: 4, replayProb: 7.298, cherryProb: 37.236, bell: 14, bellProb: 655.36, pierrot: 10, pierrotProb: 655.36 },
        specs: {
            '1': { bb: 268.6, rb: 374.5, combined: 156.4, mainSmall: 6.24, rate: 97.0 },
            '2': { bb: 267.5, rb: 354.2, combined: 152.4, mainSmall: 6.18, rate: 98.2 },
            '3': { bb: 260.1, rb: 331.0, combined: 145.6, mainSmall: 6.14, rate: 99.8 },
            '4': { bb: 249.2, rb: 291.3, combined: 134.3, mainSmall: 6.10, rate: 102.3 },
            '5': { bb: 240.9, rb: 257.0, combined: 124.4, mainSmall: 6.06, rate: 104.8 },
            '6': { bb: 237.4, rb: 237.4, combined: 118.7, mainSmall: 6.02, rate: 107.3 }
        }
    }
];

// ---------------- ハナハナシリーズ（昇順・全5機種） ----------------
// 機種ごとにベル払出（10枚/9枚/8枚）、スイカ払出（6枚/10枚）、設定段階（6段階 / 5段階[1,2,3,4,V]）が異なる
const HANAHANA_MACHINES = [
    {
        id: 'king_hanahana_30',
        name: 'キングハナハナ-30',
        series: 'hanahana',
        aliases: ['キンハナ', 'キングハナハナ', 'sキングハナハナ30', 'キングハナハナ30'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 260, rb: 120, mainSmall: 9, watermelon: 6, cherry: 4, replayProb: 7.298, cherryProb: 48.01, watermelonProb: 160.23 },
        specs: {
            '1': { bb: 292.0, rb: 489.0, combined: 183.0, mainSmall: 7.15, rate: 97.0 },
            '2': { bb: 280.0, rb: 452.0, combined: 173.0, mainSmall: 7.14, rate: 99.0 },
            '3': { bb: 268.0, rb: 420.0, combined: 164.0, mainSmall: 7.14, rate: 101.0 },
            '4': { bb: 257.0, rb: 390.0, combined: 155.0, mainSmall: 7.00, rate: 103.0 },
            '5': { bb: 244.0, rb: 360.0, combined: 145.0, mainSmall: 6.95, rate: 106.0 },
            '6': { bb: 232.0, rb: 332.0, combined: 136.0, mainSmall: 6.91, rate: 110.0 }
        }
    },
    {
        id: 'star_hanahana_30',
        name: 'スターハナハナ-30',
        series: 'hanahana',
        aliases: ['スタハナ', 'スターハナハナ', 'sスターハナハナ30', 'スターハナハナ30', 'スマート沖スロスターハナハナ'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 96, mainSmall: 8, watermelon: 6, cherry: 2, replayProb: 7.298, cherryProb: 48.0, watermelonProb: 160.0 },
        specs: {
            '1': { bb: 270.0, rb: 387.0, combined: 159.0, mainSmall: 6.36, rate: 97.0 },
            '2': { bb: 262.0, rb: 354.0, combined: 151.0, mainSmall: 6.30, rate: 99.0 },
            '3': { bb: 252.0, rb: 322.0, combined: 141.0, mainSmall: 6.30, rate: 101.0 },
            '4': { bb: 240.0, rb: 293.0, combined: 132.0, mainSmall: 6.26, rate: 103.0 },
            '5': { bb: 229.0, rb: 267.0, combined: 123.0, mainSmall: 6.20, rate: 106.0 },
            '6': { bb: 218.0, rb: 242.0, combined: 114.0, mainSmall: 6.20, rate: 110.0 }
        }
    },
    {
        id: 'dragon_hanahana_senko',
        name: 'ドラゴンハナハナ〜閃光〜',
        series: 'hanahana',
        aliases: ['ドラハナ', 'ドラゴンハナハナ', 'ドラゴンハナハナ閃光', 'ドラハナ閃光', 'sドラゴンハナハナ閃光30', 'ドラゴンハナハナ閃光30'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 252, rb: 96, mainSmall: 9, watermelon: 6, cherry: 2, replayProb: 7.298, cherryProb: 48.0, watermelonProb: 160.0 },
        specs: {
            '1': { bb: 256.0, rb: 642.0, combined: 183.0, mainSmall: 7.13, rate: 97.0 },
            '2': { bb: 246.0, rb: 585.0, combined: 173.0, mainSmall: 7.09, rate: 99.0 },
            '3': { bb: 235.0, rb: 537.0, combined: 163.0, mainSmall: 7.09, rate: 101.0 },
            '4': { bb: 224.0, rb: 489.0, combined: 153.0, mainSmall: 7.02, rate: 103.0 },
            '5': { bb: 212.0, rb: 442.0, combined: 143.0, mainSmall: 6.97, rate: 106.0 },
            '6': { bb: 199.0, rb: 399.0, combined: 133.0, mainSmall: 6.97, rate: 110.0 }
        }
    },
    {
        id: 'new_king_hanahana_v',
        name: 'ニューキングハナハナV',
        series: 'hanahana',
        aliases: ['ニューキン', 'ニューキングハナハナ', 'ニューキングハナハナv', 'ニューキングハナハナv30', 'スマート沖スロニューキングハナハナv', 'ニューキンv'],
        // BT搭載5段階設定（1, 2, 3, 4, V）
        settingLevels: ['1', '2', '3', '4', 'V'],
        payouts: { bb: 312, rb: 130, mainSmall: 8, watermelon: 10, cherry: 2, replayProb: 7.298, cherryProb: 48.0, watermelonProb: 160.0 },
        specs: {
            '1': { bb: 299.3, rb: 496.5, combined: 186.7, mainSmall: 7.63, rate: 97.0 },
            '2': { bb: 291.3, rb: 471.5, combined: 180.0, mainSmall: 7.50, rate: 99.0 },
            '3': { bb: 281.3, rb: 442.8, combined: 172.0, mainSmall: 7.47, rate: 101.0 },
            '4': { bb: 268.6, rb: 409.6, combined: 162.2, mainSmall: 7.38, rate: 104.0 },
            'V': { bb: 253.0, rb: 372.4, combined: 150.7, mainSmall: 7.27, rate: 108.0 }
        }
    },
    {
        id: 'hanahana_houou_tensho',
        name: 'ハナハナホウオウ〜天翔〜',
        series: 'hanahana',
        aliases: ['ホウオウ天翔', '天翔', 'ハナハナホウオウ', 'ハナハナホウオウ天翔30', 'sハナハナホウオウ天翔30', 'sハナハナホウオウ天翔'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        payouts: { bb: 240, rb: 120, mainSmall: 10, watermelon: 6, cherry: 2, replayProb: 7.298, cherryProb: 48.0, watermelonProb: 161.0 },
        specs: {
            '1': { bb: 297.0, rb: 496.0, combined: 186.0, mainSmall: 7.50, rate: 97.0 },
            '2': { bb: 284.0, rb: 458.0, combined: 175.0, mainSmall: 7.45, rate: 99.0 },
            '3': { bb: 273.0, rb: 425.0, combined: 166.0, mainSmall: 7.40, rate: 101.0 },
            '4': { bb: 262.0, rb: 397.0, combined: 157.0, mainSmall: 7.35, rate: 103.0 },
            '5': { bb: 249.0, rb: 366.0, combined: 148.0, mainSmall: 7.30, rate: 106.0 },
            '6': { bb: 236.0, rb: 337.0, combined: 139.0, mainSmall: 7.22, rate: 109.0 }
        }
    }
];

// ---------------- その他スマスロ・技術介入機（略称正規化＆設定段階定義） ----------------
const OTHER_MACHINES = [
    {
        id: 'l_hokuto',
        name: 'スマスロ北斗の拳',
        series: 'smart',
        aliases: ['北斗の拳', 'l北斗の拳', 'スマスロ北斗', 'lスマスロ北斗の拳'],
        exactAliases: ['北斗', 'l北斗'],
        settingLevels: ['1', '2', '4', '5', '6'], // 北斗は設定3がない5段階（1,2,4,5,6）
        specs: {
            '1': { combined: 383.4, rate: 98.0 },
            '2': { combined: 370.5, rate: 98.9 },
            '4': { combined: 297.8, rate: 105.7 },
            '5': { combined: 258.7, rate: 110.0 },
            '6': { combined: 235.1, rate: 113.0 }
        }
    },
    {
        id: 'l_karakuri',
        name: 'パチスロ からくりサーカス',
        series: 'smart',
        aliases: ['からくり', 'からくりサーカス', 'lからくり', 'lからくりサーカス', 'スマスロからくり'],
        settingLevels: ['1', '2', '4', '5', '6'], // 設定3なし5段階
        specs: {
            '1': { combined: 564.0, rate: 97.5 },
            '2': { combined: 547.0, rate: 98.7 },
            '4': { combined: 472.0, rate: 105.6 },
            '5': { combined: 453.0, rate: 111.4 },
            '6': { combined: 440.0, rate: 114.9 }
        }
    },
    {
        id: 'l_vvv',
        name: 'パチスロ 革命機ヴァルヴレイヴ',
        series: 'smart',
        aliases: ['ヴヴヴ', 'vvv', 'ヴァルヴレイヴ', '革命機ヴァルヴレイヴ', 'lヴァルヴレイヴ'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 519.0, rate: 97.3 },
            '2': { combined: 513.0, rate: 98.3 },
            '3': { combined: 505.0, rate: 100.8 },
            '4': { combined: 493.0, rate: 103.2 },
            '5': { combined: 486.0, rate: 107.9 },
            '6': { combined: 477.0, rate: 114.9 }
        }
    },
    {
        id: 'l_monkey_turn_5',
        name: 'スマスロ モンキーターンV',
        series: 'smart',
        aliases: ['モンキー', 'モンキーターン', 'モンキーターン5', 'モンキーv', 'lモンキーターンv'],
        settingLevels: ['1', '2', '4', '5', '6'], // 設定3なし5段階
        specs: {
            '1': { combined: 299.8, rate: 97.9 },
            '2': { combined: 295.5, rate: 98.9 },
            '4': { combined: 258.5, rate: 104.5 },
            '5': { combined: 235.7, rate: 110.2 },
            '6': { combined: 222.9, rate: 114.9 }
        }
    },
    {
        id: 'l_god_eater',
        name: 'スマスロ ゴッドイーター リザレクション',
        series: 'smart',
        aliases: ['ゴッドイーター', 'lゴッドイーター', 'ゴッドイーターリザレクション'],
        exactAliases: ['ge'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 351.9, rate: 97.9 },
            '2': { combined: 344.8, rate: 98.9 },
            '3': { combined: 334.4, rate: 101.2 },
            '4': { combined: 315.4, rate: 105.6 },
            '5': { combined: 300.6, rate: 110.0 },
            '6': { combined: 290.3, rate: 114.9 }
        }
    },
    {
        id: 'l_kaguya',
        name: 'パチスロ かぐや様は告らせたい',
        series: 'smart',
        aliases: ['かぐや', 'かぐや様', 'lかぐや様', 'かぐや様は告らせたい'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 355.0, rate: 97.7 },
            '2': { combined: 347.0, rate: 98.8 },
            '3': { combined: 341.0, rate: 101.1 },
            '4': { combined: 332.0, rate: 105.8 },
            '5': { combined: 325.0, rate: 110.8 },
            '6': { combined: 318.0, rate: 114.9 }
        }
    },
    {
        id: 'l_tokyo_ghoul',
        name: 'L 東京喰種',
        series: 'smart',
        aliases: ['東京喰種', 'グール', 'トーキョーグール', 'l東京喰種', 'スマスロ東京喰種'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 394.4, rate: 97.5 },
            '2': { combined: 380.5, rate: 99.0 },
            '3': { combined: 358.1, rate: 101.6 },
            '4': { combined: 326.0, rate: 105.6 },
            '5': { combined: 291.7, rate: 110.3 },
            '6': { combined: 261.3, rate: 114.9 }
        }
    },
    {
        id: 'l_mh_rise',
        name: 'スマスロ モンスターハンターライズ',
        series: 'smart',
        aliases: ['モンハンライズ', 'mhライズ', 'lモンハンライズ', 'モンスターハンターライズ'],
        exactAliases: ['モンハン'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 309.5, rate: 97.9 },
            '2': { combined: 302.1, rate: 98.8 },
            '3': { combined: 288.4, rate: 100.8 },
            '4': { combined: 263.3, rate: 105.3 },
            '5': { combined: 243.5, rate: 110.1 },
            '6': { combined: 230.8, rate: 114.3 }
        }
    },
    {
        id: 'l_toloveru',
        name: 'L ToLOVEるダークネス',
        series: 'smart',
        aliases: ['トラブル', 'toloveる', 'lトラブル', 'to loveる', 'トラブルダークネス'],
        settingLevels: ['2', '3', '4', '5', '6'], // 設定1なし5段階
        specs: {
            '2': { combined: 353.3, rate: 97.8 },
            '3': { combined: 344.2, rate: 99.6 },
            '4': { combined: 324.2, rate: 104.3 },
            '5': { combined: 306.8, rate: 108.1 },
            '6': { combined: 294.7, rate: 110.5 }
        }
    },
    {
        id: 'l_sengoku_otome_4',
        name: 'L戦国乙女4 戦乱に閃く炯眼の軍師',
        series: 'smart',
        aliases: ['乙女4', '戦国乙女', '戦国乙女4', 'l戦国乙女4'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 272.7, rate: 98.2 },
            '2': { combined: 267.9, rate: 99.1 },
            '3': { combined: 253.6, rate: 101.6 },
            '4': { combined: 234.9, rate: 105.5 },
            '5': { combined: 218.2, rate: 109.6 },
            '6': { combined: 202.2, rate: 113.0 }
        }
    },
    {
        id: 'l_bancho_4',
        name: '押忍！番長4',
        series: 'smart',
        aliases: ['番長4', '押忍番長4', 'l番長4'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 259.5, rate: 97.8 },
            '2': { combined: 252.9, rate: 98.9 },
            '3': { combined: 243.4, rate: 101.0 },
            '4': { combined: 231.0, rate: 106.0 },
            '5': { combined: 224.2, rate: 110.0 },
            '6': { combined: 221.1, rate: 113.1 }
        }
    },
    {
        id: 'l_bofuri',
        name: 'スマスロ 痛いのは嫌なので防御力に極振りしたいと思います。',
        series: 'smart',
        aliases: ['防振り', 'ぼうふり', 'l防振り', 'スマスロ防振り'],
        settingLevels: ['1', '2', '3', '4', '5', '6'],
        specs: {
            '1': { combined: 319.0, rate: 97.7 },
            '2': { combined: 309.4, rate: 98.9 },
            '3': { combined: 294.7, rate: 101.1 },
            '4': { combined: 274.2, rate: 105.5 },
            '5': { combined: 258.5, rate: 109.6 },
            '6': { combined: 245.9, rate: 112.1 }
        }
    },
    {
        id: 'shin_hanabi',
        name: '新ハナビ',
        series: 'normal',
        aliases: ['新花火', 's新ハナビ'],
        exactAliases: ['ハナビ'],
        settingLevels: ['1', '2', '5', '6'], // 4段階設定（1,2,5,6）
        specs: {
            '1': { bb: 297.9, rb: 356.2, combined: 162.2, rate: 102.0 },
            '2': { bb: 292.6, rb: 318.1, combined: 152.4, rate: 104.0 },
            '5': { bb: 282.5, rb: 286.2, combined: 142.2, rate: 106.5 },
            '6': { bb: 273.1, rb: 264.3, combined: 134.3, rate: 108.5 }
        }
    },
    {
        id: 'versus_rexse',
        name: 'バーサスリヴァイズ',
        series: 'normal',
        aliases: ['バーサス', 'バーサスR', 'sバーサスリヴァイズ'],
        settingLevels: ['1', '2', '5', '6'], // 4段階設定（1,2,5,6）
        specs: {
            '1': { bb: 292.6, rb: 374.5, combined: 164.3, rate: 102.0 },
            '2': { bb: 287.4, rb: 334.4, combined: 154.6, rate: 104.0 },
            '5': { bb: 277.7, rb: 297.9, combined: 143.7, rate: 106.5 },
            '6': { bb: 264.3, rb: 270.8, combined: 133.7, rate: 108.5 }
        }
    },
    {
        id: 'disc_up_2',
        name: 'パチスロ ディスクアップ2',
        series: 'normal',
        aliases: ['ディスク2', 'ディスクアップ2', 'sディスクアップ2'],
        exactAliases: ['ディスクアップ'],
        settingLevels: ['1', '2', '5', '6'], // 4段階設定（1,2,5,6）
        specs: {
            '1': { bb: 287.4, rb: 496.5, combined: 182.0, rate: 103.0 },
            '2': { bb: 284.9, rb: 461.5, combined: 176.2, rate: 104.2 },
            '5': { bb: 276.5, rb: 394.8, combined: 162.6, rate: 106.8 },
            '6': { bb: 273.1, rb: 334.4, combined: 150.3, rate: 108.6 }
        }
    }
];

const ALL_MACHINES = [...JUGGLER_MACHINES, ...HANAHANA_MACHINES, ...OTHER_MACHINES];

/**
 * 生の機種名またはユーザー入力（略称可）から該当する機種スペックを検索する
 * 誤爆防止のため、短い汎用エイリアス（exactAliases）は完全一致専用とし、部分一致は3文字以上の候補に限定する
 */
function findMachineSpec(rawName) {
    if (!rawName) return null;
    const norm = normalizeText(rawName);
    if (!norm) return null;

    // 1. ID・正式名称・aliases・exactAliases の完全一致
    for (const m of ALL_MACHINES) {
        if (m.id === rawName || normalizeText(m.name) === norm) return m;
        if (m.aliases && m.aliases.some(a => normalizeText(a) === norm)) return m;
        if (m.exactAliases && m.exactAliases.some(a => normalizeText(a) === norm)) return m;
    }

    // 2. 部分一致（入力文字列が3文字以上の正式名・aliasを含む場合を最優先）
    let bestMatch = null;
    let bestScore = 0;
    for (const m of ALL_MACHINES) {
        const candidates = [m.name, ...(m.aliases || [])].map(normalizeText).filter(c => c.length >= 3);
        for (const c of candidates) {
            if (norm.includes(c)) {
                if (c.length > bestScore) {
                    bestScore = c.length;
                    bestMatch = m;
                }
            }
        }
    }
    if (bestMatch) return bestMatch;

    // 3. ユーザーが正式名の一部を入力した場合（4文字以上かつ逆包含）
    if (norm.length >= 4) {
        for (const m of ALL_MACHINES) {
            const candidates = [m.name, ...(m.aliases || [])].map(normalizeText);
            if (candidates.some(c => c.includes(norm))) {
                return m;
            }
        }
    }
    return null;
}

/**
 * 2つの機種名（ユーザー検索クエリとみんレポ記載名）が同じ機種か判定する
 */
function isMachineMatch(query, targetMachineName) {
    if (!query || query === 'all') return true;
    const qSpec = findMachineSpec(query);
    const tSpec = findMachineSpec(targetMachineName);

    if (qSpec && tSpec) {
        return qSpec.id === tSpec.id;
    }

    const nq = normalizeText(query);
    const nt = normalizeText(targetMachineName);
    if (!nq || !nt) return false;

    if (nt.includes(nq) || nq.includes(nt)) return true;

    // クエリがマスターに一致する場合、その正式名やエイリアスで部分一致もチェック
    if (qSpec) {
        const terms = [qSpec.name, ...(qSpec.aliases || [])].map(normalizeText);
        return terms.some(term => term.length >= 3 && (nt.includes(term) || term.includes(nt)));
    }
    return false;
}

/**
 * プルダウン表示用（シリーズ別昇順）の一覧を返す
 */
function getDropdownMachines() {
    const sortJp = (a, b) => a.name.localeCompare(b.name, 'ja');
    return {
        juggler: [...JUGGLER_MACHINES].sort(sortJp),
        hanahana: [...HANAHANA_MACHINES].sort(sortJp),
        smart: OTHER_MACHINES.filter(m => m.series === 'smart').sort(sortJp),
        normal: OTHER_MACHINES.filter(m => m.series !== 'smart').sort(sortJp)
    };
}

module.exports = {
    normalizeText,
    JUGGLER_MACHINES,
    HANAHANA_MACHINES,
    OTHER_MACHINES,
    ALL_MACHINES,
    findMachineSpec,
    isMachineMatch,
    getDropdownMachines
};
