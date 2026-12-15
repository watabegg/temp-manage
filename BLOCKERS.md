# BLOCKERS（2026-12-15 時点）

未完了を PASS にしない。各項目に最小の本人操作と再開地点を書く。

| ID | 状態 | 理由 | 必要な最小操作 | 再開コマンド / 地点 |
|---|---|---|---|---|
| B1 | DONE | production デプロイ済み（ユーザー指示で再実行、2026-12-15）。https://room-climate-production.watabegg.workers.dev, mode=shadow, unarmed | 本人が production デプロイを許可する | `node scripts/deploy.mjs production` で build 後、`workers/{switchbot-gateway,climate}` で `CLOUDFLARE_ACCOUNT_ID=<CLOUDFLARE_ACCOUNT_ID> cf deploy --prebuilt --mode production --secrets-file ~/.config/room-climate/production-{gateway,climate}.secrets.json`（gateway → climate の順） |
| B2 | DONE | SwitchBot Token/Secret を端末 UI ダンプから値を表示せず取得し ~/.config/room-climate/{env}-gateway.secrets.json(600) と Workers Secrets に投入。API 疎通 statusCode 100。機器: Meter METER-ID / Hub Mini HUB-ID / IR AC AC-ID | — | 本番でセンサー取込が失敗中 → backend-fix レーンで調査 |
| B3 | DONE | OpenAI キーは Codex が PC Chrome で作成済み（project room-climate / key room-climate-worker / Restricted: /v1/responses Write）。~/.config/room-climate/openai-key(600) と両環境の Workers Secrets に投入済み。ユーザーが ChatGPT Pro の API クレジット特典を Personal 組織に紐付け。2026-12-15 Responses(gpt-6.1-sol, store:false) 疎通 OK | ChatGPT Pro の API クレジット特典を platform の組織に紐付ける（または本人判断でクレジット追加）。作業者は課金しない | 紐付け後に疎通テスト（Responses, gpt-6.1-sol, store:false）。それまで Workers AI → ルール制御で動作 |
| B4 | DONE（2026-12-15 実機でテスト通知の受信・トレイ表示・表示確認の反映を確認） | Firebase project room-climate-dc1a5c（Spark）、Android app dev.roomclimate / dev.roomclimate.debug、SA fcm-sender（roles/firebasecloudmessaging.admin のみ）。鍵 ~/.config/room-climate/fcm-sender.json(600)、Workers Secrets 投入済み | — | D10 で実機表示を確認 |
| B5 | 本人確認待ち | 2026-12-15 07:08 の上書き更新時点で端末に自宅ピンが既に保存され、サーバーも在宅（fresh_location）を受信。作業者は自宅を設定していない（現在地を自宅と推定しない方針）ので、本人が設定したものかを確認する。気象用の概略位置は未設定（外気「--」） | 設定 > 自宅 でピン位置を確認。設定 > 気象用の位置 で同意すれば外気が出る | 設定画面 |
| B6 | NOT_RUN | 実機 IR 操作（D13/D14）、実地 Geofence（D03）、一晩 QA（D05/D18） | 実地移動と実時計の観測 | docs/qa/ |
| B8 | NOT_RUN | 本番での AI 判断（OpenAI → Workers AI）はまだ一度も実行されていない（lastDecisionProvider=null、ルールの「見送り」のみ）。OpenAI 単体の疎通は確認済み | 判断が必要な室温変化を待つ | /v1/status の diagnostics |
| B9 | NOT_RUN | 再レビュー/検証の production 受入条件のうち、24時間の運用計測（CPU/SQL/コスト）と実地の D01–D18 一式が未了。本番は monitor・unarmed で IR は送らない | 24時間経過後に cf o11y で計測、実地移動 | docs/runbook.md |
| B10 | DONE | 2026-12-15 14:25 実機アプリから手動指示（暖房22℃ ON）→ Gateway → SwitchBot が api_accepted、ユーザーがエアコンの動作を確認。原因は Climate/Gateway 両方の AC_CAPABILITY_VERIFIED=false と OpenAI 単価0 | — | — |
| B7 | DONE | UI の正本は Carbon 案（ユーザー決定） | 本人の選択 | docs/ui-carbon/mock.html |
