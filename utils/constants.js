// ランクのカテゴリを定義します。
// キー（ironなど）はプログラム内で使い、値（"アイアン"など）はボタンの表示名として使います。
const RANK_CATEGORIES = {
    iron: "アイアン",
    bronze: "ブロンズ",
    silver: "シルバー",
    gold: "ゴールド",
    platinum: "プラチナ",
    diamond: "ダイヤモンド",
    ascendant: "アセンダント",
    immortal: "イモータル",
    radiant: "レディアント",
};

// 各ランクの詳細情報。表示名(label)、強さの数値(score)、カテゴリ(category)を全て持たせます。
// これにより、どのコマンドからでも必要な情報を取り出せるようになります。
const RANK_ROLES = {
    "アイアン1":   { label: "アイアン1",   score: 100,  category: "iron" },
    "アイアン2":   { label: "アイアン2",   score: 200,  category: "iron" },
    "アイアン3":   { label: "アイアン3",   score: 300,  category: "iron" },
    "ブロンズ1":   { label: "ブロンズ1",   score: 400,  category: "bronze" },
    "ブロンズ2":   { label: "ブロンズ2",   score: 500,  category: "bronze" },
    "ブロンズ3":   { label: "ブロンズ3",   score: 600,  category: "bronze" },
    "シルバー1":   { label: "シルバー1",   score: 700,  category: "silver" },
    "シルバー2":   { label: "シルバー2",   score: 800,  category: "silver" },
    "シルバー3":   { label: "シルバー3",   score: 900,  category: "silver" },
    "ゴールド1":   { label: "ゴールド1",   score: 1000, category: "gold" },
    "ゴールド2":   { label: "ゴールド2",   score: 1100, category: "gold" },
    "ゴールド3":   { label: "ゴールド3",   score: 1200, category: "gold" },
    "プラチナ1":   { label: "プラチナ1",   score: 1300, category: "platinum" },
    "プラチナ2":   { label: "プラチナ2",   score: 1400, category: "platinum" },
    "プラチナ3":   { label: "プラチナ3",   score: 1500, category: "platinum" },
    "ダイヤモンド1": { label: "ダイヤモンド1", score: 1600, category: "diamond" },
    "ダイヤモンド2": { label: "ダイヤモンド2", score: 1700, category: "diamond" },
    "ダイヤモンド3": { label: "ダイヤモンド3", score: 1800, category: "diamond" },
    "アセンダント1": { label: "アセンダント1", score: 1900, category: "ascendant" },
    "アセンダント2": { label: "アセンダント2", score: 2000, category: "ascendant" },
    "アセンダント3": { label: "アセンダント3", score: 2100, category: "ascendant" },
    "イモータル1": { label: "イモータル1",   score: 2200, category: "immortal" },
    "イモータル2": { label: "イモータル2",   score: 2300, category: "immortal" },
    "イモータル3": { label: "イモータル3",   score: 2400, category: "immortal" },
    "レディアント":  { label: "レディアント",  score: 2500, category: "radiant" },
};

// MAP_LISTは変更ありません
const MAP_LIST = {
    "アセント": "map_1.png", "スプリット": "map_2.png", "ヘイヴン": "map_3.png", "バインド": "map_4.png",
    "アイスボックス": "map_5.png", "ブリーズ": "map_6.png", "フラクチャー": "map_7.png", "パール": "map_8.png",
    "ロータス": "map_9.png", "サンセット": "map_10.avif", "アビス": "map_11.png", "カロード": "map_12.png"
};

module.exports = { RANK_ROLES, RANK_CATEGORIES, MAP_LIST };

