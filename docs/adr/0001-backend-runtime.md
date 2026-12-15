# ADR 0001: Room Climate Backend ランタイムと運用構成

- 日付: 2026-12-15
- ステータス: 実装済み（ローカルビルド・テスト通過、実環境デプロイ・実API疎通は未実行）
- 対象: Room Climate backend（新規実装）
- 原資料: `docs/spec/CLIMATE_APP_PLAN.md`（版1.1）、`DESIGN_REVIEW.md`、contracts（別担当管理、変更なし）

## 決定事項

### 1. ランタイム・ビルド・互換日付
- Cloudflare Workers 上に `room-climate` と `room-climate-gateway` の2 Worker を構成し、状態管理に SQLite バックエンドの Durable Object（`Home`）および毎分実行の Cron Trigger（`* * * * *`）を採用する。
- 構成の正本は各 Worker の `cloudflare.config.ts` とし、CLI は `cf` 1.1.0 を使用する。ビルドは Vite 2.0.3 plugin を用いる `cf` に委譲し、Wrangler 互換設定は持たない。
- `compatibilityDate` は構成・テストともに `2026-12-08` へ統一する。公開されている最新の `workerd` / `miniflare`（`20261208.1`）が `2026-12-15` を future compatibility date として拒否するためである。

### 2. 環境分離と初期安全設定
- `staging` と `production` で Worker 名（`room-climate-staging` / `room-climate-production`、`room-climate-gateway-staging` / `room-climate-gateway-production`）、Durable Object の対象 Worker、Service Binding（`GATEWAY`）、Secret 領域を分離する。
- `room-climate-gateway` は `workersDev: false`、`previewUrls: false` とし、route や独自ドメインを持たせない。`staging` の `ACTUATION_MODE` は `fake`（`FakeAcPort` と Gateway 側の拒否動作）とし、`production` のみ `live` とする。
- 初期値として `SENSOR_LATENCY_VERIFIED='false'`、`AC_CAPABILITY_VERIFIED='false'`、`AC_MIN_C='16'`、`AC_MAX_C='32'`、`AC_STEP_C='1'`、アプリ設定の sleep extension 無効、制御モード shadow、armed 無効を設定し、実機確認と利用者設定の反映までは実制御を行わない。

### 3. 在室判定と睡眠許可（`presence.ts`）
- 在室（`home`）の鮮度は「サーバ受信時刻 − 観測経過時間（`observationAgeMs`）」で算出し、端末の壁時計による更新を認めない。
- `applySnapshot` では、リクエスト内の `history` と `snapshot.observation` に含まれる一意な `eventId` 数を `snapshot.pendingHistoryCount` から差し引き、未同梱残数（`lastSnapshotPending`）が `0` の場合のみ `grantSleep` の対象とする。
- `grantSleep` は夜・エピソード単位のキー（`nightId + ':' + episode`）で初回有効期限（`sleepGrant.expiresAt`）を保持し、同一キーの再発行時は既存の有効期限を再使用して延長しない。初回の上限は起床予定時刻の 60 分後（`leaseEnd`）または初回発行時刻から 12 時間後の小さい方とする。

### 4. モデル・予算管理・予測段階（`prediction.ts`）
- OpenAI 側は `OPENAI_MODEL='gpt-6.1-sol'`、Responses structured outputs、`reasoning` low、`store` false を初期設定とする。単価変数 `OPENAI_INPUT_MICRO_USD_PER_MILLION` と `OPENAI_OUTPUT_MICRO_USD_PER_MILLION` の初期値は `'0'` であり、未設定（`0`）の間は OpenAI 呼び出しをスキップする。検証済み単価を設定した後に OpenAI を主系として有効化する。
- 日次の上限管理として、トークン数上限（`DAILY_TOKEN_LIMIT='100000'`）と費用上限（`DAILY_COST_LIMIT_MICRO_USD='1000000'`、単位は micro USD）をそれぞれ設ける。トークン数は入力の UTF-8 バイト数・固定オーバーヘッド・最大出力トークン数を事前予約し、費用はそれとは別にモデル単価に基づく最大費用を事前加算して、いずれもエラー時に予約を残すことで過小計上を防ぐ。費用は実請求額ではなく事前の保守的上限として計数する。
- Workers AI 候補（`WORKERS_AI_MODEL`）には `@cf/meta/llama-3.3-70b-instruct-fp8-fast` を設定している。公式モデルページと JSON schema 記載は確認済みだが、対象アカウントの catalog 上での提供有無・実呼び出し・最安比較は未確認である。
- 制御に用いる予測は段階 A（15分先予測のヒューリスティック `predict`）のみとする。段階 B/C については、昇格判定関数（`canPromote`）、予測入力スナップショット、介入別評価（`intervention`）、export 形式までを実装し、学習器の自動昇格および実制御の有効化は未実装とする。`canPromote` は非重複の 30 分ホールドアウト評価を最低 30 点・3 夜以上求め、MAE のベースライン改善と P90 誤差 `<= 0.7` を条件とする。未較正の `off_response` は使用せず、`confirmedOff` が真のラベルのみを対象とする。

### 5. データ保持・ページング・オフライン復元
- `saved_requests` は `commands` の通常履歴保持期間（1年）を超えても同一キーの再配送を防ぐため、ACK / tombstone を継続保持する。本人1端末を想定し、機密値や FID は含めない。
- ページングの `cursor` はフィルタ範囲・時刻・種別・ID をまとめた base64url とし、`export` は昇順、`events` は降順の有界 keyset で取得する（SQLite Durable Object の compound SELECT 制限への対応）。
- 復元ヘルパはオフラインモジュールのみとし、公開の restore / debug API は設けない。復元時は shadow 状態・unarmed・epoch および通知宛先なしとし、`issuing` / `prepared` は `outcome_unknown` として扱い過去ジョブの再生を行わない。`export` には評価用の実測値（actual）が含まれないため、復元した予測値を昇格評価へ再利用しない。

## 判断理由

- `cf init` で生成した `cloudflare.config.ts` を基準とすることで、Workers 環境の型定義（`cf workers types`）と Vite ベースのビルドパイプラインに整合させた。
- 予算の事前予約とエラー時残存、単価 `0` でのスキップは、未検証環境や障害時の意図しない課金・上限超過を防ぐための安全策である。
- `pendingHistoryCount` の整合確認と初回 `expiresAt` の固定は、端末側の再送や遅延スナップショットによって睡眠許可が意図せず延長されることを防ぐために導入した。

## 運用コマンドと検証状態

### 検証済み（ローカル環境）
- `cf init /tmp/climate-reference/generated --package-manager pnpm --no-install`: 終了コード 0
- `cf build`（`staging` / `production`、両 Worker 各 2 mode）: 終了コード 0
- `pnpm -r typecheck` および `pnpm -r test`: 終了コード 0（Workers 環境、外部 API の fake、契約 fixture を含む。最終件数はコードの再検証ログを参照）
- 共有ビルドキャッシュのロックパスが読み取り専用であったため、検証セッションに限り `BUILD_CACHE_BYPASS=1` と `/tmp` 配下の一時キャッシュを指定して実行した（恒久設定の変更なし、一時キャッシュは作業後に削除済み）。

### 運用コマンド
- 構成確認（Secret は名前のみ出力）:
  `node scripts/doctor.mjs`
- ビルドのみ（デフォルト動作）:
  `node scripts/deploy.mjs staging` または `node scripts/deploy.mjs production`
- デプロイ適用（`--apply` 指定時のみ Gateway → Climate の順に `cf deploy --prebuilt --mode MODE` を実行）:
  `node scripts/deploy.mjs staging --apply` または `node scripts/deploy.mjs production --apply`
- Secret 投入（stdin JSON を `{secrets: {NAME: {name: NAME, type: "secret_text", text: VALUE}}}` に変換し、匿名パイプ経由で `cf workers secrets bulk-edit --worker NAME --file /dev/stdin` に渡す。値を引数・環境変数・ログ・一時ファイルに出さず、CLI の stdout/stderr は抑止）:
  `node scripts/secrets.mjs staging climate < /path/to/protected.json`
  （対象に応じた組み合わせ: `staging|production` と `climate|gateway`）
  - Climate 用 Secret: `APP_TOKEN`, `OPENAI_API_KEY`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`（`FCM_PROJECT_ID` は var）
  - Gateway 用 Secret: `SWITCHBOT_TOKEN`, `SWITCHBOT_SECRET`
  - Node の `spawn` の stdin pipe は Unix socket であり、CLI の `readFileSync('/dev/stdin')` は `ENXIO` になる。固定の `bash` コマンド内で `cat | cf "$@"` に変換する。CLI の入力形は `cf cli search` / `bulk-edit --help` / `cf schema workers secrets bulk-edit` と [API定義](https://developers.cloudflare.com/api/workers/secrets/methods/bulk-edit/)で確認した。`node --test scripts/secrets.test.mjs` で両環境・両Workerを偽CLIに渡して検証できる。
  - センサー障害は jobs の `sensor_fetch_failed.reason` と `/v1/events` の `dependency_failure`（`messageJa: sensor_fetch_failed: CODE`）に許可済みコードだけを記録する。この診断イベントは `expired` で保存し、push送信しない。Gateway RPC の戻り値を `{ok, reading|reason}` に変更したため、Gateway → Climate の順に両Workerを更新する。DB移行・公開契約の変更は不要。
  - 気象座標が未設定のときは外部取得を行わず、`weather_unconfigured` の完了済み診断1件を保持する（診断保持期限後は再作成可）。毎分の `weather_fetch_failed` は作らない。
  - `workers/climate/test/gateway-rpc.spec.ts` は Home → 別WorkerのGateway → fake SwitchBot の実RPCを検証する。正常なMeter応答は修正前のソースでも保存に成功し、本番のsensor=nullの原因は未確定である。本番反映後は上記の診断コードとデプロイ済みVersion・Bindingを照合する。

### 未実行（担当依頼による禁止）
- 実環境へのデプロイ、Secret 投入、実センサー、IR 送信、OpenAI・Workers AI・FCM の実通信は `NOT_RUN` である。
- `cf ai models list --search llama-3.3-70b --per-page 5` は複数アカウント環境でアカウント未選択のため失敗した（対象アカウントを推定で選択することは行っていない）。

## 未決事項

- 対象 Cloudflare アカウントの確定および Workers AI catalog 上でのモデル提供確認
- 実機エアコンの設定温度範囲（`AC_MIN_C` / `AC_MAX_C`）・刻み（`AC_STEP_C`）・IR 絶対 OFF/ON 仕様の確認
- 実センサーのキャッシュ挙動と更新遅延（`SENSOR_LATENCY_VERIFIED` の検証）
- FCM（FID）の実疎通確認と `FCM_PROJECT_ID` の設定
- OpenAI の利用権限および検証済み単価の設定
- 気象予報用の概略位置（`WEATHER_LATITUDE` / `WEATHER_LONGITUDE`）と利用者による sleep extension の選択
- 一晩を通した実地 QA（オーケストレータ担当）

## 参考リンク

- [Cloudflare Config (`cloudflare.config.ts`)](https://developers.cloudflare.com/cf/projects/cloudflare-config/)
- [Cloudflare CLI Projects](https://developers.cloudflare.com/cf/projects/)
- [Workers AI: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
- [Cloudflare Workers Vitest Integration](https://developers.cloudflare.com/workers/testing/vitest-integration/write-your-first-test/)
- [SwitchBot API (GitHub)](https://github.com/OpenWonderLabs/SwitchBotAPI)
