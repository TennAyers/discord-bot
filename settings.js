const fs = require('node:fs');

const SETTINGS_FILE = 'settings.json';

function loadSettings() {
    try {
        if (fs.existsSync(SETTINGS_FILE)) {
            const data = fs.readFileSync(SETTINGS_FILE, 'utf-8');
            return JSON.parse(data);
        }
        return {};
    } catch (error) {
        console.error('Failed to load settings:', error);
        return {};
    }
}

function saveSettings(settings) {
    try {
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 4));
    } catch (error) {
        console.error('Failed to save settings:', error);
    }
}

module.exports = {
    loadSettings,
    saveSettings
};