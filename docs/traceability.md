# Room Climate 要求対応表

本章では、対象コミット `f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd`（2026-12-15 JST）における必須仕様 R01–R22 の実装状況、自動テストの対応範囲、実機 QA の実施状況、および残存する差分を整理する。

判定にあたっては、以下の原則を適用している。

1. **旧 QA の部分 PASS を対象 commit の PASS としない**: 実機 QA の唯一の根拠は `docs/qa/device-qa-2026-12-15.md` であり、記録されている APK は `release 0.1.0`（commit `832f451`、SHA256 `60d2953d83c5ce26581273e579fe5b313341eae4f7caa1bb9cb4752f1198d88e`）である。したがって、旧 APK で一部 PASS した項目であっても、対象 commit（`f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd`）での再検証が完了するまでは PASS とみなさない。
2. **自動テストの成功を完全仕様カバーと同一視しない**: Climate（156 passed / 6 files）、Gateway（10 passed / 1 file）、Contracts（20 schemas / 15 operations / 77 fixtures）、Android（既存 34 unit test の XML 結果再利用、UP-TO-DATE 確認）の成功は自動検証範囲に限られる。実機操作、OS 権限、物理的な IR 反応、実時計での一晩運転は自動テストで代替できない。

なお、下表におけるテストファイル名の短縮表記は、以下のディレクトリを基準とする。

- TypeScript テスト（`*.spec.ts`）: `workers/climate/test/`
- Android テスト（`*Test.kt`）: `android/app/src/test/java/dev/roomclimate/`

---

### 要求対応一覧（R01–R22）

| Requirement | 実装箇所 | 自動テスト | 実機QA | 状態 PASS/FAIL/BLOCKED/NOT_RUN | 差分/残り |
|---|---|---|---|---|---|
| R01 本人専用/1端末/1自宅 | workers/climate/src/home/service.ts:196; workers/climate/src/index.ts:45; android/app/src/main/java/dev/roomclimate/data/LocalStore.kt:12 | T13/T18; workers/climate/test/service.spec.ts:329, workers/climate/test/contracts.spec.ts:83 | D01旧APK一部。対象commit未実施 | NOT_RUN | 単一home/epoch、ログインなし。最終release照合GAP-001 |
| R02 Compose Android | android/app/build.gradle.kts:11; android/app/src/main/java/dev/roomclimate/MainActivity.kt:19 | 34 unit既存結果再利用、Preview17再描画 | D01旧release APK hashあり。HEAD APK未実施 | NOT_RUN | インストール証跡が832f451、GAP-001 |
| R03 端末位置/座標秘匿 | android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:74; android/app/src/main/java/dev/roomclimate/data/LocalStore.kt:18; contracts/schemas/presence.json:1 | android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:15,23; T13 | D01自宅スキップ/B5 | FAIL | 端末内判定実装、ユーザー必須地図UX未実装GAP-002/006 |
| R04 在宅限定自動操作 | workers/climate/src/domain/presence.ts:44; workers/climate/src/domain/candidates.ts:27; workers/climate/src/home/service.ts:1008 | T02/T15/T24/T25, F12 | D03/D06/D13/D18未実施。自宅未確定 | BLOCKED | コードgateあり、実地在宅・IRと同一release受入GAP-001 |
| R05 帰宅前起動なし | workers/climate/src/domain/candidates.ts:27; android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:46 | T13/T15/T24, F12 | D03未実施/自宅B5 | BLOCKED | 接近経路なし、実地未検証GAP-001/002 |
| R06 外出1h確認通知 | workers/climate/src/home/service.ts:1240; workers/climate/src/adapters/fcm.ts:133; android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:207 | T16/T17; android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:80 | D10一部受信PASS、QA02/05、D15未実施 | FAIL | GAP-003/005/010/017。自動OFFなしは実装済み |
| R07 純正OFF後の必要再ON | workers/climate/src/domain/candidates.ts:79; workers/climate/src/home/service.ts:1038 | T06/F11 | D14未実施 | NOT_RUN | 永久dedupなし。IR実反応GAP-001、強化経路GAP-007 |
| R08 明示pause | workers/climate/src/home/service.ts:336; android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:143; android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:97 | T24/T30; android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:36 | 通信断/実制御下pauseは未実施 | NOT_RUN | ACK確定あり。Compose通信断回帰GAP-014/001 |
| R09 毎分温湿度取得 | workers/climate/src/index.ts:47; workers/climate/src/home/service.ts:741; workers/switchbot-gateway/src/switchbot.ts:1 | T04/T11; workers/climate/test/gateway-rpc.spec.ts:8 | 旧APK実データ21.4℃/33%表示。D11/D12未実施 | NOT_RUN | 測定時刻unknown維持。連続/遅延QA GAP-001 |
| R10 30min/変化判断 | workers/climate/src/home/service.ts:827; workers/climate/src/domain/events.ts:20 | T01/T03/T04/T05/T06; F01–F16 | D18未実施 | NOT_RUN | 共通cycle/gateあり。GAP-007/001 |
| R11 OpenAI→WorkersAI→rules | workers/climate/src/adapters/decision.ts:83; workers/climate/src/home/service.ts:955 | T09/T10/T23/T24 | 実provider fallbackのQA記録なし、D18未実施 | NOT_RUN | 故障注入PASS。実grant/model利用はこのQA記録から判定不可。GAP-001/019 |
| R12 外気/湿度/短予報 | workers/climate/src/adapters/ports.ts:58; workers/climate/src/home/service.ts:931; android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:99 | T12は部分、contract天気型 | QA06外気-- | FAIL | GAP-006。正確自宅を勝手に転送しない |
| R13 就寝専用帯/予測/継続 | workers/climate/src/domain/presence.ts:73; workers/climate/src/domain/time.ts:1; workers/climate/src/domain/prediction.ts:19 | T14/T15/T21/T29; F05/F06/F07/F09 | 就寝帯表示のみ旧QA。D05/D18未実施、B5 | BLOCKED | 有界lease/heuristicあり。実一晩GAP-001、高度学習GAP-008 |
| R14 部屋の応答学習評価 | workers/climate/src/domain/prediction.ts:97; workers/climate/src/home/service.ts:1071 | T21/F16 (部分); F10は人工入力 | 夜間/確認OFFラベル収集QAなし | FAIL | GAP-008。介入分離済、モデル生成/採用未接続 |
| R15 閲覧/欠測/指示/理由/通知 | android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:140; android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:70; workers/climate/src/home/service.ts:1371 | android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:92; T11/T22; android/app/src/test/java/dev/roomclimate/CarbonCopyTest.kt:9 | ホーム実データのみ。QA05/06、D16未実施 | FAIL | GAP-005/009/010/011/012/013。欠測切断/外気推定/別軸実装済み |
| R16 SwitchBot秘密値WorkersSecrets | workers/switchbot-gateway/cloudflare.config.ts:17; workers/switchbot-gateway/src/index.ts:23; android/app/src/main/java/dev/roomclimate/data/TokenVault.kt:15 | T18; workers/switchbot-gateway/test/gateway.spec.ts:150,162 | D09/D17未実施 | NOT_RUN | secret binding構成確認。APK/配備secret実体未照会。QA01はGAP-015 |
| R17 個人Bearer | workers/climate/src/index.ts:9; android/app/src/main/java/dev/roomclimate/data/ClimateApi.kt:33 | T18/contracts.spec.ts:83,105 | D09/D17未実施 | NOT_RUN | SHA256+timingSafeEqual/DO前認証あり。token entropy/実失効未確認GAP-018 |
| R18 障害時再送/古い判断防止 | workers/climate/src/home/service.ts:65,452,975; android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:155 | T02/T07/T08/T20/T25/T26/T27/T28/T30 | D04/D06–09/D12未実施 | NOT_RUN | ソフトウェアgateあり、実通信復帰GAP-001/014 |
| R19 monitor/shadow/auto境界 | workers/climate/src/home/service.ts:1041; workers/switchbot-gateway/src/index.ts:64; android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:269 | T24; workers/switchbot-gateway/test/gateway.spec.ts:137 | D01旧APK観測のみで開始。一晩未実施 | NOT_RUN | fake/live二重gate。最終release未QA GAP-001 |
| R20 再起動/権限/失効/復元 | android/app/src/main/java/dev/roomclimate/presence/PresenceReceivers.kt:25; android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:53; android/app/src/main/java/dev/roomclimate/data/TokenVault.kt:27 | T13/T14/T22; android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:44,54 | D07/D08/D09未実施 | NOT_RUN | restore/epoch/noBackupあり。実OS復旧GAP-001/015/016 |
| R21 日本語/Carbon/実機 | android/app/src/main/res/values/strings.xml:1; android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:172; android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:76 | android/app/src/test/java/dev/roomclimate/CarbonCopyTest.kt:9/UiPresentationTest15/Preview17。D16代替不可 | QA01–07、D16未実施 | FAIL | GAP-002/003/004/009/012/014/015/016/017/020/021 |
| R22 差分/独立review/実機QA | docs/gap-check.md; docs/traceability.md; docs/qa/device-qa-2026-12-15.md:9 | T01–T30対応はgap-check表、全受入を満たす意味ではない | D01/D02/D10のみ一部、他未実施 | NOT_RUN | 本2文書作成。独立レビュー別担当作業中、docs/reviews未読/非編集、同一release統合判定待ちGAP-001/018 |
