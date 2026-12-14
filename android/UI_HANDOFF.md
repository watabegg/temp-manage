# Android UI 担当・Carbon 実装中間報告

正本は `docs/ui-carbon/mock.html`, `notes.md`, `states.md`。本担当の変更は `android/` のみ。git commit は実行していない。

- テーマを無彩色と青緑 `#0E6668` に変更。ホームの色面、ロゴ、指標アイコン、常設説明を削除し、56sp の室温、補助指標、6時間グラフ、自動調整と最後の指示の2行、直近履歴3件＋全履歴への導線に整理した。外出時は「外出中」とし、一時停止ボタンを隠す。
- 推移は室温・湿度・外気の順に配置。日中／就寝の段差帯、欠測の切断、外気破線を維持し、指示を丸印に変更した。履歴は4フィルターと日付見出し、日本語の理由と短いバッジに変更した。
- 設定を1画面に整理し、初回設定を4段階に統合した。快適帯、就寝時間、延長スイッチを同じ画面に配置した。既定 `00:00–08:00` は維持し、起床＋60分の期限と `9:00まで有効` の表示を検証した。期限自体はサーバーの応答を使う。
- `tools/import_copy.py` は Carbon の250キーを取り込む。未使用の旧キーを削除し、既存の入力エラー・手動操作・診断等に必要な Android 固有79キーを保持した。再実行で出力が変わらないことも確認した。
- 在宅・同期・コマンド・オフライン判定・idempotency の処理は変更していない。結果不明時の照会、再送抑止、通知の送信受付と端末表示確認の区別を維持した。

モックとの差分として残したもの:

- 既存の手動指示変更と「今から寝る」はホーム上部メニューに残し、再取得も上部に残した。診断には既存の通知登録・送信待ち・理由の詳細とテスト通知を残した。
- 自宅位置は既存の座標入力・現在地取得を使う。判断時の室温・快適帯、外出区間の完全な時系列は契約から得られないため、取得可能な理由分類と最新観測を表示する。内部識別子とサーバーの詳細理由は接続診断に置く。
- グラフの指示件数は取得済み履歴に基づく。診断の24時間結果不明件数は履歴に続きがある場合 `--` とする。期間全体の集計値は契約未提供。

検証（実行ディレクトリ `/home/watabegg/android-templ/android`、すべて終了0）:

- `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintDebug`。34 tests、failures 0、errors 0。ログ: `build/carbon-validation.log`。
- `/home/watabegg/Android/Sdk/cmdline-tools/latest/bin/android preview render '?:app' --component-tree --output=/home/watabegg/android-templ/android/build/carbon-previews` に `--fqn=dev.roomclimate.ui.CarbonPreviewsKt.<各Preview関数>` を17件指定。PNGとコンポーネントJSONを生成。ログ: `build/carbon-preview.log`。
- `/usr/bin/google-chrome --headless=new --no-sandbox --disable-gpu --user-data-dir=/tmp/room-climate-carbon-chrome --hide-scrollbars --window-size=1800,3500 --screenshot=/home/watabegg/android-templ/android/build/carbon-previews/mock-contact.png file:///home/watabegg/android-templ/docs/ui-carbon/mock.html`。補助画面も `mock-sub.png` に描画し、Android PNGと比較した。
- `git diff --check -- android`。

PNG の正本ディレクトリ:
`/home/watabegg/android-templ/android/build/carbon-previews/dev/roomclimate/ui/CarbonPreviewsKt/`

通常ホームは `CarbonHomePreview_0.png`。推移は `CarbonTrendPreview_0.png`, `CarbonDayPreview_0.png`, `CarbonWeekPreview_0.png`。設定、履歴、初回設定、朝の体感、診断、外出詳細、オフライン、センサー遅延、一時停止、外出、就寝ダーク、結果不明、文字150%も同じディレクトリにある。

未解決事項は契約未提供の情報と実機確認（OS権限、TalkBack、システムバー、実API）。プレビューは架空データを使う。

lint HTML の正本:
`/home/watabegg/android-templ/android/app/build/reports/lint-results-debug.html`

`html-report-delivery` の読み取り専用確認では、このパスに対応する private HTTPS Serve handler が無いため閲覧URLなし。Serve設定は変更していない。
