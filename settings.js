const fs = require('node:fs');
const path = require('node:path');

// プロジェクトのルートディレクトリに settings.json を作成します
const SETTINGS_FILE = path.join(__dirname, 'settings.json');

/**
 * settings.json から設定を読み込みます。
 * @returns {object} 読み込んだ設定オブジェクト。ファイルが存在しない場合は空のオブジェクト。
 */
function loadSettings() {
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const data = fs.readFileSync(SETTINGS_FILE, 'utf-8');
            // ファイルが空の場合も考慮
            return data ? JSON.parse(data) : {};
        }
        return {};
    } catch (error) {
        console.error('設定ファイルの読み込みに失敗しました:', error);
        return {};
    }
}

/**
 * 設定オブジェクトを settings.json に保存します。
 * @param {object} settings 保存する設定オブジェクト。
 */
function saveSettings(settings) {
    try {
        // 見やすいようにフォーマットして書き込みます
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 4));
    } catch (error) {
        console.error('設定ファイルの保存に失敗しました:', error);
    }
}

module.exports = {
    loadSettings,
    saveSettings
};
