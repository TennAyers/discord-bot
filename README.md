# Discord Bot
discord Botのテンプレです
使い方などはこちらの動画を参考にしてください




## ファイル
.envファイルを追加してください

``.env``
```.env
TOKEN=
```

``config.json``
```json
{
  "clientId": "",
  "guildId": ""
}
```


## みんレポ取得（Render）
日付ページ・機種ページは普通の fetch では空のページが返るため、画面なしの Chromium（Playwright）で開きます。

- Chromium は `npm install` のあと（postinstall）に `node_modules` の中へ自動で入ります（`scripts/install-browser.js`）。
  Render のビルドコマンドは `npm install` のままで OK。
- 1 日分の取得: 日付ページ → 全台ページ（`?kishu=all`）→ スペック登録済みの機種ページ（BB・RB）。
  差枚が隠れている台は機種ページのスランプ一覧・グラフから補い、補えなければ「差枚不明」として扱います（0 にはしません）。
- 毎日 `MINREPO_PREFETCH_TIME`（日本時間）に、登録された全ホールの直近数日分を先に取得してキャッシュします。

| 環境変数 | 内容 | 既定 |
|---|---|---|
| `MINREPO_PREFETCH_TIME` | 先読みの時刻（HH:MM）。空なら先読みしない | `09:00` |
| `MINREPO_PREFETCH_DAYS` | 先読みする日数（1〜7） | `3` |
| `MINREPO_DELAY_MIN_MS` / `MAX_MS` | ページを開く間隔（ミリ秒） | `1500` / `3000` |
| `MINREPO_ALLOW_THIRD_PARTY` | `1` で広告などみんレポ以外の読み込みも許す（普段は止めてメモリ節約） | なし |
| `BROWSER_CHANNEL` | 手元で試すとき `chrome` などにすると、入っている Chrome を使う | なし |
| `SKIP_BROWSER_INSTALL` | `1` で Chromium のインストールを省く | なし |
