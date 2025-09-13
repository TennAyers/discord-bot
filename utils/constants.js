// ランクのカテゴリを定義します。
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

// 各ランクの詳細情報。カテゴリ(category)と強さの数値(score)の両方を持たせます。
const RANK_ROLES = {
    // アイアン
    "アイアン1":   { category: "iron",      score: 100 },
    "アイアン2":   { category: "iron",      score: 200 },
    "アイアン3":   { category: "iron",      score: 300 },
    // ブロンズ
    "ブロンズ1":   { category: "bronze",    score: 400 },
    "ブロンズ2":   { category: "bronze",    score: 500 },
    "ブロンズ3":   { category: "bronze",    score: 600 },
    // シルバー
    "シルバー1":   { category: "silver",    score: 700 },
    "シルバー2":   { category: "silver",    score: 800 },
    "シルバー3":   { category: "silver",    score: 900 },
    // ゴールド
    "ゴールド1":   { category: "gold",      score: 1000 },
    "ゴールド2":   { category: "gold",      score: 1100 },
    "ゴールド3":   { category: "gold",      score: 1200 },
    // プラチナ
    "プラチナ1":   { category: "platinum",  score: 1300 },
    "プラチナ2":   { category: "platinum",  score: 1400 },
    "プラチナ3":   { category: "platinum",  score: 1500 },
    // ダイヤモンド
    "ダイヤモンド1": { category: "diamond",   score: 1600 },
    "ダイヤモンド2": { category: "diamond",   score: 1700 },
    "ダイヤモンド3": { category: "diamond",   score: 1800 },
    // アセンダント
    "アセンダント1": { category: "ascendant", score: 1900 },
    "アセンダント2": { category: "ascendant", score: 2000 },
    "アセンダント3": { category: "ascendant", score: 2100 },
    // イモータル
    "イモータル1": { category: "immortal",  score: 2200 },
    "イモータル2": { category: "immortal",  score: 2300 },
    "イモータル3": { category: "immortal",  score: 2400 },
    // レディアント
    "レディアント":  { category: "radiant",   score: 2500 },
};

// MAP_LISTは変更ありません
const MAP_LIST = {
    "アセント": "map_1.png", "スプリット": "map_2.png", "ヘイヴン": "map_3.png", "バインド": "map_4.png",
    "アイスボックス": "map_5.png", "ブリーズ": "map_6.png", "フラクチャー": "map_7.png", "パール": "map_8.png",
    "ロータス": "map_9.png", "サンセット": "map_10.avif", "アビス": "map_11.png", "カロード": "map_12.png"
};

module.exports = { RANK_ROLES, RANK_CATEGORIES, MAP_LIST };

