# Android ADR (2026-12-15)

## 状態
- 担当範囲は `android/` と Android ADR。日付は 2026-12-15。
- 単一アプリ構成で `compileSdk = 37`、`targetSdk = 37`、`minSdk = 26`、Compose と `StateFlow` を採用している。
- ビルド構成は AGP 9.2.1 + Gradle 9.4.1 + Kotlin 2.3.10（`jvmTarget = JVM_17`）で、JDK 25 起動と Room 生成を確認済み。
- `contracts/schemas` から Kotlin 型を生成しており、契約自体は変更していない。

## 判断
- **グラフ**: Compose `Canvas` を採用し、3系列の小パネル（欠測切断、min/max/count、許容帯と指示マーカー、TalkBack 要約）を実装する。Vico 3.4.0 stable は[公式リリース](https://github.com/patrykandpatrick/vico/releases/tag/v3.4.0)で確認済みだが、今回の3パネルでは追加依存を増やさない。
- **FCM**: Firebase BoM 35.3.0 / Messaging 26.0.3 stable（[公式リリースノート](https://firebase.google.com/support/release-notes/android)）、FID/`onRegistered`、FID の manifest opt-in を採用する。`google-services.json` が無い場合は `BuildConfig.FCM_ENABLED` と `fcmAutoInit`（auto-init と service の有効化）を `false` にし、構成後に有効化する。
- **同期境界**: presence と朝の任意フィードバックのみ専用 outbox で自動配送し、手動操作と pause/resume/settings は自動配送せずサーバー ACK で確定する。`PresenceReducer` は座標を受け取らず、ローカルの距離・精度（`MAX_LOCATION_AGE_MS = 120_000L`、`DWELL_MS = 300_000L`、`LEAVING_MS = 600_000L`）のみで判定する。
- **秘密情報とバックアップ**: `TokenVault` は Android Keystore の `AES/GCM/NoPadding` 鍵で暗号化し、`noBackupFilesDir` の `bearer.enc` に保存する。DataStore と Room も `noBackup` とし、バックアップ二形式で除外する。
- **release 署名**: 外部ファイル方式（`externalRelease`）とし、鍵は未生成。Gradle property（`releaseStoreFile` 等）または環境変数（`ROOM_CLIMATE_STORE_FILE` 等）が未設定の場合は unsigned となる。

## 実装と検証
- `android/app/build.gradle.kts` で `dependencyLocking { lockAllConfigurations() }`、Room スキーマ出力先（`$projectDir/schemas`）、unit test 用 `contractsDir` を設定済み。
- `TokenVault.kt` で Keystore 鍵生成・AES-GCM 暗号化/復号（鍵欠損・破損・OS 鍵無効化時は `null` を返し再セットアップ扱い）を実装済み。
- `PresenceRules.kt` で `PresenceReducer`、`PresenceRow.observation()`（同一ブート内 `elapsedRealtime` 判定）、`presenceBatch()` を実装済み。
- `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug :app:assembleRelease`（1m24s、unit test 18件全成功、fixture 77件）と `apkanalyzer`（min26/target37、release `debuggable=false`、FCM auto-init=false、release debug injection resource なし）を確認済み。端末実行・API接続・実機 QA は未実施。

## 残る確認
- オーケストレータ担当の以下 QA は未実施: 機器インストール、FCM 実表示、実地 Geofence、Doze、夜間実時計 QA。
- release 署名用の鍵生成、および環境変数・Gradle property の設定。
- `google-services.json` 配置後の FCM 有効化確認。
