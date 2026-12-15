# Temp Manage

Temp Manage は、SwitchBot（ハブ・温湿度計・IR 登録済みエアコン）を経由して、在宅中だけエアコンを自動調整する本人専用・1端末・1自宅向けの Android アプリおよび Cloudflare Workers バックエンドです。就寝中や在宅中の暑さ・寒さを防ぎつつ、外出中は自動操作を行わない設計になっています（`applicationId` は旧名由来の `dev.roomclimate`、Worker 名も `room-climate-*` を使用しています）。

## できること

### ホーム（リモコン）
- 現在の室温・湿度と、エアコンの状態を1行で表示します（例: 「暖房 24℃ 運転中」「停止中」）。
- 暖房 / 冷房の切り替え、16–32℃（1℃刻み）の温度設定、主ボタン（「暖房をつける」「冷房をつける」「止める」）による手動操作が可能です。運転中に温度 − / ＋ を連続操作した場合は、最後の操作から 1.5 秒後に1回だけ送信します。
- 「おまかせ」スイッチで自動調整のオン / オフ（サーバー側の pause / resume）を切り替えられます。

### 記録タブ
- 6時間 / 24時間 / 7日間の室温・湿度・外気温のグラフを表示します。
- 実行された指示、変更なしの判断、通知などの履歴を確認できます。

### 設定タブ
- **自宅と位置情報**: 地図上で自宅のピンを指定し、在宅・離脱の2つの半径を設定します。
- **快適帯・就寝時間**: 季節ごとの日中・就寝時の快適帯と就寝時間を設定します。
- **動作モード・通知・気象**: 動作モード（観測のみ / 自動など）、通知設定、気象用の位置情報（概略座標、同意制）を管理します。
- **その他**: 接続設定、診断、朝の体感記録、データとライセンスの確認ができます。

### 通知と警告
- 警告は行動が必要なときだけ1件表示します（温湿度計の値が15分以上届かない、接続不可、認証失効、権限喪失）。
- 外出から1時間後の確認通知（FCM）やテスト通知に対応しています。

## 構成

Android アプリ、公開用の Climate Worker、内部用の SwitchBot Gateway Worker、および共通の契約定義（`contracts/`）で構成されています。

```
+---------------------------+
|     Android App           |
|  (Kotlin / Compose)       |
|  - Geofence 在宅判定       |
|  - Keystore トークン保管   |
|  - FCM 通知受信            |
+-------------+-------------+
              | HTTPS (Bearer Token)
              v
+---------------------------+       OpenAI Responses API
|  workers/climate          | ----> (失敗時: Workers AI -> ルール)
|  (公開 Climate Worker)     |
|  - Durable Object (SQLite)| ----> Open-Meteo (概略座標同意時)
|  - 毎分 Cron              |
+-------------+-------------+
              | Service Binding (WorkerEntrypoint RPC)
              v
+---------------------------+       SwitchBot API v1.1 (HMAC)
|  workers/switchbot-gateway| ----> SwitchBot ハブ / 温湿度計 / エアコン
|  (内部 Gateway Worker)     |
|  ※ 公開 URL 無効           |
+---------------------------+
```

- **`android/`**: Kotlin + Jetpack Compose 製アプリ（`minSdk 26`、`targetSdk` / `compileSdk 37`、Java 17）。WorkManager、Room、DataStore、Android Keystore（トークン保管）、Geofence による在宅判定、FCM、MapLibre Native + OpenFreeMap（API キー不要の地図）を使用。アイコンは Google Material Symbols Rounded（[android/THIRD_PARTY_ICONS.md](android/THIRD_PARTY_ICONS.md)）を使用しています。
- **`workers/climate/`**: Bearer トークン認証の公開 HTTP API（`/v1/status`、`/v1/events`、presence、commands、settings など。詳細は [contracts/openapi.yaml](contracts/openapi.yaml)）。Durable Object（SQLite）の `Home` に状態を保存し、毎分の Cron で温湿度取得と判断を行います。
- **`workers/switchbot-gateway/`**: SwitchBot API v1.1（HMAC 署名）を呼び出す内部 Worker です。`workers/climate/` から Service Binding（`WorkerEntrypoint` RPC）でのみ呼び出され、`workers.dev` や公開 URL は無効化されています。
- **`contracts/`**: OpenAPI 3.1 と JSON Schema、fixtures、`validate.mjs` を配置しています。`scripts/generate-contracts.mjs` により Ajv standalone バリデータと TypeScript 型を `workers/climate/src/generated/` へ生成します。
- **ビルド・配備**: Cloudflare の `cf` CLI 1.1.0（`cloudflare.config.ts` の `defineConfig`）を使用します。`staging`（`ACTUATION_MODE=fake`、実機に送信しない）と `production`（`live`）の2環境があります。

## 動作の仕組み（自動調整の判断の流れ）

1. **毎分の状態取得**: Cron により Gateway 経由で温湿度を取得します。
2. **定常設定で運転を続ける**: 在宅許可やセンサーの鮮度を確認し、快適帯内の目標室温に学習した補正値を足した定常設定 S* で運転します。補正値は推定外の停止区間を除き、直近24時間の同一設定で60分以上運転した後の「設定温度−室温」の中央値を毎時保存し、観測が30分未満なら前回値を使います（初回は暖房+1℃、冷房−1℃）。S* は整数に丸め、快適帯と16–32℃の機器範囲に収めます。
   - 暖房で5分以上寒い場合は S* で ON。運転中の設定が S* 未満なら直接 S* に戻し、S* 以上なら20分以上待ち、直近15分で室温が0.2℃も上がっていないときだけ1℃強めます。上限は日中が帯上限+1℃、就寝中は帯上限です。
   - 暖房が S* 以上で、寒いまま約15分で0.5℃以上下がったら、前回の指示から15分後に同じ設定で一度だけ ON を再送します。上限でも室温が上がらない場合は60分間隔で再送します。就寝中に帯外の設定が残っていれば、手動操作後2時間と送信間隔15分を守って S* に戻します。
   - 5分以上暑い場合は、設定が S* を超えていれば S* に戻し、それ以下なら30分ごとに1℃弱めます。就寝・起床・快適帯の変更時にも、運転中ならルールで S* に整えます。冷房では上下を逆に判定します。
   - 省エネ停止は、停止中の冷え方・暖まり方（coast）と3時間先までの外気予報から判断します。暖房では全時点で帯下限+0.5℃以上、冷房では帯上限−0.5℃以下を保てる場合にルールで停止し、途中の就寝・日中の帯切替も確認します。推定や予報が甘く外れた場合に備え、冷え方には下限を設け、外気は予報と現在値の厳しいほうを使います。就寝中は同じ夜に1回まで、日中は6時間に1回までです。就寝中の帯外停止にも同じ予測と回数制限を適用します。日中の帯外停止は、帯下限の設定で30分以上たっても室温が帯上限+0.5℃を超える従来条件を維持します。
   - coast は既存の熱モデルの学習完了を待たず、停止後10分以降の観測と、同じ運転設定から離れる方向に45分で1.5℃以上動いた推定外停止の観測から毎時学習します。推定外停止は暖房・冷房と補正値の学習から除きます。有効な観測が60分未満なら前回の値を保持し、初回の値がない場合や予報が3時間分ない場合は省エネ停止しません。`GET /v1/optimizer` で leak・使用分数・180分以内の帯外到達見込みを確認できます。
3. **快適帯内の判断**: `OPTIMIZER_MODE=ai`（既定）では、任意の操作を選べるときだけ、60分に1回まで AI に判断を求めます。候補ごとの予想定常室温（設定−補正値）も渡すため、熱モデルの予測がない場合も判断できます。`rules` では常にルールで決めます。
   - 呼び出し順序: OpenAI Responses API（`OPENAI_MODEL`、既定 `gpt-6.1-sol`、`store: false`、`json_schema` 出力）→ 失敗時は Workers AI（`WORKERS_AI_MODEL`、既定 `@cf/meta/llama-3.3-70b-instruct-fp8-fast`）→ ルール。
   - AI の自由文はそのまま表示せず、テンプレート日本語に変換して扱います（OpenAI の出力は検査付きで使用）。
   - OpenAI は単価設定（`OPENAI_INPUT_MICRO_USD_PER_MILLION` / `OPENAI_OUTPUT_MICRO_USD_PER_MILLION`）が `0` の場合は呼び出しません（価格不明を無料扱いしないため）。日次上限として `DAILY_TOKEN_LIMIT` と `DAILY_COST_LIMIT_MICRO_USD` を設けています。
4. **実行制限と履歴**: 自動調整では直近1時間の送信を合計4回までに制限し、帯外からの復帰用に1回分を残します。任意操作は1時間に1回までです。自動 ON 後2時間は停止を控え、自動 OFF 後は帯外の回復が必要になるまで待ち、60分は再始動を控えます（強い寒さ・暑さでは20分で再始動できます）。手動操作後2時間は任意操作と帯切替による調整を控え、帯外の回復は続けます。操作を見送った理由と再開見込みを履歴に残します。
5. **エアコン制御と状態推定**: エアコン能力は `AC_MIN_C=16`、`AC_MAX_C=32`、`AC_STEP_C=1` を前提とし、`AC_CAPABILITY_VERIFIED` を Climate と Gateway の両方で `"true"` にしないと手動・自動とも全操作が拒否されます。SwitchBot IR の `setAll`（温度, モード[暖房5 / 冷房2], 風量1, on）と `turnOff` を送信します。IR は送信のみで実際の運転状態は観測できないため、アプリの状態表示は最後に受理された指示に基づく推定値です。
6. **位置情報の扱い**: 自宅の正確な座標は端末内だけに保存し、サーバーへは送信しません。気象取得用の位置情報は、同意後に小数2桁へ丸めた概略座標を送信します。

## 必要なもの

- **Node.js**（TypeScript を直接読み込めるバージョン）
- **pnpm** `10.28.2`（`packageManager` 指定）
- **cf CLI**（`devDependencies` の `cf` `1.1.0`）
- **Cloudflare アカウント**（Workers、Durable Objects、Workers AI）
- **SwitchBot アカウント**（API トークン / シークレット、温湿度計、ハブ、IR 登録済みエアコン）
- **Firebase プロジェクト**（FCM 用。サービスアカウントの `client_email` / `private_key`）
- **OpenAI API キー**（任意。無い場合は Workers AI → ルールの順でフォールバック）
- **Android 開発・動作環境**: Android SDK（`compileSdk 37`）、JDK 17 以上、Android 8.0（API 26）以上の端末

## セットアップ

### 1. 依存関係のインストール

```bash
pnpm install
```

### 2. Workers の設定と秘密値

`workers/climate/cloudflare.config.ts` と `workers/switchbot-gateway/cloudflare.config.ts` を開き、環境に合わせて値を書き換えます。
- Gateway: `AC_*`（Climate と同じ値）など
- Climate: `FCM_PROJECT_ID`、`AC_*`（`AC_MIN_C`、`AC_MAX_C`、`AC_STEP_C`、`AC_CAPABILITY_VERIFIED`）など

秘密値はコマンド引数や履歴に残さないよう、標準入力から JSON を渡すスクリプトで登録します。

```bash
node scripts/secrets.mjs <staging|production> climate
# 入力する JSON キー: APP_TOKEN, OPENAI_API_KEY, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY

node scripts/secrets.mjs <staging|production> gateway
# 入力する JSON キー: SWITCHBOT_TOKEN, SWITCHBOT_SECRET, SWITCHBOT_METER_ID（温湿度計のデバイス ID）, SWITCHBOT_AC_ID（エアコンの仮想リモコン ID）
```

- 初回配備で秘密値が必要な場合は、`cf deploy` の `--secrets-file`（権限 `600` で保管した JSON ファイル）を使用します。
- 複数アカウントを持つ Cloudflare トークンを使用する場合は、`CLOUDFLARE_ACCOUNT_ID` を設定してください。

### 3. Android アプリの設定

1. Firebase コンソールから `google-services.json` を取得し、`android/app/google-services.json` に配置します（Git 管理外）。
2. リリース署名を行う場合は、環境変数 `ROOM_CLIMATE_STORE_FILE`、`ROOM_CLIMATE_STORE_PASSWORD`、`ROOM_CLIMATE_KEY_ALIAS`、`ROOM_CLIMATE_KEY_PASSWORD`（または Gradle プロパティ `releaseStoreFile` 等）を設定します。
3. 依存関係は `gradle.lockfile` で固定されています。依存を更新する場合は `--write-locks` を付けて実行してください。

### 4. 初回起動の流れ

1. アプリを起動し、接続先 URL と `APP_TOKEN` を入力します（トークンは Keystore に保存され、入力画面はスクリーンショット不可になっています）。
2. 位置情報（「常に許可」）と通知の権限を許可します。
3. 設定タブから自宅の場所を地図で指定し、快適帯や就寝時間を設定します。
4. 最初は「観測のみ」の状態で挙動を確認し、問題なければ自動調整へ切り替えることを推奨します。

## 開発コマンド

リポジトリ直下で以下のコマンドを実行できます。

```bash
# 型チェックとテスト（workerd バンドル上でバリデータが動くかの回帰テストを含む）
pnpm typecheck
pnpm test

# 契約定義からのコード生成と検証
pnpm generate
node contracts/validate.mjs

# 配備前の構成チェック
pnpm doctor
# (実体は node scripts/doctor.mjs)

# Android のユニットテスト・Lint・リリースビルド
cd android && ./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleRelease
```

## デプロイ

ビルドのみの確認を行った後、`--apply` を付けて Gateway → Climate の順に配備します。`production` も同様です。

```bash
# ビルドのみ
node scripts/deploy.mjs staging

# 配備実行（Gateway -> Climate）
node scripts/deploy.mjs staging --apply
```

ログのリアルタイム確認には `cf` CLI を使用します。

```bash
cf observability tail --worker <worker 名>
```

> [!CAUTION]
> ロールバック制約: Durable Object データベースの v2 migration を適用した後は、v1 のビルドへ戻すことができません（詳細は [docs/runbook.md](docs/runbook.md) を参照してください）。

## ディレクトリ構成

- `android/` : Android アプリ本体（Kotlin / Jetpack Compose）
- `workers/climate/` : 公開 Climate Worker（HTTP API、Durable Object、Cron、AI 判断）
- `workers/switchbot-gateway/` : 内部 Gateway Worker（SwitchBot API v1.1 連携）
- `contracts/` : OpenAPI 3.1 定義、JSON Schema、fixtures、検証スクリプト
- `scripts/` : 契約生成（`generate-contracts.mjs`）、構成チェック（`doctor.mjs`）、秘密値登録（`secrets.mjs`）、配備（`deploy.mjs`）
- `docs/` : 仕様書、運用手順書、ADR

## ドキュメント

- [docs/spec/CLIMATE_APP_PLAN.md](docs/spec/CLIMATE_APP_PLAN.md) : アプリ仕様
- [docs/spec/DESIGN_REVIEW.md](docs/spec/DESIGN_REVIEW.md) : 設計レビュー
- [docs/runbook.md](docs/runbook.md) : 運用手順（停止、デプロイ、ロールバック、秘密値更新、ログ確認）
- [docs/doctor.md](docs/doctor.md) : `pnpm doctor` のチェック内容
- [docs/adr/0001-backend-runtime.md](docs/adr/0001-backend-runtime.md) : バックエンドランタイム選定の ADR
- [AGENTS.md](AGENTS.md) : コーディングエージェント向けの作業ルール（`CLAUDE.md` は同じファイルへのシンボリックリンク）

## 現状と制限

2026-12-15 時点の状況は以下のとおりです。

- **確認済み（実機 Pixel 6a / Android 17 および本番環境）**: 手動操作、OpenAI による判断、テスト通知、地図での自宅表示、トークンの非露出。
- **未確認**: 快適帯の外での自動 ON / OFF の実発生、Geofence の実地での在宅 / 外出切り替え、一晩を通した動作、24時間の負荷・費用計測、TalkBack 対応。
- **利用形態**: 公開リポジトリですが本人専用・1端末・1自宅の構成であり、汎用のマルチユーザー対応は行っていません。
