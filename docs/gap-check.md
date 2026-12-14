# 仕様・UI・実機QA 差分確認

## 対象と検証範囲

正本: `docs/spec/CLIMATE_APP_PLAN.md`（全文）、`docs/spec/DESIGN_REVIEW.md`、`docs/ui-carbon/mock.html`、`docs/ui-carbon/notes.md`、`docs/ui-carbon/states.md`、`docs/qa/device-qa-2026-12-15.md`。

- 対象 commit: `f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd`（確認日: 2026-12-15 JST）
- 実機 QA 記録との相違: [docs/qa/device-qa-2026-12-15.md](/home/watabegg/android-templ/docs/qa/device-qa-2026-12-15.md) の対象 APK は commit `832f451`（release 0.1.0、SHA256 `60d2953d83c5ce26581273e579fe5b313341eae4f7caa1bb9cb4752f1198d88e`）、配備先 `room-climate-production`（05:52 JST 配備版、exact Worker version ID 記載なし）であり、対象 commit とは一致しない。
- 作業範囲: ソースコード変更なし、秘密ディレクトリ・環境変数未読、`docs/reviews` 未読未照合、実機操作なし。
- 実行場所: `/home/watabegg/android-templ` 配下の各対象ディレクトリ
- ログ出力先: `android/build/gap/{preview.log,preview-command.txt,chrome.log,chrome-crops.log,climate-test.log,gateway-test.log,contracts-test.log,android-test.log}`

### 実行コマンドと終了ステータス

| 対象 | 実行コマンド | 終了ステータス | 結果と補足 |
|---|---|---|---|
| Climate テスト | `cd workers/climate && ../../node_modules/.bin/vitest run` | exit 0 | 156 passed / 6 files（初回 `pnpm --filter @room-climate/climate test` は `shared-build-cache` の read-only lock により exit 1） |
| Gateway テスト | `cd workers/switchbot-gateway && ../../node_modules/.bin/vitest run` | exit 0 | 10 passed / 1 file（初回 `pnpm --filter @room-climate/switchbot-gateway test` は runner 前の cache lock（`build-cache launcher: [Errno 30] Read-only file system ... node.lock`）により exit 1 で失敗した。`package.json` の正式な name は `@room-climate/gateway` であり filter 名の誤記も存在するが、それが実際の失敗原因とは言えない） |
| Contracts 検証 | `cd contracts && node validate.mjs` | exit 0 | 20 schemas / 15 operations / 77 fixtures（初回 `pnpm --dir contracts validate` は cache lock により exit 1） |
| Android 単体テスト | `cd android && ./gradlew :app:testDebugUnitTest` | exit 0 | 既存 XML で 34 tests（failures 0 / errors 0）、全タスク `UP-TO-DATE`。今回の新規 34 件実行ではない |
| Android Preview 描画 | `cd android && ~/Android/Sdk/cmdline-tools/latest/bin/android preview render '?:app' --component-tree --output=/home/watabegg/android-templ/android/build/gap/previews <17 --fqn options>` | exit 0 | 17 `@Preview` を描画し 17 pair 画像を生成（`--fqn` 未指定の初回は exit 1、作業ディレクトリ重複で `android/android` が出た初回も exit 1 のため空ディレクトリを削除して再実行）。完全形は `preview-command.txt` |
| Chrome モック撮影 | `/usr/bin/google-chrome --headless=new --no-sandbox --disable-gpu --user-data-dir=/tmp/room-climate-gap-chrome --hide-scrollbars --window-size=1800,6200 --screenshot=/home/watabegg/android-templ/android/build/gap/mock-full.png file:///home/watabegg/android-templ/docs/ui-carbon/mock.html` | exit 0 | 全画面 1800x6200 と各 `.frame` 切り出し 412x915（`--force-device-scale-factor=1`）を生成 |
| 地図公式規約確認 | 公式 URL 参照 | 確認済み | 推測 URL（FAQ/terms）は到達不可のため公式 `tos/` 等へ解決 |

---

## 差分一覧（全22件: High 2 / Medium 17 / Low 3）

### GAP-001

- 種別: テスト不足
- 重要度: high
- タイトル: 同一リリースの実機受入と運用証跡
- 正本箇所: §0 完了定義、R04 / R07 / R09 / R13 / R18 / R20 / R22、D01–D18、§16.3
- 実装箇所: `workers/climate/src/home/service.ts:602`, `workers/climate/src/home/service.ts:1071`, `workers/switchbot-gateway/src/index.ts:64`, `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:39`
- 差分: 実機 QA の APK は `832f451` であり対象 HEAD（`f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd`）と一致しない。QA 記録は D01 一部・D02 許可経路一部・D10 受信トレイのみを実施し、D11/D12/D13/D14/D03/D05/D18 は未実施である。Worker version は `05:52 配備` とだけ記載され exact ID がない。構成コードのセンサー遅延検証（`SENSOR_LATENCY_VERIFIED`）および AC 機器能力の検証ゲート（`AC_CAPABILITY_VERIFIED`、動作モードの `ACTUATION_MODE` とは別）は未検証のまま有効化できない。実配備設定は未照会。
- 具体修正方針: 同一 commit・APK SHA256・exact Worker version ID を固定して再検証する。D11/D12 で取得遅延とキャッシュを観測し、D13/D14 で絶対 IR 操作と純正リモコン OFF 後の再 ON を観測する。自宅位置確定後に D03–D09・D15、一晩の D05/D18、および D16/D17 を実施する。実機検証完了前にゲートフラグを `true` へ変更しない。
- 検証有無: 未実施（実機 QA 未完了）

### GAP-002

- 種別: UI
- 重要度: high
- タイトル: 自宅を地図のピンと二重円で設定
- 正本箇所: ユーザー既知指摘、R03 / R21、§6.1 / §13.1 / §15.2 / §17 P0-8
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:76`, `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:117`, `android/app/src/main/java/dev/roomclimate/data/LocalStore.kt:27`
- 差分: 現行実装は緯度・経度および内外半径の数値入力欄であり、現在地ボタンは入力欄への代入のみで保存は別ボタンになっている。地図表示は存在しない。Carbon 以前の実装が残存している。
- 具体修正方針: 数値座標入力を撤去し、MapLibre Native Android と OpenFreeMap を第一推奨として地図 UI を実装する。地図タップとピン移動、内円 150m・外円 300m の実距離円描画、半径変更に連動した円更新、保存前確認を備える。現在地ボタンはカメラ中心の移動のみを行い自宅を確定せず、ピン選択と保存操作で確定する。正確座標は端末内のみに保存し、概略気象位置の同意は別導線とする。SDK ライフサイクル橋渡し、帰属表示、タイル取得失敗時の再試行を実装する。
- 検証有無: コード不具合（未実装）

### GAP-003

- 種別: 文言
- 重要度: medium
- タイトル: QA-02 テスト通知の題名と遷移
- 正本箇所: QA-02、§14、`docs/ui-carbon/states.md` `setup_perm_test_notif`
- 実装箇所: `workers/climate/src/adapters/fcm.ts:147`, `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:43`, `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:53`
- 差分: FCM payload 生成で `awayEpisodeId=null` が空文字へ変換され、端末側では `episodeId != null` により外出確認用の題名「外出から1時間です」が選択される。`MainActivity` の通知タップ導線も一律で外出確認画面へ遷移する。背景 OS 表示のタイトルはサーバー固定値「空調の確認」になる。
- 具体修正方針: `data` に `kind` を追加してテスト通知専用のタイトルと本文を出し分け、空の `episodeId` は `null` に正規化する。テスト通知のタップ時は診断画面へ遷移させる。foreground・background・locked の各状態で専用コピーを実機確認する。
- 検証有無: コード不具合（QA-02 で実機確認済み、未修正）

### GAP-004

- 種別: 文言
- 重要度: medium
- タイトル: QA-04 自宅未設定を権限不足と表示
- 正本箇所: QA-04、§13.1、`docs/ui-carbon/states.md` `home_auto_permission_missing`
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/HomePresentation.kt:24`, `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:99`
- 差分: `!healthy || !configured` を同一分岐で `home_auto_permission_missing` へ落としているため、全ての位置権限が付与済みであっても自宅位置が未設定なら「権限不足」と表示される。
- 具体修正方針: `homeConfigured` を独立した状態分岐へ分離し、自宅未設定時は専用の短文と地図設定画面への直接導線を出す。権限不足時のみ OS 権限導線を出し、各組み合わせの表示単体テストを追加する。
- 検証有無: コード不具合（QA-04 で実機確認済み、未修正）

### GAP-005

- 種別: 仕様
- 重要度: medium
- タイトル: QA-05 通知表示確認の経路なし
- 正本箇所: QA-05、R06 / R15、§14.2、§19.3-8
- 実装箇所: `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:72`, `workers/climate/src/http/router.ts:6`, `workers/climate/src/home/service.ts:1320`, `contracts/schemas/events.json:79`
- 差分: 端末は `displayed` を Room キャッシュにのみ保存しており、API ルートに表示 ACK エンドポイントが存在しない。サーバーの送信処理は `accepted` と `sentAt` のみを記録し `ackAt` は `null` のままとなる。`UiPresentationTest` は純粋な表示分岐のみを検証している。FCM の `accepted` を表示済みとみなさない現挙動自体は仕様どおり正しい。
- 具体修正方針: 認証付きの `notificationId` と `epoch` 単位の冪等な receipt 契約および durable outbox を追加する。アプリが `notify` を実行した記録とタップ確認を区別する。背景での OS 自動表示は受信 callback の有無が異なるため、証拠がない間は未確認を保持する。履歴へ ACK が反映される統合試験を追加する。
- 検証有無: コード不具合（QA-05 で実機確認済み、未実装）

### GAP-006

- 種別: 仕様
- 重要度: medium
- タイトル: QA-06 外気と概略位置設定
- 正本箇所: QA-06、R12、§4 / §7.2 / §15.2
- 実装箇所: `workers/climate/src/adapters/ports.ts:58`, `workers/climate/cloudflare.config.ts:38`, `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:83`
- 差分: 気象用環境変数の初期値が空であり、天気取得は未設定時に `null` を返す。Android 側は正確位置を端末内に保存するのみで、概略位置・都市選択、外部提供の説明、同期契約が存在しない。実機 QA でも外気が `--` となった。
- 具体修正方針: 自宅座標から勝手に推定せず、本人が選択した都市または丸めた概略位置を明示設定する。v1 の最小対応は運用者が確認済みの概略値を環境変数へ設定して疎通と帰属を確認し、アプリには設定済み・未設定を区別して表示する。アプリ完結にする場合は気象位置契約と短い説明を追加する。
- 検証有無: コード不具合（QA-06 で実機確認済み、未実装）

### GAP-007

- 種別: 仕様
- 重要度: medium
- タイトル: 必要時の1℃設定強化が接続されていない
- 正本箇所: §8.2a、R10 / R13
- 実装箇所: `workers/climate/src/domain/candidates.ts:99`, `workers/climate/src/home/service.ts:596`
- 差分: 候補生成側の `reassertNeeded` オプションは存在するが、`candidateInput` 構築側で値を供給していない。なお、新しい判断による同一 ON の再送自体は実装済みである。
- 具体修正方針: 後続観測で効果を評価し、必要が継続かつ応答既知のときだけ `reassertNeeded` を生成する。`heat` は +1℃、`cool` は -1℃ とし、1時間 2 回・10 分制限・結果不明時の抑止を維持する。設定強化と同一再設定を別の fixture として検証する。
- 検証有無: コード不具合（未接続）

### GAP-008

- 種別: 仕様
- 重要度: medium
- タイトル: 学習モデルの生成・採用経路は部分実装
- 正本箇所: R14、§8.3、T21、F10
- 実装箇所: `workers/climate/src/domain/prediction.ts:97`, `workers/climate/src/home/service.ts:1068`, `workers/climate/src/home/archive.ts:104`
- 差分: `predict` は `insufficient` と `heuristic` のみを返し、`canPromote` は本番から呼ばれていない。`prediction_models` テーブルへの書込みは `restore` のみである。`off_response` の生成および確認済み OFF の入力・学習経路がない。評価記録と介入分離は実装済み。
- 具体修正方針: 基本制御を継続したまま未実装とデータ待ちを区別する。小回帰の訓練、時系列 holdout、3 夜 30 点・baseline 比較・P90 条件、版付き保存とロードを接続する。本人確認 OFF ラベルを得られるまで `off_response` は無効を維持する。昇格の正・負および重複窓のテストを追加する。高度予測を受入の前提条件に新たに加えない。
- 検証有無: コード不具合（部分実装）

### GAP-009

- 種別: 文言
- 重要度: medium
- タイトル: 履歴が判断理由と文脈を失う
- 正本箇所: R15 / R21、§15.2、Carbon `history_reason_*`、§19.3-8
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:169`, `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:202`, `android/app/src/main/java/dev/roomclimate/ui/HomePresentation.kt:39`, `workers/climate/src/home/service.ts:894`, `contracts/schemas/events.json:19`
- 差分: UI は `reasonCode` から粗い固定文を表示しており、`reasonJa` は診断画面のみで使われている。履歴詳細も文脈なしの固定文になっている。見送り（pause・permission・cooldown）は `jobs` の `review` へ保存されるが、`events` API は `decision`/`command`/`notification` のみを返すため、モックにある判断時の室温・快適帯・取得遅延が出ない。
- 具体修正方針: `decisionId` で指示と判断を結合し、判断時のセンサー値・快適帯・鮮度・適用ゲート・実行可否を最小 DTO へ含める。日本語の理由を履歴に出し、内部識別子は診断に保持する。見送り事象を `events` に追加し、provider の理由を実行取消後の事実に合わせる。
- 検証有無: コード不具合（未実装）

### GAP-010

- 種別: UI
- 重要度: medium
- タイトル: 外出詳細が対象episodeの最新推移を取得しない
- 正本箇所: §14.1、Carbon `awayDetailBody`、R06 / R15
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:53`, `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:74`, `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:211`
- 差分: `notification` 遷移時は `status` と `events` のみを再取得し、`Away` 画面は `series` 再取得の対象外になっている。`episode` 引数が未使用で、開始時刻を最新の `lastEvidence` で代用しているため後続の AWAY 更新で出発時刻がずれる。画面の取得経過表示と推移ウィンドウ右肩表記がない。プレビューではキャッシュ済み `series` が偶然存在していた。
- 具体修正方針: `Away` 遷移時に fresh な `status`、直近 1 時間の `series`、対象 `episode` の `startedAt` を照会する。古い通知の `episode` と現在の `episode` を照合し、系列なし・古い・通信失敗を明示して実値補完を禁止する。更新時刻とグラフ期間を表示する。
- 検証有無: コード不具合（未実装）

### GAP-011

- 種別: 仕様
- 重要度: medium
- タイトル: exportの連続ページ取得とレート制限が衝突
- 正本箇所: §11 / §12 / §16.1、T22、R15
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:145`, `workers/climate/src/home/service.ts:1498`, `android/app/src/main/java/dev/roomclimate/data/ClimateApi.kt:58`
- 差分: Android 側は `cursor` を即座に連続 GET する一方、サーバー側は `lastExportAt` から 1000ms 未満のリクエストを 429 で拒否する。1000 件超のローカル低遅延経路では 2 ページ目が失敗する条件にある。静的経路で確認済み、実端末での大量 export は未実施。
- 具体修正方針: read-only ページ取得の間隔を 1 秒以上空けるか、429 に対する有界 backoff を実装する。出力失敗時の途中 JSON を成功扱いしない。1001 件以上および 429 後の再開・正常 JSON 再読込のクライアント統合テストを追加する。
- 検証有無: コード不具合（静的確認のみ、実端末大量 export 未実施）

### GAP-012

- 種別: UI
- 重要度: medium
- タイトル: 接続診断の項目と数値の意味
- 正本箇所: §16.2、Carbon `diagBody` / `diag_key_provider`
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:59`, `contracts/schemas/status.json:169`, `workers/climate/src/home/service.ts:146`
- 差分: 診断画面に `provider` 行がなく、`providerHealth` は名前なしの順番文字列になっている。`dailyAttempts` は `openai + workersAi` の合算、`tokensToday` は `in + out` 合計のみであり、モックの `18/100` や `in/out` 内訳と異なる。`pushHealth` と `fid` の行は `cfg.fid` の全文を表示しているが、モックは末尾のみ表示している。
- 具体修正方針: `lastDecision` の `provider` を `status` DTO へ追加し、`openai` / `workers-ai` / `rule` のラベルを付けて表示する。`decisionCycles / 100` と各 provider の attempt 数を区別し、`tokens` の `in/out` を分離する。FID は末尾のみ表示とし、コピー項目の意図を確認する。
- 検証有無: コード不具合（未実装）

### GAP-013

- 種別: 仕様
- 重要度: medium
- タイトル: 推移の指示件数は期間全体を保証しない
- 正本箇所: §15.2 / §15.3、R15、Carbon `trends_legend_commands`
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:60`, `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:175`, `android/app/src/main/java/dev/roomclimate/data/ClimateApi.kt:54`
- 差分: `events` の取得は初期ページ 50 件のみであり、Trend 画面の指示マーカーと件数は取得済み `events` のみから集計される。7d や 24h 表示では過去の指示が脱落し得るにもかかわらず、表示は「指示 N 回」と断定している。
- 具体修正方針: 期間指定の command query または期間内の `cursor` 走査を実装する。取得途中の場合は「取得済 N 回」など限定表記にし、期間全体の取得確認後のみ総回数を表示する。51 件超・7 日範囲の試験を追加する。
- 検証有無: コード不具合（未実装）

### GAP-014

- 種別: テスト不足
- 重要度: medium
- タイトル: プレビューとアクセシビリティの未検証画面
- 正本箇所: §13 / §15.3、D01 / D16、R21
- 実装箇所: `android/app/src/debug/java/dev/roomclimate/ui/CarbonPreviews.kt:50`, `android/app/src/debug/java/dev/roomclimate/ui/CarbonPreviews.kt:71`, `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:261`
- 差分: 17 Preview のみが存在し、初回 1/4 接続・2/4 地図/座標・3/4 権限、設定の各編集画面、通知トレイ、ホーム以外のダークテーマ、小画面の Preview がない。Setup4 は本番 `SettingsEditor` ではなく複製 `CarbonComfortPreviewContent` を描画している。`PreviewFrame` には戻るアイコンがないが本番 `ClimateRoot` には存在する。D16 実機試験は未実施。
- 具体修正方針: 本番 Composable を渡す Preview を実装担当が追加する（全 4 stage、通常ダークと就寝ライトの分離、各編集画面、大字・小幅）。TalkBack・48dp タップ領域・実機システムバー・日本語長文を D16 で確認する。プレビュー未提供箇所は `BLOCKED` として記録し画像を捏造しない。
- 検証有無: 未実施（プレビュー不足および D16 未実施）

### GAP-015

- 種別: テスト不足
- 重要度: medium
- タイトル: QA-01 トークン秘匿修正の実機回帰未確認
- 正本箇所: QA-01、§13.2、D01 / D09
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:60`
- 差分: 対象 commit では `BasicSecureTextField`（`Hidden`）と `password()` semantics を使用し、接続成功時および破棄時にテキストとクリップボードを消去する実装が入っている。旧 APK では平文露出を実機確認済みだが、修正後の実機回帰証拠がない。未修正コードとは判定しない。
- 具体修正方針: 対象 commit の署名済み APK で入力後・貼付後の `uiautomator` および TalkBack に平文が出ないことを確認する。接続成功・戻る・再起動・クリップボード消去を記録し、秘密値を含む dump を成果物へ保存しない。
- 検証有無: 修正済み実機回帰待ち

### GAP-016

- 種別: テスト不足
- 重要度: medium
- タイトル: QA-03 スクリーンショット制限の範囲修正は再QA待ち
- 正本箇所: QA-03、§13.2、D01 / D16
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:46`, `android/app/src/main/java/dev/roomclimate/MainActivity.kt:19`
- 差分: 対象 commit では `ConnectionForm` の `DisposableEffect` のみで `FLAG_SECURE` を設定し破棄時に `clearFlags` しており、`MainActivity` 全体への指定はない。旧 APK での全画面制限は再現済みだが、修正後の実機確認が未実施。
- 具体修正方針: トークン入力画面のみ制限がかかり、離脱後のホーム・推移・履歴・設定画面が撮影可能であることを同一 APK で確認し、D01 と D16 を再採取する。
- 検証有無: 修正済み実機回帰待ち

### GAP-017

- 種別: UI
- 重要度: medium
- タイトル: 外出確認通知のスイッチがOS全体設定の導線
- 正本箇所: Carbon `settings_away_notif_label`、§14.1、R06
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:219`, `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:107`, `contracts/schemas/settings.json:1`
- 差分: `Toggle` の値が OS の通知権限状態を参照しており、タップ時の遷移先が権限設定画面になっている。サーバー側の外出通知有効・無効の設定値が存在せず（`remindWhenUnknown` とは別）、表示上 OFF に操作しても当該設定は保存されない。
- 具体修正方針: 権限設定への遷移行であればスイッチを chevron と許可状態表示へ変更する。外出通知自体のオン・オフを設けるなら別設定契約を追加してサーバー ACK で確定し、診断通知を一緒に無効化しない。
- 検証有無: コード不具合（仕様・UI 不整合）

### GAP-018

- 種別: 仕様
- 重要度: medium
- タイトル: 運用文書と24時間計測の未完了
- 正本箇所: §16.2 / §16.3 / §18 / §21、R22
- 実装箇所: `workers/climate/src/home/service.ts:612`, `workers/climate/cloudflare.config.ts:17`, `workers/climate/src/home/archive.ts:8`
- 差分: `docs/runbook.md` と `docs/doctor.md` が対象ツリーに未作成であり、QA 記録に 24 時間の CPU・walltime・SQL rows/bytes・neurons の実測値がない。本調査は実配備や秘密値を照会していない。
- 具体修正方針: 運用担当が停止・再開、token 失効、端末交換、Cron 停止、export/restore、pause 後 rollback、provider 変更と watchdog 限界を `runbook` へ記載する。同一 release で 24 時間計測を記録し無料枠見積りと照合する。本担当は指定ファイル以外を作成しない。
- 検証有無: 未実施（文書・実測ともに未完了）

### GAP-019

- 種別: 仕様
- 重要度: medium
- タイトル: 費用カウンターは実usage費用ではなく上限予約
- 正本箇所: §16.3、T23
- 実装箇所: `workers/climate/src/home/service.ts:623`, `workers/climate/src/home/service.ts:649`
- 差分: `costMicroUsd` は最大見積りを加算したまま、`success` 時は実 tokens 加算と `reservedTokens` 解除のみを行い、実 usage の `in/out` 単価で費用を再計算しない。過大見積りにより予算を早く使い切って `rules` へ縮退する可能性がある。最大見積予約の過大評価により早く `rules` へ縮退する可能性はあるが、確認できた範囲は費用計算差分に限られ、配備やアカウント課金は未照会のため課金暴走の有無は立証・断定できない。
- 具体修正方針: `reservedCost` と `actualCost` を分離し、usage 既知時は実 token 単価で精算し、未知または timeout 時は予約を維持する。診断画面と費用上限の意味を明記し、既知 usage 精算・欠測予約・日跨ぎの T23 テストを追加する。
- 検証有無: コード不具合（未実装）

### GAP-020

- 種別: UI
- 重要度: low
- タイトル: 設定タブの独自アイコンが不自然
- 正本箇所: ユーザー既知指摘、Carbon navbar / settings、R21
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:172`
- 差分: 同心円に 8 本線を描画する自作 `Canvas` になっており、ユーザー指摘「見た目として不自然（キモい）」が既知入力として存在する。
- 具体修正方針: Material Symbols の `Settings` / `SettingsOutlined` 等の標準歯車 VectorDrawable へ差し替える。24dp サイズ、選択ピル、ラベル設定のアクセシビリティを維持し、モック側も同じ標準アイコンへ更新することを提案する。
- 検証有無: コード不具合（ユーザー指摘済み）

### GAP-021

- 種別: UI
- 重要度: low
- タイトル: 画面内の配置とモックの細部
- 正本箇所: Carbon mock（`awayDetailBody` / `setup2Body` / `diagBody`）、`docs/ui-carbon/notes.md`
- 実装箇所: `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:212`, `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:277`, `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:81`
- 差分: 外出詳細の「停止」「何もしない」が内容直後に配置され画面下固定から外れている。Setup4 の開始ボタンも中段にあり、progress が連続 1 本・本文 `4/4` でモックの 4 segment・右肩 meta と異なる。診断画面のアクションも内容直後にある。Home と Trend の情報順序は概ね一致し、主数字・快適帯・別軸・欠測・外気破線・3 履歴が揃っている。
- 具体修正方針: 操作行を `Scaffold` の `bottomBar` 等へ配置して本文をスクロール可能にし、キーボードや大字表示で重ならないようにする。初回 4 segment と topbar `4/4` を実装する。本番の戻るボタンは既存で Preview だけ欠けている点をコード不具合と誤認しない。
- 検証有無: コード不具合（軽微なレイアウト差分）

### GAP-022

- 種別: テスト不足
- 重要度: low
- タイトル: QA-07 日本語IMEによるadb入力変換
- 正本箇所: QA-07、D01
- 実装箇所: `docs/qa/device-qa-2026-12-15.md:23`, `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:60`
- 差分: Simeji 有効時に `adb input` がかな変換された。QA 手順内で Gboard へ切り替えて入力し、作業後に Simeji へ復元済み。アプリ実装の不具合ではない。
- 具体修正方針: QA 前に IME を確認し、許可された入力手段を使用し、終了時に元の IME へ復元する運用手順として扱い、アプリ変更は不要とする。
- 検証有無: 解決済み（QA 手順上の注意）

---

## UI比較表（17 pair + 元17 preview + 未提供 BLOCKED）

異なる fixture 数値、システムバー（モックのみ存在）、時刻・欠測・件数の相違、およびダークと睡眠の組合せは既知条件であり、ピクセル一致は主張しない。Android 元画像 1082x2402 を 412x915 へ縮小し、左に Carbon モック・右に Android を並べて比較した。

| 画面 / 状態 | 比較画像（左:モック / 右:Android） | 元 Android Preview | 順序・レイアウト・文言・アイコン・状態の所見 |
|---|---|---|---|
| home (normal) | `android/build/gap/compare-home.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonHomePreview_0.png` | 情報順序は概ね一致。主数字・快適帯・外気・3履歴あり。下部ナビの設定アイコンが自作8本線（GAP-020）。 |
| dark | `android/build/gap/compare-dark.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonSleepPreview_0.png` | 比較対象として Sleep Preview を流用。通常モードの独立したダーク Preview は未提供。 |
| sleep | `android/build/gap/compare-sleep.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonSleepPreview_0.png` | 就寝プロフィールの期限表記と専用帯を表示。ライトテーマでの就寝 Preview は未分離。 |
| away | `android/build/gap/compare-away.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonAwayPreview_0.png` | 外出中表示と自動操作停止の案内が一致。 |
| paused | `android/build/gap/compare-paused.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonPausedPreview_0.png` | 一時停止状態と再開導線の配置が一致。 |
| offline | `android/build/gap/compare-offline.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonOfflinePreview_0.png` | 通信不通のフット注記を表示し操作を抑止。 |
| stale | `android/build/gap/compare-stale.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonStalePreview_0.png` | センサー鮮度切れ時の保留（hold）表示を確認。 |
| trends-6h | `android/build/gap/compare-trends-6h.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonTrendPreview_0.png` | 6h セグメント、帯、別軸、欠測、外気破線、指示マーカーを表示。件数は取得済み `events` 依存（GAP-013）。 |
| trends-24h | `android/build/gap/compare-trends-24h.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonDayPreview_0.png` | 24h 推移を表示。50件ページ上限による過去指示脱落の懸念あり（GAP-013）。 |
| trends-7d | `android/build/gap/compare-trends-7d.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonWeekPreview_0.png` | 7d 推移を表示。同上（GAP-013）。 |
| history | `android/build/gap/compare-history.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonHistoryPreview_0.png` | 履歴一覧を表示。判断理由が固定文で文脈欠落（GAP-009）。 |
| settings | `android/build/gap/compare-settings.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonSettingsPreview_0.png` | 設定項目を表示。外出確認通知スイッチが OS 権限画面への導線になっている（GAP-017）。 |
| away-detail | `android/build/gap/compare-away-detail.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonAwayDetailPreview_0.png` | 停止・何もしないボタンが画面下固定ではなく内容直後（GAP-021）。更新時刻・期間右肩なし（GAP-010）。 |
| setup-comfort | `android/build/gap/compare-setup-comfort.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonSetupPreview_0.png` | 複製 `CarbonComfortPreviewContent` を描画。連続 1 本バー・本文 4/4 でモックの 4 segment と異なる（GAP-014, GAP-021）。 |
| diagnostics | `android/build/gap/compare-diagnostics.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonDiagnosticsPreview_0.png` | provider 行欠落、attempts/tokens 合算、FID 全文露出、ボタン位置が内容直後（GAP-012, GAP-021）。 |
| large | `android/build/gap/compare-large.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonLargePreview_0.png` | `fontScale=1.5f` のホーム表示を確認。他画面の大字 Preview はなし。 |
| unknown | `android/build/gap/compare-unknown.png` | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonUnknownPreview_0.png` | `outcome_unknown` 状態と結果確認導線を表示。 |
| morning (pair 対象なし) | 比較 pair なし | `android/build/gap/previews/dev/roomclimate/ui/CarbonPreviewsKt/CarbonMorningPreview_0.png` | 朝の記録単体 Preview のみ描画確認。対応するモック frame なし。 |
| 未提供プレビュー群 | — | なし | **BLOCKED**: 初回 1/4（接続）・2/4（地図/座標）・3/4（権限）、設定の各編集画面、通知トレイ、ホーム以外のダークテーマ、小画面（360dp 等）は Preview 未提供のため比較不可。 |

---

## 地図実装の推奨方針と公式根拠

- **第一推奨**: **MapLibre Native Android** + **OpenFreeMap**（確認日: 2026-12-15）。
- **API キーと課金アカウント**: OpenFreeMap の public instance は登録・API キー・課金アカウントが不要で無料利用でき、Native Android でも同一スタイル（`https://tiles.openfreemap.org/styles/liberty`）を使用できる。Google Maps Android SDK は billing 有効プロジェクトと API キーが必要なため本案では使わない。
- **可用性と規約**: OpenFreeMap には SLA（可用性保証）がない。サービス停止時でも端末に保存済みの自宅ピン座標を失わず在宅観測を継続できる設計にする。地図上の帰属表示（`© OpenMapTiles`, `Data from OpenStreetMap` へのリンク、および OpenFreeMap 表示推奨）を消さない。v1 ではオフラインタイルダウンロードを使用しない（将来利用時は 1 download あたり 3000 tiles / 50MB、並列 4、固有 User-Agent、ユーザー明示開始の規約に従う）。
- **SDK ライフサイクルと実距離円**: Compose の `AndroidView` から `MapView` のライフサイクルを橋渡しする。ピンはドラッグ可能な `SymbolLayer` / GeoJSON で実装し、内円（150m）・外円（300m）は `CircleLayer` のピクセル半径ではなく測地的ポリゴンを生成して `FillLayer` / `LineLayer` で描画する。
- **操作分離**: 現在地ボタンはカメラ中心の移動のみを行い自宅を確定しない。ピン選択と保存操作によって自宅座標を確定する。
- **非推奨・規約区別**: `osmdroid` は 2024-11-20 に archived となり更新がないため新規の第一推奨にしない。OSM 標準タイルは無制限無料配信の保証ではなく bulk/offline 禁止等の独自規約があり、別提供者である OpenFreeMap の規約とは区別して扱う。

| 対象 | 公式 URL（確認日: 2026-12-15） | 要点 |
|---|---|---|
| Google Maps Android SDK | [公式情報](https://developers.google.com/maps/documentation/android-sdk/get-api-key) | billing 有効 project + API key 必要。本案では不採用 |
| MapLibre Native Android | [公式情報](https://maplibre.org/maplibre-native/android/examples/) | BSD 2-Clause。`org.maplibre.gl:android-sdk:<version>`。採用時に stable 互換 version を固定 |
| MapLibre Quickstart | [公式情報](https://maplibre.org/maplibre-native/android/examples/getting-started/) | `MapView` + 任意 `styleURL`。Compose `AndroidView` から lifecycle 橋渡し |
| MapLibre Draggable Marker | [公式情報](https://maplibre.org/maplibre-native/android/examples/styling/draggable-marker/) | draggable `SymbolLayer` / GeoJSON。円は半径 m から測地的ポリゴン生成 |
| OpenFreeMap | [公式情報](https://openfreemap.org/) | public instance 無料、登録・API key 不要。帰属 `©OpenMapTiles`, `Data from OpenStreetMap`。SLA なし |
| OpenFreeMap Mobile | [公式情報](https://openfreemap.org/quick_start/) | `https://tiles.openfreemap.org/styles/liberty`。帰属リンク維持、OpenFreeMap 表示推奨 |
| OpenFreeMap Terms | [公式情報](https://openfreemap.org/tos/) | 規約最終 2026-11-24。v1 は offline 不使用。停止時も既保存ピンを保持 |
| osmdroid | [公式情報](https://github.com/osmdroid/osmdroid) | 2024-11-20 archived / 更新なし |
| OSM Tile Policy | [公式情報](https://operations.osmfoundation.org/policies/tiles/) | 標準 tile は無制限無料保証ではない。OpenFreeMap 規約とは別 |

---

## 自動テスト照合表（T01–T30）

以下の `PASS` は自動テスト範囲のみの判定であり、実機動作や完全な仕様網羅を意味しない。

| 仕様 ID | 実装 `file:line` | テスト `file:line` | 判定 | 残りと補足 |
|---|---|---|---|---|
| T01 | `workers/climate/src/domain/candidates.ts:25`; `workers/climate/src/domain/events.ts:20` | `workers/climate/test/domain.spec.ts:158,213` | PASS | 季節・日中・就寝・境界・dwell |
| T02 | `workers/climate/src/home/service.ts:975` | `workers/climate/test/providers.spec.ts:46` | 部分 | LEAVING と `set` 選択のみ。AWAY および `off` 選択の独立実行ケース未確認 |
| T03 | `workers/climate/src/home/service.ts:786,1007` | `workers/climate/test/providers.spec.ts:62`; `workers/climate/test/service.spec.ts:106` | PASS | 毎分正常更新と revision 分離 |
| T04 | `workers/climate/src/home/service.ts:679` | `workers/climate/test/service.spec.ts:90,555` | PASS | slot 重複と古い tick 復旧 |
| T05 | `workers/climate/src/home/service.ts:873` | `workers/climate/test/service.spec.ts:90` | PASS | review / threshold coalesce |
| T06 | `workers/climate/src/domain/candidates.ts:79` | `workers/climate/test/domain.spec.ts:167`; F11 | PASS | 同一設定の後日再送。実機 D14 は別 |
| T07 | `workers/climate/src/home/service.ts:76,482` | `workers/climate/test/service.spec.ts:113,158` | PASS | 期限切れ予約・応答 unknown・recovery 模擬 |
| T08 | `workers/climate/src/home/service.ts:975,510` | `workers/climate/test/providers.spec.ts:80`; `workers/climate/test/service.spec.ts:158` | PASS | inference / command fence |
| T09 | `workers/climate/src/adapters/decision.ts:95` | `workers/climate/test/providers.spec.ts:111` | PASS | 401/429/timeout/refusal/incomplete |
| T10 | `workers/climate/src/adapters/decision.ts:26,166` | `workers/climate/test/providers.spec.ts:160` | PASS | 無効 JSON / unknown 候補 fallback |
| T11 | `workers/climate/src/home/service.ts:748`; `workers/switchbot-gateway/src/switchbot.ts:1` | `workers/climate/test/service.spec.ts:195`; `workers/switchbot-gateway/test/gateway.spec.ts:67,94,121` | PASS | 値・HTTP・provider 状態・`measuredAt=null` |
| T12 | `workers/climate/src/adapters/ports.ts:58`; `workers/climate/src/home/service.ts:931` | `workers/climate/test/domain.spec.ts:176` | 部分 | 候補に天気入力がない純粋試験。collect 側の期限切れ・欠測統合は未確認 |
| T13 | `workers/climate/src/domain/presence.ts:106` | `workers/climate/test/service.spec.ts:329` | PASS | snapshot / seq / epoch / 古い HOME |
| T14 | `workers/climate/src/domain/time.ts:1`; `workers/climate/src/domain/presence.ts:137` | `workers/climate/test/domain.spec.ts:178`; `workers/climate/test/service.spec.ts:353`; `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:44,61` | PASS | 日跨ぎ・壁時計と monotonic |
| T15 | `workers/climate/src/domain/presence.ts:73` | `workers/climate/test/service.spec.ts:371,393,506,571` | PASS | 固定期限・revoke・12h 上限 |
| T16 | `workers/climate/src/home/service.ts:1212`; `workers/climate/src/adapters/fcm.ts:133` | `workers/climate/test/service.spec.ts:425`; `workers/climate/test/fcm.spec.ts:127` | PASS | 帰宅直前・OAuth 中帰宅 |
| T17 | `workers/climate/src/home/service.ts:1240`; `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:66` | `workers/climate/test/service.spec.ts:434,555`; `workers/climate/test/fcm.spec.ts:66` | 部分 | サーバー重複・失効 FID・期限あり。端末 notification 重複と古い tap の統合試験なし |
| T18 | `workers/climate/src/http/router.ts:1`; `workers/climate/src/index.ts:9` | `workers/climate/test/contracts.spec.ts:83,105`; `workers/switchbot-gateway/test/gateway.spec.ts:137,150,162` | PASS | Bearer・巨大 body・任意 deviceId・公開 fetch 拒否 |
| T19 | `workers/climate/src/home/service.ts:299` | `workers/climate/test/service.spec.ts:208` | PASS | version conflict / replay |
| T20 | `workers/climate/src/home/service.ts:289`; `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:155` | `workers/climate/test/service.spec.ts:113`; `android/app/src/test/java/dev/roomclimate/ApiTransportTest.kt:32,48`; `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:91` | 部分 | 旧 intent 照会あり。実端末 offline 復帰・制御 queue 不再生は D06 待ち |
| T21 | `workers/climate/src/domain/prediction.ts:97`; `workers/climate/src/home/service.ts:1071` | `workers/climate/test/domain.spec.ts:137,189,240`; `workers/climate/test/service.spec.ts:461` | 部分 | 欠測・outlier・介入分離あり。`canPromote` の 3 夜 30 非重複点の正ケース・境界、実学習経路なし（GAP-008） |
| T22 | `workers/climate/src/home/archive.ts:8`; `workers/climate/src/home/repository.ts:441` | `workers/climate/test/contracts.spec.ts:146`; `workers/climate/test/service.spec.ts:274,529` | 部分 | migration / CSV / JSON / restore 模擬あり。Android 多頁 export（GAP-011）、live backup/restore 未実施 |
| T23 | `workers/climate/src/home/service.ts:612`; `workers/climate/src/adapters/decision.ts:83` | `workers/climate/test/providers.spec.ts:179,199,220` | 部分 | 回数・token・欠測 usage・breaker。実 usage 費用精算なし（GAP-019） |
| T24 | `workers/climate/src/home/service.ts:1041`; `workers/switchbot-gateway/src/index.ts:64` | `workers/climate/test/service.spec.ts:224`; `workers/switchbot-gateway/test/gateway.spec.ts:137` | PASS | monitor / shadow / pause / staging |
| T25 | `workers/climate/src/home/service.ts:402,510` | `workers/climate/test/service.spec.ts:132,158` | PASS | busy / late generation |
| T26 | `workers/climate/src/home/service.ts:741`; `workers/climate/src/adapters/io.ts:1` | `workers/climate/test/service.spec.ts:309`; `workers/climate/test/providers.spec.ts:214` | PASS | 遅着 collection / binding 期限。実通信切断 D12 は別 |
| T27 | `workers/climate/src/home/service.ts:289,452` | `workers/climate/test/service.spec.ts:113` | PASS | payload conflict / expiry / replay 優先 |
| T28 | `workers/climate/src/home/service.ts:695,402` | `workers/climate/test/service.spec.ts:238,257` | PASS | FCM / cleanup / core DB 障害注入 |
| T29 | `workers/climate/src/domain/presence.ts:73` | `workers/climate/test/service.spec.ts:371,446` | PASS | 00:03 / 夜中帰宅 / 明示 pause |
| T30 | `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:97`; `workers/climate/src/home/service.ts:336` | `workers/climate/test/service.spec.ts:289,571`; `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:98`; `android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:59` | 部分 | server ACK/revision と純粋 eligibility 試験。Compose 操作中の通信断と設定 ACK 喪失は統合未確認 |

---

## 制御 fixture 照合表（F01–F16）

以下の `PASS` は候補生成・評価の自動試験範囲のみであり、実機動作の PASS を意味しない。

| Fixture ID | 実装箇所 | 自動テスト | 判定 | 残りと補足 |
|---|---|---|---|---|
| F01 | `workers/climate/src/domain/candidates.ts:94` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `heat19 seed22` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F02 | `workers/climate/src/domain/candidates.ts:83` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `heat24 off` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F03 | `workers/climate/src/domain/candidates.ts:94` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `cool28 seed27` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F04 | `workers/climate/src/domain/candidates.ts:83` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `cool24 off` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F05 | `workers/climate/src/domain/candidates.ts:71` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `heat` 帯内・未較正 `hold` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F06 | `workers/climate/src/domain/candidates.ts:71` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `cool` 帯内・未較正 `hold` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F07 | `workers/climate/src/domain/candidates.ts:49` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `heat` heuristic 条件の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F08 | `workers/climate/src/domain/candidates.ts:49` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | 短窓 `hold` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F09 | `workers/climate/src/domain/candidates.ts:49` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `cool` heuristic 条件の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F10 | `workers/climate/src/domain/candidates.ts:71` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | 人工 `calibrated`/`off_response` 入力の候補のみ。runtime 生成未実装（GAP-008） |
| F11 | `workers/climate/src/domain/candidates.ts:79` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | 同設定再送・新判断の許可を検証。実機 D14 は未実施 |
| F12 | `workers/climate/src/domain/candidates.ts:27` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `allowed=false` 代表。`paused` は T24、`unknown` は T13/T15 で補助 |
| F13 | `workers/climate/src/domain/events.ts:63`; `workers/climate/src/domain/candidates.ts:83` | `workers/climate/test/domain.spec.ts:61-135,200` | PASS（自動試験） | 湿度 75% 15min の候補と、追加 assert（`workers/climate/test/domain.spec.ts:200`）を検証。実機動作は未検証 |
| F14 | `workers/climate/src/domain/candidates.ts:33` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | 8min stale `hold` の候補・評価リテラル期待値を検証。実機動作は未検証 |
| F15 | `workers/climate/src/domain/candidates.ts:33`; `workers/switchbot-gateway/src/switchbot.ts:96` | `workers/climate/test/domain.spec.ts:61-135` | PASS（自動試験） | `timestamp_unknown`、`measuredAt=null` fixture を検証。外部実機仮定は未検証 |
| F16 | `workers/climate/src/home/service.ts:1055`; `workers/climate/src/domain/prediction.ts:128` | `workers/climate/test/domain.spec.ts:137`; `workers/climate/test/service.spec.ts:461` | PASS（自動試験） | 介入タグ分離・別集計および実 SQL 評価を検証。実機動作は未検証 |

---

## 実機 QA 照合表（D01–D18）

| QA ID | 実装箇所 | 自動テスト | 判定 | 状況と残り |
|---|---|---|---|---|
| D01 | `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:261`; `android/app/src/main/java/dev/roomclimate/MainActivity.kt:19` | `android/app/src/test/java/dev/roomclimate/CarbonCopyTest.kt:9` / Preview Setup4 のみ（実導入自動なし） | BLOCKED | 旧 APK で部分 PASS。自宅 B5 未設定、証跡画像なし、QA-01 / QA-03 指摘あり。修正 HEAD での再 QA 未実施 |
| D02 | `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:94`; `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:20` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:15`（OS 許可操作の自動なし） | NOT_RUN | 旧 APK で precise・background・通知許可のみ部分 PASS。approximate および拒否ケース未実施 |
| D03 | `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:43,74`; `android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:1` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:15,23,33`（実地自動なし） | NOT_RUN | QA 記録に実施証拠なし |
| D04 | `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:15,53` | T15 / T17 と presence 純粋関数（OS Doze 自動なし） | NOT_RUN | QA 記録に実施証拠なし |
| D05 | `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:15`; `workers/climate/src/domain/presence.ts:73` | T15 / T29（実時計一晩なし） | NOT_RUN | QA 記録に実施証拠なし |
| D06 | `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:86`; `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:150` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:33,54` / T20 部分 | NOT_RUN | QA 記録に実施証拠なし |
| D07 | `android/app/src/main/java/dev/roomclimate/presence/PresenceReceivers.kt:25`; `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:53`; `android/app/src/main/java/dev/roomclimate/data/TokenVault.kt:27` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:44` / T22（実再起動なし） | NOT_RUN | QA 記録に実施証拠なし |
| D08 | `android/app/src/main/java/dev/roomclimate/presence/PresenceReceivers.kt:25`; `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:53` | force-stop / task swipe / process kill 別ケースの自動なし | NOT_RUN | QA 記録に実施証拠なし |
| D09 | `android/app/src/main/java/dev/roomclimate/data/TokenVault.kt:27`; `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:42` | T13、`android/app/src/test/java/dev/roomclimate/ApiTransportTest.kt:57` は URL 検査のみ（Keystore 失効実機自動なし） | NOT_RUN | QA 記録に実施証拠なし |
| D10 | `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:40`; `workers/climate/src/adapters/fcm.ts:133` | T17 / `android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:80` は表示分岐のみ | FAIL | 旧 APK で受信・トレイ表示のみ部分 PASS。QA-02 / QA-05 未解消。locked・拒否時未実施 |
| D11 | `workers/switchbot-gateway/src/index.ts:19` | T11 / `workers/switchbot-gateway/test/gateway.spec.ts:121`（実温度遅延自動なし） | NOT_RUN | QA 記録に実施証拠なし |
| D12 | `workers/switchbot-gateway/src/index.ts:19`; `workers/climate/src/home/service.ts:741` | T11 / T26（実切断なし） | NOT_RUN | QA 記録に実施証拠なし |
| D13 | `workers/switchbot-gateway/src/index.ts:45` | `workers/switchbot-gateway/test/gateway.spec.ts:77` の絶対 command mapping のみ | NOT_RUN | QA 記録に実施証拠なし |
| D14 | `workers/climate/src/domain/candidates.ts:79` | T06 / F11（実機再 ON なし） | NOT_RUN | QA 記録に実施証拠なし |
| D15 | `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:211`; `workers/climate/src/home/service.ts:1220` | T16 / T17（通知から実 IR 停止なし） | NOT_RUN | QA 記録に実施証拠なし |
| D16 | `android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:75`; `android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:70` | Preview17 / `UiPresentationTest`（TalkBack 実機なし） | NOT_RUN | 大字・ダーク PNG はソフトウェア Preview のみ。実機 D16 未実施（GAP-014） |
| D17 | `workers/climate/src/index.ts:9`; `workers/switchbot-gateway/cloudflare.config.ts:8` | T18 / T24（実 URL / namespace 分離試験なし） | NOT_RUN | QA 記録に実施証拠なし |
| D18 | `workers/climate/src/home/service.ts:679,842` | T04 / T05 / T09 / T24（実時計一晩なし） | NOT_RUN | QA 記録に実施証拠なし |

---

## 仕様チェック表（§19.3 / §15.3 / §13 / §14 / §16）

### §19.3 受入不変条件（8項目）

| 項目 | 実装根拠 | 自動検証 | 残り（対応 GAP） |
|---|---|---|---|
| 1. 不在/離脱/明示UNKNOWN/明示pause下で新規自動指示を dispatch しない | `workers/climate/src/home/service.ts:975,1041` | T02（部分）, T24, F12 | AWAY / `off` 選択の独立実行ケース、実機 D03/D15（GAP-001） |
| 2. Sensor 取得成功を新測定成功、送信受付を実運転観測として扱わない | `workers/climate/src/home/service.ts:748`; `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:233` | T11 | 実機 D11/D12/D13（GAP-001） |
| 3. provider を切り替えても 1 の条件と温度・回数・機器範囲を迂回しない | `workers/climate/src/adapters/decision.ts:26,166` | T09, T10, T23, T24 | 実機一晩 D18（GAP-001） |
| 4. 実行中に状態が変われば未送信の古い判断を棄却する | `workers/climate/src/home/service.ts:1007` | T02, T03, T08 | 実機確認（GAP-001） |
| 5. `commandId` 重複排除と後の新しい同一設定の判断を混同しない | `workers/climate/src/domain/candidates.ts:79` | T06, F11 | 実機 D14（GAP-001） |
| 6. 障害復旧・再デプロイ・バックアップ復元で古い IR 指示を再生しない | `workers/climate/src/home/service.ts:679`; `workers/climate/src/home/archive.ts:8` | T04, T07, T22 | 実機 D06/D07/D08、live restore（GAP-001） |
| 7. 就寝プロフィールが在宅を新しく観測したという意味にはならない | `workers/climate/src/domain/presence.ts:73`; `android/app/src/main/java/dev/roomclimate/ui/HomePresentation.kt:33` | T15, T29 | 実機 D18（GAP-001） |
| 8. グラフ・統計・通知は実測/指示/推定/不明を区別する | `android/app/src/main/java/dev/roomclimate/ui/HomePresentation.kt:17`; `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:233` | `android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt` | 通知表示確認経路（GAP-005）、履歴文脈（GAP-009）、Trend 件数表記（GAP-013） |

### §15.3 表示ルール（6項目）

| 項目 | 実装根拠 | 自動検証 | 残り（対応 GAP） |
|---|---|---|---|
| 最後の指示と実運転状態の未確認表示・補助推定ラベル | `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:89-102` | `android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt` | 実機スクリーンショット比較による Fable 仕様差分確認 |
| 架空の節約額表示の禁止と観測値・指示ベース統計の表示 | `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:89-102` | 専用表示テストなし（コード・Preview 静的確認のみ。F16 は予測の介入タグと MAE 別集計のテストであり UI 表示の直接検証ではない） | 実機表示確認 |
| 取得時刻と測定時刻の区別および詳細の配置 | `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:55`（`timestamp_unknown`） | `android/app/src/test/java/dev/roomclimate/CarbonCopyTest.kt:9` | 外気欠測時の概略位置設定（GAP-006）、履歴文脈（GAP-009） |
| 温度・湿度の別軸表示、欠測の非補完、長期の min/max と件数 | `android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:49,75-94,140-172` | `android/app/src/test/java/dev/roomclimate/UiPresentationTest.kt:92`（gap） | 50 件超の期間全体件数保証（GAP-013） |
| 折返し・大字・ダーク・読み上げ要約・touch target・色非依存 | `android/app/src/debug/java/dev/roomclimate/ui/CarbonPreviews.kt:50-75`; `android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:106`（`contentDescription`）; `android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:111-120` | 2 Preview のみ | 未提供 Preview 追加と実機 D16（GAP-014） |
| 推論プロバイダー・tokens・SQL・lease 等の診断画面への分離 | `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:59-79` | 画面の内部情報配置を検証する専用テストなし（`android/app/src/test/java/dev/roomclimate/CarbonCopyTest.kt:9` は Carbon 文字列と書式引数の取り込み比較のみ） | 実機表示確認、診断項目差分（GAP-012） |

### §13 アプリ基盤・位置・セキュリティ

| 項目 | 実装根拠 | 自動検証 | 残り（対応 GAP） |
|---|---|---|---|
| アプリ基盤（minSdk 26 / SDK バージョン固定、単一 module 内で package を `ui` / `data` / `presence` / `notifications` / `sync` に分離、explicit component / 通知は `FLAG_IMMUTABLE`・Geofence PendingIntent は API 31+ で `FLAG_MUTABLE` 例外） | `android/app/build.gradle.kts:11-47`; `android/app/src/main/java/dev/roomclimate/presence/PresenceReceivers.kt:25-32`; `android/app/src/main/AndroidManifest.xml:24-48` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt`（11件） | 実機 D04 / D07 / D08（GAP-001） |
| 位置権限（`precise` → `background` 順、拒否時も観測可、`fresh` 位置 `null` 許容、15 分 Work 補助） | `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:94-115`; `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:20-23,57-83`; `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:13-32,53-65` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt`（OS 許可操作・Doze 自動なし） | D02 拒否 / approximate、D04 / D05 実機、自宅未設定表示（GAP-004） |
| DirectBoot 対象外と再起動復旧 | `android/app/src/main/java/dev/roomclimate/presence/PresenceReceivers.kt:25-32`; `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:53-65` | `android/app/src/test/java/dev/roomclimate/PresenceAndTimeTest.kt:44`（実再起動なし） | 実機 D07（GAP-001） |
| 秘密値保護（AES-GCM / Keystore / `noBackup`、backup 除外、`FLAG_SECURE`） | `android/app/src/main/java/dev/roomclimate/data/TokenVault.kt:15-34`; `android/app/src/main/java/dev/roomclimate/data/LocalStore.kt:11-30,71-72`; `android/app/src/main/res/xml/backup_rules.xml:1`; `android/app/src/main/res/xml/data_extraction_rules.xml:1` | 専用自動検証なし（コード静的確認のみ。T13・`android/app/src/test/java/dev/roomclimate/ApiTransportTest.kt` は対象外であり instrumented test なし） | QA-01 / QA-03 の対象 commit 実機回帰（GAP-015, GAP-016） |
| オフライン cache・ACK 確定と古い命令の不再生 | `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:34-41,97-119,122-164` | T20 / T30（部分）、`android/app/src/test/java/dev/roomclimate/ApiTransportTest.kt` | 外出詳細の最新推移取得（GAP-010）、export 連続取得 429 衝突（GAP-011） |

### §14 通知

| 項目 | 実装根拠 | 自動検証 | 残り（対応 GAP） |
|---|---|---|---|
| 外出 60 分基準と帰宅直前抑止 | `workers/climate/src/home/service.ts:1212`; `workers/climate/src/adapters/fcm.ts:133` | T16 | 実機 D15（GAP-001） |
| 通知文言・テスト通知・古い episode | `workers/climate/src/adapters/fcm.ts:147`; `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:43` | T17（部分） | QA-02 テスト通知題名と遷移（GAP-003）、古い episode 照合（GAP-010） |
| FID 登録・OAuth・TTL・重複・失効 | `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:58,66`; `workers/climate/src/home/service.ts:1240` | T16, T17（部分） | 端末側重複と古い tap の統合試験（GAP-001） |
| 通知表示確認（receipt）と設定スイッチ | `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:72`; `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:219` | なし | QA-05 表示確認経路（GAP-005）、スイッチと OS 権限導線の分離（GAP-017） |

### §16 運用・診断・計測

| 項目 | 実装根拠 | 自動検証 | 残り（対応 GAP） |
|---|---|---|---|
| 認証・入力上限・運用失効 | `workers/climate/src/http/router.ts:1`; `workers/climate/src/home/service.ts:1494` | T18 | 実機 D09/D17（GAP-001） |
| 診断表示・監視限界 | `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:59` | Preview 描画 | provider 行・attempts/tokens 分離・FID 末尾のみ（GAP-012） |
| 回数・tokens・費用上限 | `workers/climate/src/home/service.ts:612,649` | T23（部分） | 実 usage 費用精算（GAP-019） |
| 24 時間計測と運用文書（runbook/doctor） | `workers/climate/cloudflare.config.ts:17` | なし | `runbook.md` / `doctor.md` 作成と 24h 計測（GAP-018） |

---

## 修正しない方がよい差分（意図的な限界）

`docs/spec/DESIGN_REVIEW.md` の維持された判断および設計上の境界に基づき、以下は意図的な限界として変更しない。ただし、未実施の実機 QA（D01–D18）そのものを意図的限界として免除するものではない。

1. **実運転状態と電力量の不明**: 電力量計および空調の実稼働フィードバックがない構成のため、真の稼働状態・節約金額・電力量を断定表示しない（`docs/spec/DESIGN_REVIEW.md` §4, §6）。
2. **`timestamp_unknown` の best-effort 扱い**: 測定時刻不明の通常 Meter 値を自動無効にせず、通信状態・値・機器状態に基づく運用仮定のもとで制御に利用し、架空の `measuredAt` を生成しない（`docs/spec/DESIGN_REVIEW.md` §4 CTRL-03）。
3. **bounded sleep と在宅観測の区別**: 就寝プロフィールの延長は有界な運用上の許可であり、在宅を新しく観測したという意味にはしない（`docs/spec/DESIGN_REVIEW.md` §2）。
4. **スマホ置き外出・force-stop・Doze の限界**: 端末を家に置いたままの外出や、ユーザーによる `force-stop` 中の無人復旧、Doze による遅延は別ケースとして扱い、常時稼働を保証しない（`docs/spec/DESIGN_REVIEW.md` §2）。
5. **Exactly-once 不可と送信不明時の再送禁止**: 外部 API との exactly-once を約束せず、`outcome_unknown` 時に旧コマンドを自動再送しない（`docs/spec/DESIGN_REVIEW.md` §3）。
6. **純正リモコン OFF 後の新判断による再 ON**: 手動 OFF を永久停止の意思と解釈せず、cooldown 後の新しい判断として必要な再設定を許可する（`docs/spec/DESIGN_REVIEW.md` §4）。
7. **未較正 OFF モデルの未使用**: 温度推移から推定した OFF を真の教師ラベルにせず、確認済み OFF モデルが較正されるまで節電 OFF に使わない（`docs/spec/DESIGN_REVIEW.md` §4）。
8. **Cloudflare 全障害時の fallback 不可**: 単一クラウド基盤障害時のローカル直接制御フォールバックは持たない（`docs/spec/DESIGN_REVIEW.md` §3 構成前提）。
9. **常時 GPS・多ユーザー・Queue 等の非追加**: 常時 GPS、常時 Foreground Service、複数ユーザー、Cloudflare Queue 等の追加基盤を入れない（`docs/spec/DESIGN_REVIEW.md` §2, §3）。
10. **Carbon 正式変更による通常画面の簡素化**（`docs/ui-carbon/notes.md` §2）: 測定品質詳細や内部コード（`reasonCode`、`fid` 等の詳細診断値）を通常画面から診断画面へ寄せた Carbon の正式変更は維持し、通常画面へ戻さない。
