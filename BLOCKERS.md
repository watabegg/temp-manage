# BLOCKERS（2026-12-15 時点）

未完了を PASS にしない。各項目に最小の本人操作と再開地点を書く。

| ID | 状態 | 理由 | 必要な最小操作 | 再開コマンド / 地点 |
|---|---|---|---|---|
| B1 | DONE | production デプロイ済み（ユーザー指示で再実行、2026-12-15）。https://room-climate-production.watabegg.workers.dev, mode=shadow, unarmed | 本人が production デプロイを許可する | `node scripts/deploy.mjs production` で build 後、`workers/{switchbot-gateway,climate}` で `CLOUDFLARE_ACCOUNT_ID=<CLOUDFLARE_ACCOUNT_ID> cf deploy --prebuilt --mode production --secrets-file ~/.config/room-climate/production-{gateway,climate}.secrets.json`（gateway → climate の順） |
| B2 | BLOCKED | SwitchBot Token/Secret が PC 上に無い。SwitchBot アプリの開発者オプションに表示される値で、チャットやスクリーンショットに出さずに取得する経路がない | SwitchBot アプリ → プロフィール → 設定 → アプリバージョンを10回タップ → 開発者向けオプションで Token と Secret を確認し、PC で下記コマンドに貼り付ける | `node scripts/secrets.mjs staging gateway` / `production gateway`（stdin に `{"SWITCHBOT_TOKEN":"…","SWITCHBOT_SECRET":"…"}`）。その後 doctor で機器 ID を確定 |
| B3 | BLOCKED | OpenAI API キーが PC 上に無い。作成すると画面に平文が表示される | platform.openai.com で、このアプリ専用の project key を作成する（必要なら ChatGPT Pro の API クレジット特典の grant を確認） | `node scripts/secrets.mjs production climate`（stdin に `{"OPENAI_API_KEY":"…"}`）。未設定でも Workers AI → ルール制御で動く |
| B4 | DONE(実機通知は未確認) | Firebase project room-climate-dc1a5c（Spark）、Android app dev.roomclimate / dev.roomclimate.debug、SA fcm-sender（roles/firebasecloudmessaging.admin のみ）。鍵 ~/.config/room-climate/fcm-sender.json(600)、Workers Secrets 投入済み | — | D10 で実機表示を確認 |
| B5 | NOT_RUN | 自宅位置が未設定。現在地を自宅だと推定しない | アプリの初回設定で本人が「現在地を自宅に設定」する（自宅にいるとき） | 初回設定 手順2 |
| B6 | NOT_RUN | 実機 IR 操作（D13/D14）、実地 Geofence（D03）、一晩 QA（D05/D18） | 実地移動と実時計の観測 | docs/qa/ |
| B7 | DONE | UI の正本は Carbon 案（ユーザー決定） | 本人の選択 | docs/ui-carbon/mock.html |
