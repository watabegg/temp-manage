# Room Climate API 契約

`docs/spec/CLIMATE_APP_PLAN.md` 版1.1と `DESIGN_REVIEW.md` を基準にした OpenAPI 3.1 / JSON Schema 2020-12。DTO の正本は `schemas/*.json`、`openapi.yaml` はそれを `$ref` で参照する。

```sh
cd /home/watabegg/android-templ/contracts
npm ci --ignore-scripts --no-audit --no-fund
npm run validate
```

`validate.mjs` は Redocly lint、全 schema のコンパイルと上限確認、fixture の request/response・認証/ヘッダー・静的な項目間条件・CSV 内 DTO の再読込を検証する。TS/Kotlin の整合テストは `fixtures/*.json` の `operationId` で操作を選び、`request` と `response.body` を共有する。`requestValid` / `responseValid` が false の例は棄却を期待する。409等でも構文が正しい request は true。状態遷移・時計差・期限・重複排除・IR送信は実装側で検証する。

## 採用した既定

- 全15操作を収録。`healthz` だけ公開の定数応答。診断通知も durable job として202、手動commandsは保存済み結果の200。全 private API は Bearer 必須、入力bodyは最大128 KiB。
- UTCの瞬間は `Z` 固定・ミリ秒まで。就寝スケジュールだけ Asia/Tokyo の `HH:mm`。未知/未観測の必須値は `null`、省略不可。任意の `feedback.note` は未入力なら省略、nullは禁止する。
- `presence.observedState` と `automationPermission` を分離。後者は在宅による許可で、実行にはさらに mode/armed/pause・データ品質・機器能力等のゲートを通す。許可なしは basis/期限/証拠IDをnullにする。
- presence履歴は100件、snapshotは別枠。`observation=null` は新規証拠なしのheartbeat。`pendingHistoryCount` は送信分を含むoutbox件数。snapshotだけ現在状態を更新し、古い履歴は記録する。ACK済みIDだけ端末outboxから消す。
- commandsの `clientCreatedAt` は `status.serverTime` と端末monotonic時刻の対応から補正する。再送で作成時刻を変えない。epoch＋操作＋Idempotency-Keyと本文hashを照合し、保存済み結果を30秒期限より先に照会する。busyは未受付。OFFにも絶対所望状態のmode/setpoint/fanを付け、送信層は停止命令へ変換する。
- settingsは全置換と `expectedVersion`。settings/sessionは同requestIdのACKを再取得し、新規要求を30秒に制限。pauseのnull期限は明示resumeまで、時限pauseは最大24時間。
- seriesは最大7日・1000点、resolution境界に整列。eventsは既定50/最大100件。exportは最大90日、既定/最大1000records/ページ。不透明cursorを使い、JSONの最終ページはnextCursor=null、CSVはX-Next-Cursor省略。
- export schemaVersion=1は設定と線形予測モデルのsnapshot、観測・履歴・予測・評価を含む。モデル係数の特徴量はschemaのenumで固定、未学習なら空配列。CSV列はschemaVersion/type/at/dataJson。秘密値・通知宛先・実行jobは含めない。

## 未決事項

- 実機の設定温度範囲・刻みはP0で確定する。契約の16–30℃/0.5℃刻み、センサー−50–60℃、外気−90–60℃は暫定の上限範囲。実行層は実機条件との共通部分へ制限する。
- 就寝leaseを発行できる送信待ち整合条件、履歴の端末保持上限、FIDの実疎通は各実装・実機QAで確認する。120分/最大12時間のleaseを位置の真実とは扱わない。
- `prediction-model.json` の線形回帰形式・特徴量と実装レーンの学習形式を照合する。別形式を採る場合はexportのschemaVersionと両言語の読込検証を揃えて更新する。
- cursorの内部表現・保存済み要求の保持期限はサーバー実装で確定する。少なくとも同じcommandが保持される間は元の結果へ解決でき、期限切れを新規IR配送の理由にしない。
