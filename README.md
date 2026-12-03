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
