# Room Climate Backend 修正報告

修正22 ID（同じ原因をまとめると17件）、保留2件。残り22 ID は Android または手順側のため Backend 変更不要。追加指定のバンドル試験とログ修正は件数外。

表の実装は原則 `workers/climate/src/`、テストは `workers/climate/test/` からの相対パス。S は `home/service.ts`、R は `home/repository.ts`、M は `home/migration-0002.ts`。テスト名は `.spec.ts` を省略した。契約の変更は [Android との共有事項](fix-contract-changes.md) に記載した。

| finding ID | 対応 | 変更 file | 追加テスト |
|---|---|---|---|
| A-01 | 修正。同じ季節の ON 設定変更だけに1℃上限を適用 | domain/candidates.ts | domain で両方向の季節変更後の起動と停止 |
| A-02 / B-01 | 修正。期限から2分以内の予測だけを取得。古い未評価行は既存の90日保持処理で削除 | S | service で20件超の滞留後に評価再開 |
| A-03 | 修正。欠測と傾きの反転を検査し、経過時間で5分継続を判定 | domain/prediction.ts | domain で欠測、反転、5分境界から候補生成まで |
| A-06 / C-03 | 修正。配送時の age だけが変わった再送を ACK。初回証拠と許可期限を維持 | S | service で応答喪失、内容改変。contracts/fixtures/presence-lost-ack-retry.json |
| B-02 | 修正。通知ごとに transaction 内で世代、状態、再送期限、回数を再検査 | S | service で A 送信中に別 tick が B を完了 |
| B-03 | 修正。ジョブ回復と保持処理に索引を追加 | M, R | service で完了100行に対し回復の rowsRead が5未満 |
| B-04 | 修正。保存応答も365日で100件ずつ削除。指示と応答は preparedAt 起点 | S, R, M, contracts/README.md | service で期限内外と遅延完了の境界 |
| C-05 | 修正。FCM data のみに統一し、前景・背景とも端末が期限と重複を判定 | adapters/fcm.ts | fcm で SDK 自動表示指定なし、期限、業務 ID を確認 |
| GAP-003 / QA-02 | 修正。テスト専用の題名と本文を送り、外出 ID は省略 | adapters/fcm.ts, S | fcm で test と away_reminder を比較 |
| GAP-005 / QA-05 | 修正。送信先 epoch と通知 ID に紐づく表示報告を冪等に保存。FCM 受付だけでは未確認 | S, M, home/archive.ts, http/router.ts, contracts/openapi.yaml, contracts/schemas/jobs.json | service で再報告、別端末、履歴反映、送信完了との競合。receipt-ok / receipt-unauthorized fixture |
| GAP-006 / QA-06 | 修正。本人同意後の小数2桁の気象位置を受理。解除後の取得を停止し、AI 入力から位置を除外 | S, adapters/ports.ts, domain/types.ts, http/router.ts, contracts/schemas/settings.json, scripts/generate-contracts.mjs | service で精度超過、取得 URL、解除、AI 入力。settings-weather-location fixture |
| GAP-007 | 修正。同じ季節で ON 受付後10分以上60分未満に、直近5分以上の有効な観測で必要が続けば1℃強化 | S, domain/candidates.ts | service で暖房・冷房、domain で結果不明と回数上限。既存 T06 で同一再設定 |
| GAP-008 | 修正。夜間30分先の回帰を日次で学習し、非重複の時系列評価で昇格したモデルと誤差幅を保存・読込 | domain/calibration.ts, home/calibration.ts, domain/types.ts, domain/candidates.ts, S, R, M | service で昇格、窓重複、精度不足、介入、夜数不足。domain で P90 と帯外の継続条件 |
| GAP-009 | 修正。判断に室温、快適帯、取得後経過、実行条件と可否を記録。見送りも履歴へ返し、取消時の理由を差替え | S, contracts/schemas/events.json | service で一時停止中の履歴と推論中の設定変更による取消 |
| GAP-010 | 修正。status に現在の外出 ID と開始時刻を追加 | S, contracts/schemas/presence.json | service で後続 AWAY 後も開始時刻が不変 |
| GAP-012 | 修正。最終判断の provider を診断に追加。回数と入出力 token は既存の別項目を使用 | S, R, contracts/schemas/status.json | service で rules の反映 |
| GAP-019 | 修正。予約費用と精算額を分離。usage 不明時は予約を維持 | S, R | service で入出力別単価、欠測、UTC 日跨ぎと遅着 |
| GAP-001 | 保留。同一リリースの配備 ID、実機、実地、一晩の確認が必要。検証ゲートは変更せず | — | 実環境未実施 |
| GAP-018 | 保留。runbook と doctor 文書は編集範囲外。実環境での24時間計測は外部アクセス禁止のため未実施 | — | 実環境未実施 |
| GAP-011 | 不要。1秒の export 制限を維持し、Android で再開する | — | service で1001件の2ページ目が429後に再開 |
| C-06 / GAP-013 | 不要。既存 events の cursor で取得可能。contracts/CHANGE_REQUESTS.md の判断を維持 | — | service で50件を超えた次ページを確認 |
| GAP-017 | 不要。OS 権限への導線は Android 側。通知設定を新設しない | — | — |
| A-04 / A-05 / C-01 / C-02 / C-04 / C-07 | 不要。取得時刻・鮮度の表示、端末の観測順序・配送・再登録、アクセシビリティは Android 担当 | — | — |
| GAP-002 / GAP-004 / GAP-014 / GAP-015 / GAP-016 / GAP-020 / GAP-021 / QA-01 / QA-03 / QA-04 | 不要。端末内の地図・設定・表示・実機確認は Android 担当 | — | — |
| GAP-022 / QA-07 | 不要。IME 切替は QA 手順 | — | — |
| 追加指定・CJS | 既存の関数／default 両対応を維持。Vite で Climate もバンドルし nodejs_compat なしの別 Worker で実行 | workers/climate/vitest.config.ts | gateway-rpc で認証付き登録・日時の正常系と不正日時・長すぎる ID |
| 追加指定・ログ | 修正。rpc_error 時だけ固定 component と reason を出力。例外名と本文は記録しない | S, workers/switchbot-gateway/src/index.ts | service と workers/switchbot-gateway/test/gateway.spec.ts で任意文字列の非出力を確認 |

契約検証は `contracts/validate.mjs` を更新し、`workers/climate/src/generated/` の型とバリデータを再生成した。Android の通知表示後の保存、ReceiptWorker の POST、応答による履歴更新をコードで照合した。実端末から配備先への往復は未実施。旧クライアントは未知フィールドを拒否するため同一リリースでの切替が必要。

夜間予測は学習30点以上と別の評価30点以上を使用する。評価が3夜以上で持続値より MAE が小さく、誤差 P90 が0.7℃以下なら採用する。実測データが揃うまでは従来の短期予測を使う。本人確認済みの停止ラベルがないため off_response は無効のまま。

## 検証コマンド

共有キャッシュのロック保存先が読み取り専用のため pnpm のみ `BUILD_CACHE_BYPASS=1` を使用。最終検証は `npm_config_workspace_concurrency=1` で直列実行した。

| コマンド | 終了 | 結果 |
|---|---:|---|
| `pnpm --version` | 1 | 共有ロック作成不可。上記設定後は0 |
| `cd workers/climate && pnpm test` | 1 → 0 | 初回はテスト構文を修正。修正前22件失敗、学習追加時も昇格失敗を確認後に成功 |
| `pnpm -r test` / `pnpm -r --workspace-concurrency=1 --no-bail test`（追加境界試験中） | 1 | Gateway のモック、export の初期行数、保持期限と帯外候補を修正 |
| `node_modules/.bin/prettier --write`（変更した手書き TS） | 0 | 整形 |
| `node scripts/generate-contracts.mjs` | 0 | 型・バリデータ生成 |
| `pnpm -r typecheck && pnpm -r test` | 0 | 両 Worker の型検査、Climate 196件、Gateway 11件成功 |
| `node contracts/validate.mjs` | 0 | OpenAPI lint、20 schema、16操作、81 fixture 成功 |
| `node --test scripts/secrets.test.mjs` | 0 | 偽 CLI で5件成功 |
| `git diff --check -- workers scripts contracts` | 0 | 空白エラーなし |
