# Android 実装担当からの中間報告

対象: Room Climate。実機へのインストール・実 API 接続はオーケストレータ担当。

## 変更ファイル

- `android/`: Gradle wrapper/catalog/lock、単一 app module、Compose UI、生成 DTO、API、Keystore、DataStore/Room、在宅・通知・同期、単体テスト。
- `docs/adr/0002-android-foundation.md`: Canvas、FCM、保存・同期・署名の判断（Gemini 執筆後にコードと照合）。
- `contracts/CHANGE_REQUESTS.md`: AND-API-01（既存 schema/OpenAPI/fixture は変更なし）。

## 要件と実装箇所

| 要件 | 実装 | 自動テスト / 実機 QA |
|---|---|---|
| R02, R21 | `app/build.gradle.kts`, `ui/`, `res/values/strings.xml` | build/lint / D01,D16 は実機待ち |
| R03–R05, R20 | `presence/PresenceController.kt`, `PresenceRules.kt`, `PresenceReceivers.kt` | `PresenceAndTimeTest` (T13,T14) / D02–D09 は実機待ち |
| R13 | `data/TimeRules.kt`, `ui/SettingsAndSetup.kt`, `ClimateRepository.session` | 日跨ぎ・固定期限・12h上限 (T14,T15,T29 の端末側) / D04,D05,D18 待ち。lease 発行の最終判断は server |
| R15 | `ui/HomeAndHistory.kt`, `TrendScreen.kt`, `DiagnosticsScreen.kt` | DTO fixture 全件 round-trip・不正 body 拒否 (T11,T18) / D16 待ち。AND-API-01 の集計は未実装 |
| R06 | `notifications/ClimateMessagingService.kt`, `ui/AwayScreen` | 重複タグ・期限を実装 / D10,D15 待ち。60分期限・episode の生成は server |
| R08,R18 | `data/ClimateRepository.kt`, `ClimateApi.kt` | `ApiTransportTest`, offline 操作判定・期限テスト (T07,T19,T20,T27,T30 の端末側) |
| R16,R17,R20 | `data/TokenVault.kt`, `LocalStore.kt`, `res/xml/` | 秘密・backup 経路をコード確認 / D07,D09 待ち |

## 動作上の要点

- 150m 内側 dwell 5分、300m 外側 exit で leaving、10分で away。fresh location の最大 age は2分、精度と半径を比較。中間帯・null/timeout は HOME を更新しない。
- epoch/sequence と presence 行を Room transaction で保存。最新 snapshot と記録専用 history を分離、recordedEventIds のみ ACK。boot を跨ぐ古い age は失効扱い。
- 離脱・権限喪失は expedited 配送（quota 不足時に通常 work）。API26–30 の互換用 foreground 通知は配送中だけで、常時サービス・GPS は使用しない。
- pause/resume/mode/settings は ACK + revision/version で確定。手動指示を遅延配送キューに入れない。同時操作は端末でも待ちキューに入れない。
- command 応答喪失は同じ Idempotency-Key と本文で最大1回照合。commandId 判明後は GET。ID 不明の永続記録は、serverTime が intent の31秒後以降であることを確認して同じ要求の結果だけを照合（server は期限切れ新規 intent を拒否）。
- 朝の任意フィードバックのみ、制御と別の専用 outbox でオフライン保存・後送。
- 全表示コピーは `res/values/strings.xml`。トークン欄は完全非表示、コピー不可、該当 clipboard を貼付け後・離脱時に消去。復号失敗は再設定へ戻せる。

## 構成と再生成

- SDK: `/home/watabegg/Android/Sdk`（gitignore 対象の `android/local.properties`）。compile/target 37、min26。
- Firebase 構成: `android/app/google-services.json`（gitignore）。無い場合は FCM 無効、同ファイルを正規に配置して再ビルドすると有効。
- release 署名: `releaseStoreFile/releaseStorePassword/releaseKeyAlias/releaseKeyPassword` または `ROOM_CLIMATE_STORE_FILE/ROOM_CLIMATE_STORE_PASSWORD/ROOM_CLIMATE_KEY_ALIAS/ROOM_CLIMATE_KEY_PASSWORD`。鍵は `android/` 外に置く。未設定時は unsigned。
- DTO 再生成: `python3 android/tools/generate_dtos.py`。schema hash の検査と fixture テストで契約との差分を検知。
- 日本語コピー再取り込み: `python3 android/tools/import_copy.py`。アプリ固有キーは保持し、UI 担当の同名キーを更新。
- debug applicationId: `dev.roomclimate.debug`、release: `dev.roomclimate`。両方を同じ backend に登録すると単一 epoch 契約により片方が失効するため、debug は staging で使用。

## 残項目・判断事項

- NOT_RUN: 実 API 疎通、Pixel 6a 導入、通知表示、precise/background 拒否、再起動/復旧、実地 Geofence、Doze、一晩、大フォント/TalkBack とモックの実機比較。
- 未設定: Firebase 構成・release 署名鍵。Android 側で秘密値・鍵は作成していない。
- 未実装: 在宅期間内の逸脱分数・外出区間・期間全体の指示総数（AND-API-01）。現契約で得られない数値を表示しない。export UI は JSON のみ（API の CSV は DTO fixture で確認）。
- 判断依頼: AND-API-01 を v1 契約へ追加するか、推移の集計範囲を現表示で受け入れるか。主要な在宅/停止/同期機能の未決事項なし。

## 最終検証結果

実行ディレクトリ: `/home/watabegg/android-templ/android`。

- `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug :app:assembleRelease --console=plain` → **終了コード 0** (`BUILD SUCCESSFUL`, 1m24s)。指定の3ターゲットはすべて成功。
- Kotlin unit **18 tests / failures 0 / errors 0**。`contracts/fixtures` **77件**から valid request/response/query の decode→encode、主要な invalid body、現在の schema hash を確認。
- `apkanalyzer manifest print` / `aapt2 dump resources` → **0**。両 APK は min26/target37、release は debuggable=false、release に debug 注入リソースなし。FID opt-in=true、auto-init=false（Firebase 構成なし）。
- `apksigner verify --print-certs app-debug.apk` → **0**（標準 debug 署名）。release は unsigned。
- lint: error **0**。未使用の UI 共通コピーと依存更新案などの warning は残る。実機 QA の成功とは区別。
- 最終ログ: `/home/watabegg/android-templ/android/build-final.log`（gitignore 対象）。

APK:

| 種類 | 絶対パス | SHA-256 |
|---|---|---|
| debug | `/home/watabegg/android-templ/android/app/build/outputs/apk/debug/app-debug.apk` | `0620d1f283c92eb2088da8687d1c173acf648d1928af164291f834eee747a8b5` |
| unsigned release | `/home/watabegg/android-templ/android/app/build/outputs/apk/release/app-release-unsigned.apk` | `f53eadfb9166cb5ca85088a1b3301ec8d36a3b59905cd40e79205d3854587c9a` |

lint レポートの正本: `/home/watabegg/android-templ/android/app/build/reports/lint-results-debug.html`。
`html-report-delivery` の読み取り専用確認では、このパスに対応する private HTTPS Serve handler が無いため閲覧 URL なし。Serve 設定は変更していない。

コード変更なしでの再確認:

```bash
cd /home/watabegg/android-templ/android
./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug
```
