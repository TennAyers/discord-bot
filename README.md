# Discord Bot ＆ みんレポ解析Webアプリ

Web画面: https://discord-bot-fzv0.onrender.com/

## スラッシュコマンド一覧（全4種）
| コマンド | 権限 | 概要 |
| :--- | :--- | :--- |
| `/minrepo panel` | 管理者 | 専用チャンネルに常設の操作パネルを設置 |
| `/minrepo add` | 全員 | マイホール（店舗名・みんレポURL）を登録 |
| `/minrepo list` | 全員 | 登録済みのマイホール一覧・削除 |
| `/minrepo search` | 全員 | 前日・連日へこみ台の解析（小役逆算・設定判別付き） |
| `/settings` | 管理者 | 通話開始通知CH・監視VC・みんレポ専用CHの設定（DB永続化） |
| `/rank` | ロール管理 | ランクロール付与パネルの設置 |
| `/ping` | 全員 | Botの応答速度・APIレイテンシ計測 |

## 環境変数（Render / `.env`）
- `TOKEN`: Discord Bot トークン
- `SESSION_SECRET`: セッション署名用ランダム文字列（**本番必須**）
- `DATABASE_URL`: PostgreSQL 接続URL（Supabase / Neon / Render PostgreSQL 等）
- `DISCORD_CLIENT_ID`: Discord OAuth2 Client ID
- `DISCORD_CLIENT_SECRET`: Discord OAuth2 Client Secret
- `APP_URL`: 公開URL（例: `https://discord-bot-fzv0.onrender.com`）

## みんレポ取得（画面なしブラウザ）
日付ページ・機種ページは普通の fetch では空のページが返るため、画面なしの Chromium（Playwright）で開きます。

- Chromium は `npm install` のあと（postinstall）に `node_modules` の中へ自動で入ります（`scripts/install-browser.js`）。Render のビルドコマンドは `npm install` のままで OK。
- 1 日分: 日付ページ → 全台ページ（`?kishu=all`）→ スペック登録済みの機種ページ（BB・RB）。
  差枚が隠れている台は機種ページのスランプ一覧・グラフから補い、補えなければ `diffMissing`（0 にはしない）。
- 古い形式のキャッシュ（日付ページの十数台だけ）は自動で取り直します。
- ブラウザは 1 つ・タブ 1 つで順番に使い、画像・広告（みんレポ以外への読み込み）は止めてメモリを節約します。

| 環境変数 | 内容 | 既定 |
|---|---|---|
| `MINREPO_DELAY_MIN_MS` / `MINREPO_DELAY_MAX_MS` | ページを開く間隔（ミリ秒） | `1500` / `3000` |
| `MINREPO_ALLOW_THIRD_PARTY` | `1` でみんレポ以外の読み込みも許す | なし |
| `BROWSER_CHANNEL` | 手元で試すとき `chrome` などにすると入っている Chrome を使う | なし |
| `SKIP_BROWSER_INSTALL` | `1` で Chromium のインストールを省く | なし |
