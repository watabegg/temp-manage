# Android UI 担当・Astra 実装中間報告

対象は `android/` のみ。本担当は git commit を実行していない。

- `ui/Theme.kt`, `Glyphs.kt`, `ClimateRoot.kt`: Astra のライト/ダーク色、文字階層、等幅数字、12/16dp 角丸、48dp 操作領域、固定4項目ナビ、朝の記録への導線。
- `ui/HomeAndHistory.kt`, `HomePresentation.kt`: ホームの3指標→6時間グラフ→自動調整→最後の指示→停止指示、判断/指示/通知の3タブ、外出詳細、朝の任意時刻・メモ。英字理由コードは日本語へ対応付け、診断だけに生コードを表示。
- `ui/TrendScreen.kt`: 6h/24h/7d、室温/外気/湿度の別パネル、日中/就寝の段差帯、外気破線、湿度青線、ひし形、欠測斜線・切れ目、最小/最大/件数、読み上げ要約。応答に時間枠自体が無い場合も欠測として残す。
- `ui/SettingsAndSetup.kt`, `DiagnosticsScreen.kt`, `ClimateViewModel.kt`: 設定一覧から編集、初回設定6手順（初期選択は観測のみ）、接続診断、更新中の操作抑止、画面復帰とデータ再取得。
- `tools/import_copy.py`, `res/values/strings.xml`: Astra コピー191キーを全文取り込み。Android 固有キーを保持し、参照の無い旧モック用キーを削除。コピー一致テストを追加。
- `data/ClimateRepository.kt`, `LocalStore.kt`, `sync/ClimateWork.kt`, `app/schemas/.../2.json`: 朝の記録の時刻・メモを既存の専用送信待ちデータへ保存。Room 1→2 の自動移行は nullable な note 列の追加。既知の指示IDの結果照会は GET のみ。在宅・同期・指示送信・オフラインの既存判定は変更していない。
- `src/test/.../UiPresentationTest.kt`, `AstraCopyTest.kt`: 通常、オフライン、センサー古い、一時停止、外出/離脱、就寝中の許可、結果不明、権限不足、通知の受付/表示確認、欠測、朝の任意時刻・メモを検証。
- `src/debug/.../AstraPreviews.kt`, `src/debug/assets/preview-*.json`, Gradle catalog/lock: 架空データの17プレビュー。データと描画関数は debug のみ。

モックとの差分と未解決事項:

- 自宅の指定は既存の座標入力・現在地取得を保持。地図と気象地域の選択は未実装で、現在の設定契約に地域の項目が無い。
- 外出詳細は最新の在宅観測と通知時刻を表示。離脱・外出確定・通知の3時刻と現在の外出区間IDを揃えて取得する契約が無いため、モックの完全な時系列・過去の外出区間との照合は未実装。
- 書き出しは既存の JSON のみ。朝の記録のオフライン保存・後送も既存動作を保持。グラフの指示件数は取得済み履歴の「表示中の指示」で、期間全体の総数とは表示しない。
- 実機の TalkBack、権限拒否、SQLite の既存インストールからの更新、OS のシステムバーを含む比較は未実施。生成された移行 SQL は SQLite の既存行を保持することを確認済み。

検証（最終ソース、実行ディレクトリ `/home/watabegg/android-templ/android`）:

- `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug` → **0**、31 tests / failures 0 / errors 0。lint は Error 0 / Fatal 0 / Warning 127（必須コピーの未参照等）。ログ: `build/ui-validation.log`。
- `/home/watabegg/Android/Sdk/cmdline-tools/latest/bin/android preview render '?:app' --component-tree --output=/home/watabegg/android-templ/android/build/ui-previews --fqn=dev.roomclimate.ui.AstraPreviewsKt.<各Preview関数>` → **0**、17関数すべて PNG/JSON を生成。ログ: `build/ui-preview.log`。`android update` は未実行。
- `git diff --check` → **0**。

PNG の正本ディレクトリ:
`/home/watabegg/android-templ/android/build/ui-previews/dev/roomclimate/ui/AstraPreviewsKt/`

通常ホーム: `AstraHomePreview_0.png`。推移: `AstraTrendPreview_0.png`, `AstraDayPreview_0.png`, `AstraWeekPreview_0.png`。ほかに設定、履歴、朝の記録、診断、外出詳細、初回設定、オフライン、センサー古い、一時停止、外出、就寝ダーク、結果不明、文字150%。Chrome で描画したモック5枚と27画面の DOM は `android/build/ui-previews/mock-*.png`, `mock-dom.json` に保存して比較した。

lint HTML の正本:
`/home/watabegg/android-templ/android/app/build/reports/lint-results-debug.html`

`html-report-delivery` の読み取り専用確認では、このパスに対応する private HTTPS Serve handler が無く、閲覧 URL は無し。Serve 設定は変更していない。
