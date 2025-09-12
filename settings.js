// settings.js

const fs = require('node:fs');
const path = require('node:path');

// 設定ファイルを保存するパスを定義
const SETTINGS_PATH = path.join(__dirname, 'settings.json');

/**
 * 設定をJSONファイルに保存する関数
 * @param {object} settings - 保存する設定オブジェクト
 */
function saveSettings(settings) {
    try {
        // 同期的にファイルに書き込む
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 4));
        console.log('Settings saved successfully.');
    } catch (error) {
        console.error('Failed to save settings:', error);
    }
}

/**
 * JSONファイルから設定を読み込む関数
 * @returns {object} - 読み込んだ設定オブジェクト
 */
function loadSettings() {
    try {
        // ファイルが存在するか確認
        if (fs.existsSync(SETTINGS_PATH)) {
            const data = fs.readFileSync(SETTINGS_PATH, 'utf8');
            return JSON.parse(data);
        }
    } catch (error) {
        console.error('Failed to load settings:', error);
    }
    // ファイルが存在しない、またはエラーの場合は空のオブジェクトを返す
    return {};
}

// 他のファイルから使えるように関数をエクスポート
module.exports = {
    saveSettings,
    loadSettings,
};