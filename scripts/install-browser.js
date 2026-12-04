/**
 * npm install のあとに、みんレポ取得用の Chromium（画面なし版）を node_modules の中に入れる。
 * Render ではビルド時の ~/.cache が実行時に残らないため、プロジェクトの中（node_modules）に入れておく。
 * 実行時は services/browserFetcher.js が同じ場所（PLAYWRIGHT_BROWSERS_PATH=0）を見る。
 *
 * SKIP_BROWSER_INSTALL=1 なら何もしない（手元で Chrome を使う場合など。BROWSER_CHANNEL=chrome）。
 */
const { spawnSync } = require('node:child_process');

if (process.env.SKIP_BROWSER_INSTALL === '1') {
    console.log('[install-browser] SKIP_BROWSER_INSTALL=1 のため Chromium のインストールを省きます');
    process.exit(0);
}
// Render はみんレポから空のページしか返されないため取得しない（取得モード cache）。ブラウザも要らない
if (process.env.RENDER && (process.env.MINREPO_FETCH_MODE || 'cache') === 'cache') {
    console.log('[install-browser] Render（取得モード cache）のため Chromium のインストールを省きます');
    process.exit(0);
}

const path = require('node:path');
const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || '0' };
const r = spawnSync(process.execPath, [cli, 'install', '--only-shell', 'chromium'], { stdio: 'inherit', env });
if (r.status !== 0) {
    // ここで失敗してもボット本体は動く（みんレポの取得だけがエラーになる）
    console.warn('[install-browser] Chromium のインストールに失敗しました。みんレポの日別データ取得は使えません。');
}
