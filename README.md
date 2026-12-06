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

## みんレポの取得は Oracle Cloud（東京）で行う
みんレポは Render のサーバーには空のページしか返しません（データセンターからのアクセスを断っている）。
そのため **取得は Oracle Cloud 東京の無料サーバーで `scripts/collect.js` を定時実行** し、
Render のボットは PostgreSQL に保存された分を読むだけにしています（Render では自動で取得モード `cache`）。

```
Oracle Cloud 東京（無料サーバー）            Render
  scripts/collect.js  ──書き込み──▶  PostgreSQL  ◀──読むだけ──  ボット / Web画面
  （毎時15分）
```

### 設置手順
1. Oracle Cloud にログイン → 「コンピュート」→「インスタンス」→「インスタンスの作成」
   - イメージ: **Ubuntu**（22.04 か 24.04）
   - シェイプ: **VM.Standard.E2.1.Micro**（Always Free 対象）
   - 「SSH キー」: 「秘密キーを保存」でダウンロードしておく
   - 作成後、「パブリック IP アドレス」を控える
2. パソコンの PowerShell から接続（キーのファイル名・IP は自分のものに）
   ```
   ssh -i $HOME\Downloads\ssh-key.key ubuntu@<パブリックIP>
   ```
3. サーバーで設置スクリプトを実行（途中で Render の External Database URL を聞かれます）
   ```
   curl -fsSL https://raw.githubusercontent.com/TennAyers/discord-bot/build/scripts/oracle-setup.sh | bash
   ```
4. 試しに前日分だけ: `cd ~/discord-bot && node scripts/collect.js --no-backfill`
5. 以後は cron が毎時自動で動きます。ログは `~/collect.log`。ソースを更新したら 3 をもう一度実行。

### 注意
- **Always Free のサーバーは、7 日間ほとんど使われていないと Oracle に回収されることがあります。**
  アカウントを「従量課金（Pay As You Go）」にアップグレードすると回収の対象外になります（Always Free の範囲内なら 0 円）。
- 毎時の実行でやること:
  1. 登録された全ホールの **前日分**（まだ掲載されていなければ次の実行で）
  2. 新しく登録されたホールの **過去 1 年分** を 1 回あたり 15 日分ずつ（約 1 日でそろう）。取り終えたホールは以後前日分だけ。
  - 進み具合は `system_state` テーブルの `minrepo_backfill` に保存。読めない日は 3 回失敗したらあきらめます。
- オプション: `--no-backfill`（前日分だけ）/ `--chunk 5`（今回の過去分の上限日数）
- 環境変数 `MINREPO_BACKFILL_DAYS`（過去何日分か、既定 365）/ `MINREPO_BACKFILL_CHUNK`（1 回の上限、既定 15）
- 環境変数 `MINREPO_FETCH_MODE`: `live`（みんレポへ取りに行く）/ `cache`（DB だけ）。Render では既定 `cache`、それ以外は `live`。

## デスクトップ版との連携（フロアマップを PC から送る）
- 通信は **PC → ボットの一方向だけ** です。PC は何も待ち受けず、ボットから PC へつなぐ仕組みはありません。
- Web 画面の左下「🔑 デスクトップ版との連携」で連携キーを発行し、デスクトップ版の「ボットへ共有」の設定に貼り付けます（1 人 1 つ。発行し直すと前のキーは使えなくなり、取り消しもできます）。
- キーそのものは通信に乗せず、毎回「本文＋時刻＋使い捨ての番号」に HMAC-SHA256 で署名して送ります。盗み見た通信の再送・書き換え・5 分より古い通信は受け付けません。
- 失敗が続く接続元は締め出します（同じ接続元から 15 分に 5 回失敗で 1 時間、全体で 1 時間に 50 回失敗で 1 時間）。
- キーで変えられるのは、キーの持ち主がマイホールに登録したホール（みんレポの URL が同じもの）のフロアマップだけです。
- 台データのファイル（CSV / JSON）も送れます（デスクトップ版の「データを送る」）。`POST /api/desktop/data`
  - 列は 日付・台番号・機種名・差枚数・G数（回転数）・BB回数・RB回数。デスクトップ版の *_all_machines.csv・*_all_data.csv はそのまま使えます
  - JSON は同じ項目の行の配列か `{ "dates": { "YYYY-MM-DD": [行...] } }`
  - ボットにある値は書き換えず、無い日・無い台を足して空の BB・RB だけ埋めます。形や範囲が合わない行は捨てます（未来の日付・3 年より前も捨てる）
  - 足した日は「取得済み」の印を付けないので、Oracle の取得がみんレポから取り直せばそちらに置き換わります
- デスクトップ版はキーを Windows の DPAPI で暗号化して保存し、https 以外・リダイレクト・証明書の不一致では送りません。

### 取得の順番待ち（Oracle）
- 取得（scripts/collect.js）は起動した順に並び、上限以内なら同時にも動きます。
  - `MINREPO_MAX_PARALLEL`（既定 2）本まで。2 本目以降は空きメモリが `MINREPO_MIN_FREE_MB`（既定 400MB）以上あるときだけ
  - 同じ内容の取得がすでに並んでいる・動いているときは重ねません
  - 並んで `MINREPO_QUEUE_WAIT_MIN`（既定 55 分）待っても順番が来なければやめ、動き出してから `MINREPO_MAX_RUN_MIN`（既定 50 分）で打ち切ります
- データベースへの接続が一時的に切れたときは、20 秒待ってもう 1 回やり直します（接続の待ち時間は 30 秒）。
