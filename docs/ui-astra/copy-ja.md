# 日本語 UI コピー表（astra 版キー）

作成: Gemini 4 Neon (High) via `agy`（model `gemini-4-neon-high`）2026-12-15。キーは docs/ui-astra/states.md の191件と一致。オーケストレータが禁止語・網羅を検査済み。

| key | 日本語 | 用途・制約メモ |
|---|---|---|
| `common_loading` | 最新の状態を確認しています | 各画面の初回読込・更新中。確定操作は無効化し、閲覧遷移のみ許可。 |
| `common_offline_banner` | オフライン・保存データの最終更新 %1$s | `%1$s`:最終更新時刻。キャッシュ表示中バナー。手動指示・設定変更の送信を止める。 |
| `common_offline_send_blocked` | 通信できないため送信できませんでした。復帰後に最新状態を確認してやり直してください。 | オフライン時の手動指示・設定変更押下。無期限キューへ積まず中断する。 |
| `common_empty_cache` | 保存されたデータがありません。 | オフラインかつキャッシュなし。通信復帰後に再取得する。 |
| `common_retry_fetch` | 再取得する | `error`・`offline`復帰直後・`unknown`再確認ボタン。最新状態と設定を先に取得。 |
| `common_error_fetch` | 最新の状態を取得できませんでした。以前の画面で操作せず再取得してください。 | 状態・設定の取得失敗時。古い表示からの送信操作を止める。 |
| `common_outcome_unknown` | 反映結果を確認できません。同じ指示は再送せず最新状態を照会してください。 | 指示・設定送信後に`outcome_unknown`。同一指示の再送を禁止し照会のみ許可。 |
| `common_check_result` | 結果を照会する | `outcome_unknown`時の照会ボタン。作成30秒後も受付済みレコードの結果を優先確認。 |
| `common_request_expired` | 操作の有効期限が切れました。最新状態を確認してやり直してください。 | 新規手動指示が作成から30秒超で未送信失効。送信中止し再取得を促す。 |
| `common_permission_open_settings` | 端末の権限設定を開く | 位置・通知権限の拒否時。OSのアプリ権限画面を開く。 |
| `onboarding_step_progress` | 手順 %1$d / 6 | `%1$d`:手順番号(1〜6)。初回設定6段階で常時表示。 |
| `onboarding_connect_title` | サーバーに接続 | 初回設定手順1の見出し。接続先・トークン入力と疎通確認を許可。 |
| `onboarding_connect_failed` | 接続を確認できませんでした。入力内容と通信状況を確認してください。 | 疎通確認失敗・通信不可時。次段階への進行を止め、入力修正と再試行を許可。 |
| `onboarding_token_invalid` | この端末のトークンを再設定してください。 | 認証失効・復号失敗時。秘密値は表示せず接続設定へ戻す。 |
| `onboarding_location_title` | 自宅の位置を登録 | 初回設定手順2の見出し。自宅位置選択と正確な位置の権限要求を許可。 |
| `onboarding_location_approx_only` | おおよその位置のみ許可されています。在宅判定を使うには正確な位置が必要です。 | 正確な位置が拒否されたとき。在宅許可の有効化を止め、権限変更か観測のみ続行を案内。 |
| `onboarding_bg_notify_title` | 外出時の確認 | 初回設定手順3の見出し。背景位置・通知許可とテスト通知を案内。 |
| `onboarding_notify_test_sent` | テスト通知の送信を受け付けました。端末に届くか確認してください。 | テスト通知の受付応答時。表示確認は端末側で行う（「済み」と断定しない）。 |
| `onboarding_notify_denied` | 通知が許可されていません。外出時の確認通知は届きませんが、観測とグラフは使えます。 | 通知権限拒否時。権限設定を開く導線と観測のみ続行を許可。 |
| `onboarding_schedule_title` | 快適に過ごせる温度 | 初回設定手順4の見出し。季節・快適帯・就寝時間(例:00:00〜08:00)を設定。 |
| `onboarding_sleep_continue_title` | 就寝中の位置更新の遅れを許容 | 初回設定手順5の見出し。有効/無効の明示選択を必須とする。 |
| `onboarding_sleep_continue_note` | 就寝開始時または就寝中の報告で、30分以内の在宅確認と権限・送信の正常が最初に揃うと、起床予定の60分後まで（最長12時間）自動調整を続けます。外出・離脱・在宅不明・権限喪失・一時停止で即終了します。 | 手順5の条件説明・読み上げ用。在宅観測の延長ではなく自動調整許可の延長である点を示す。 |
| `onboarding_sleep_continue_limit` | 無通信での外出や、端末を自宅に置いたままの外出は検知できません。 | 手順5で常時表示し、就寝中延長に残る限界を明示する。 |
| `onboarding_sleep_continue_enable` | 遅れを許容する | 手順5の選択肢。一度の合意で毎晩の操作不要、設定からいつでも変更可能。 |
| `onboarding_sleep_continue_disable` | 延長しない | 手順5の選択肢。通常の在宅確認期限のみで運用、設定からいつでも変更可能。 |
| `onboarding_mode_select_title` | 調整モードを選択 | 初回設定手順6の見出し。初期選択は「観測のみ」、3択から選択。 |
| `onboarding_mode_confirm` | まずは観測のみで始められます。あとから設定で変更できます。 | 手順6の補足。選択モードを確認してホームへ進む。 |
| `home_fetch_meta` | %1$s前に取得 / 測定時刻は不明 | `%1$s`:経過時間(例:1分)。取得時刻と測定時刻を必ず区別する。 |
| `home_outdoor_meta` | 外気（推定） %1$s℃ | `%1$s`:外気温数値。気象モデル推定値であることを明記し、室内取得時刻と分ける。 |
| `home_sensor_value_unacquired` | -- | 温湿度の有効値・直前値がないとき。0等の仮値で埋めず新しい自動指示を止める。 |
| `home_sensor_stale_title` | 温湿度の取得が途切れています | 取得期限切れ・明示オフライン・不正値時。自動調整を保留し再取得と手動OFFを許可。 |
| `home_sensor_stale_meta` | %1$sに取得した値です。 | `%1$s`:直前取得時刻(例:20:48)。途切れ中の直前有効値の補足。 |
| `home_auto_hold_sensor_title` | 自動調整を保留中 | 温湿度不良により自動指示を見送っている状態の見出し。 |
| `home_auto_hold_sensor_note` | 温湿度を取得できるまで指示を見送ります。 | 自動調整保留の補足。再取得と本人の停止指示（OFF）を許可。 |
| `home_outdoor_unknown` | 外気 不明 | 外気モデル未取得・取得失敗時。0℃で埋めず室内温湿度と独立表示。 |
| `home_comfort_band` | 快適帯 %1$s–%2$s℃ | `%1$s`:下限、`%2$s`:上限(例:20–24℃)。室温・6時間小グラフ上部に表示。 |
| `home_morning_log_cta` | 朝の記録 | ホーム上部の常時導線。任意時刻に開け、未入力でも動作に影響しない。 |
| `home_presence_observed` | %1$sに端末の位置で在宅を確認 | `%1$s`:在宅確認時刻。在宅の観測事実のみを示し、自動調整許可とは別文にする。 |
| `home_presence_home_normal` | 自動調整は%1$sまで有効 | `%1$s`:期限時刻(例:22:54)。通常の自動調整許可の期限。観測行と分離表示。 |
| `home_presence_sleep_active` | 就寝中の自動調整は%1$sまで有効 | `%1$s`:期限時刻(例:9:00)。就寝許可延長中。在宅の新規観測とは別文にする。 |
| `home_last_presence_evidence` | 最後の在宅確認 %1$s | `%1$s`:直近の有効在宅証拠時刻(例:23:50)。通信時刻とは混同しない。 |
| `home_sleep_now_action` | 今から寝る | 在宅許可あり時の任意就寝開始ボタン。時刻だけでは在宅を確定しない。 |
| `home_presence_leaving` | 外出を検出したため、新しい自動調整を止めています。 | 外側離脱から外出確定待ち。自動指示を止め、本人の停止指示を許可。 |
| `home_presence_leaving_or_away` | 外出中のため自動調整なし | 外出確認・許可失効時。自動指示は抑止し、本人の停止指示（OFF）のみ許可。 |
| `home_presence_unknown` | 在宅を確認できないため、新しい自動調整を止めています。 | 在宅証拠期限切れ・明示不明・権限不備時。再取得と本人の停止指示（OFF）を許可。 |
| `home_presence_background_blocked` | 位置権限が不足しているため、在宅判定と自動調整を止めています。 | バックグラウンド位置未許可時。観測・グラフ閲覧、権限設定、本人停止を許可。 |
| `home_presence_permission_blocked` | 正確な位置情報の許可が必要です。 | 正確な位置未許可時。観測・グラフ閲覧、権限設定、本人停止を許可。 |
| `home_auto_paused` | 自動調整を一時停止中 | 明示的一時停止がサーバー反映された状態。在宅復帰だけでは解除しない。 |
| `home_auto_paused_note` | 再開するまで自動で指示を送りません。 | 一時停止中の補足。再開反映と失効後の新規在宅証拠が揃うまで再開しない。 |
| `home_auto_pause_power_note` | 一時停止ではエアコンの電源は切れません。 | 一時停止操作時・停止中の補足。「停止指示（OFF）」との違いを明示。 |
| `home_mode_monitor` | 観測のみ | `monitor`モード表示ラベル。手動操作・モード変更は許可。 |
| `home_mode_monitor_note` | 温湿度を記録し、自動で指示は送りません。 | `monitor`モードの補足。 |
| `home_mode_shadow` | 模擬運転 | `shadow`モード表示ラベル。判断履歴閲覧・手動操作・モード変更を許可。 |
| `home_mode_shadow_note` | 判断だけを記録し、自動で指示は送りません。 | `shadow`モードの補足。 |
| `home_auto_pause_send_failed` | 一時停止の要求を送信できませんでした。 | オフライン・通信不可で一時停止送信失敗時。一時停止済みと楽観表示しない。 |
| `home_auto_pause_unconfirmed` | 反映結果を確認できません。 | 一時停止・再開・モード変更の反映と更新番号が未確認。照会のみ案内し楽観表示しない。 |
| `home_last_known_auto_enabled` | 最終確認時の自動調整は有効 | オフライン・未確認時にサーバー最終確認状態を表示。確定前は画面状態を書き換えない。 |
| `home_current_settings_unconfirmed` | 現在の設定を確認できません。 | オフライン・通信失敗で最新設定未確認時。変更操作を止める。 |
| `home_last_command` | 最後の指示: %1$s | `%1$s`:直近指示(例:暖房23℃)。「運転中」と書かず指示事実のみ表示。 |
| `home_last_command_empty` | 最後の指示: なし | 指示履歴が0件(`empty`)のとき。 |
| `home_running_state_unknown` | 運転状態: 未確認 | 実運転状態を取得できない通常時に常時表示。「運転中」と断定しない。 |
| `home_running_state_estimate` | 温度変化からの補助推定（未確定）: %1$s | `%1$s`:推定内容。確定でない補助推定ラベルとして併記。 |
| `home_action_pause_auto` | 自動調整を一時停止 | 自動調整モードかつオンライン最新取得済みの操作。新しい自動操作のみ止め電源は切らない。 |
| `home_action_resume_auto` | 自動調整を再開 | 一時停止中かつオンライン最新確認済みの操作。サーバー反映と更新番号で解除。 |
| `home_action_manual_off` | 停止指示（OFF） | オンライン最新確認済みの明示停止ボタン。不在時・権限不足時も許可。 |
| `home_manual_off_note` | 停止指示を送っても、自動調整が有効な場合は後で再開することがあります。 | 停止指示（OFF）の近傍・確認時に表示。自動調整の一時停止との違いを説明。 |
| `home_manual_on_home_required` | 運転開始や設定変更は、在宅を確認できているときだけ操作できます。 | 不在・離脱・不明時に手動ON・設定変更を無効化する理由表示。 |
| `home_command_outcome_unknown` | 操作の結果を確認できません。再送せず履歴と最新状態を照会してください。 | 手動操作が`outcome_unknown`のとき。同一指示の再送を止め結果照会を許可。 |
| `trends_range_6h` | 6時間 | 推移の期間切替タブ（6時間）。 |
| `trends_range_24h` | 24時間 | 推移の期間切替タブ（24時間）。 |
| `trends_range_7d` | 7日 | 推移の期間切替タブ（7日）。 |
| `trends_panel_temp` | 室温 | 室温パネル見出し。湿度とは別軸・別パネルに分離。 |
| `trends_panel_outdoor` | 外気温（モデル推定） | 外気パネル見出し。実測ではなくモデル推定であることを明示。 |
| `trends_panel_humidity` | 湿度 | 湿度パネル見出し。室温と別パネルで表示。 |
| `trends_legend_command` | ひし形は送信した指示、斜線と切れ目は欠測 | グラフ凡例として常時表示。欠測は補完しない。 |
| `trends_7d_summary` | 平均 %1$s%4$s / 最小 %2$s%4$s〜最大 %3$s%4$s / %5$s %6$d件 | `%1$s`:平均、`%2$s`:最小、`%3$s`:最大、`%4$s`:単位(℃/%)、`%5$s`:種別(取得/推定)、`%6$d`:件数。7日1時間集計の要約。 |
| `trends_empty` | この期間の観測データはまだありません。取得が始まると表示されます。 | 選択期間のデータが0件(`empty`)のとき。期間切替と再取得を許可。 |
| `trends_missing_gap_note` | 欠測区間があります。取得できなかった時間帯は線を切っています。 | 表示期間に欠測が含まれるときの注記。 |
| `history_tab_decisions` | 判断 | 履歴の3区分タブ（判断）。 |
| `history_tab_commands` | 指示 | 履歴の3区分タブ（指示）。 |
| `history_tab_notifications` | 通知 | 履歴の3区分タブ（通知）。 |
| `history_reason_row` | %1$s（コード %2$s） | `%1$s`:日本語理由(例:指示を見送り / 外出中のため見送り)、`%2$s`:理由コード(例:away_block)。 |
| `history_command_prepared` | 送信準備中 | コマンド状態`prepared`。 |
| `history_command_issuing` | 送信中 | コマンド状態`issuing`。重複送信を抑止。 |
| `history_command_cancelled` | 送信を取り消しました | コマンド状態`cancelled`。見送り理由を併記。 |
| `history_command_rejected` | 指示は受け付けられませんでした | コマンド状態`failed_definite`。失敗理由を併記。 |
| `history_command_accepted` | 送信を受け付けました | コマンド状態`api_accepted`。実運転確認ではないため`home_running_state_unknown`を併記。 |
| `history_command_outcome_unknown` | 停止指示の送信結果が不明 | 停止指示が`outcome_unknown`のとき。再送せず`common_check_result`を許可。 |
| `history_notify_delivered_unknown` | 通知の送信を受け付けました（端末での表示は未確認） | 通知送信受付のみで端末表示未確認のとき。「配信済み」等と断定しない。 |
| `history_notify_shown_confirmed` | 端末での表示確認を記録 | 端末側での通知表示確認(`ack_at`)が記録されたとき。 |
| `history_empty` | %1$sの履歴はまだありません。 | `%1$s`:区分名(判断/指示/通知)。選択区分が0件(`empty`)のとき。 |
| `settings_section_climate` | 空調 | 空調条件の設定セクション見出し。オンライン最新取得時のみ編集許可。 |
| `settings_section_presence` | 在宅と通知 | 在宅判定・停止条件・就寝中継続の設定セクション見出し。 |
| `settings_remind_unknown_toggle` | 状態不明でも確認を通知 | `remindWhenUnknown`設定ラベル(初期ON)。最後の指示がON時の通知とは独立。 |
| `settings_remind_unknown_note` | 外出から1時間後に確認を通知 | `remindWhenUnknown`の補足。OFFにしても最後の指示ONの外出通知は止まらない。 |
| `settings_conflict` | 設定が更新されています。最新の設定を確認してください。 | 設定更新のバージョン競合(409)。無断上書きせず最新設定を再取得。 |
| `settings_save_pending` | サーバーへの反映を確認しています | 設定送信後の反映・更新番号待ち。確定前に保存済みと表示しない。 |
| `settings_save_offline_blocked` | 通信できないため設定を変更できません。最後に確認した設定を表示しています。 | オフライン時の設定変更抑止。復帰後の再取得を促す。 |
| `settings_section_diagnostics` | 接続診断 | 診断画面への遷移項目ラベル。 |
| `settings_export_licenses` | データと接続 | データ出力・ライセンス項目のセクション見出し。 |
| `morning_log_title` | 昨夜の体感はどうでしたか | 朝の記録画面の見出し。3択と未入力のまま閉じる操作を許可。 |
| `morning_log_hot` | 暑かった | 朝の記録の選択肢（暑い）。 |
| `morning_log_comfortable` | 快適 | 朝の記録の選択肢（快適）。 |
| `morning_log_cold` | 寒かった | 朝の記録の選択肢（寒い）。 |
| `morning_log_skip_note` | 記録せずに閉じる | 朝の記録下部のスキップ導線。未入力でも観測・自動調整に影響しない。 |
| `morning_log_saving` | 記録を送信しています | 朝の記録送信中。応答前に保存済みと表示せず二重送信を止める。 |
| `morning_log_save_failed` | 記録を保存できませんでした。時間をおいてお試しください。 | 朝の記録保存失敗(`error`)時。入力保持のうえ再送信・閉じるを許可。 |
| `diag_contact_vs_presence` | 最終通信 %1$s / 最後の在宅確認 %2$s | `%1$s`:最終通信時刻、`%2$s`:最後の在宅確認時刻。診断画面専用で両者を分離表示。 |
| `diag_sleep_lease` | 就寝 lease: %1$s（期限 %2$s） | `%1$s`:状態、`%2$s`:期限。診断画面専用の内部状態表示。 |
| `diag_provider_tokens` | 推論プロバイダー %1$s / 消費トークン %2$s | `%1$s`:プロバイダー名、`%2$s`:消費トークン。診断画面専用。 |
| `diag_location_outbox` | 位置権限 %1$s / 送信待ち %2$d件 | `%1$s`:権限状態、`%2$d`:未送信在宅イベント件数。診断画面専用。 |
| `diag_local_sql_sync` | ローカル SQL %1$s / 端末同期 %2$s | `%1$s`:SQL状態、`%2$s`:最終同期状況。診断画面専用。 |
| `diag_notify_permission` | 通知先 %1$s / 通知権限 %2$s | `%1$s`:配信先登録状態、`%2$s`:端末通知権限。権限不足時は設定へ案内。 |
| `diag_today_decisions_calls` | 本日の判断 %1$d件 / 呼出 %2$d回（試行 %3$d回） | `%1$d`:判断件数、`%2$d`:呼出回数、`%3$d`:試行回数。診断画面専用。 |
| `diag_today_tokens` | 本日のトークン: 入力 %1$s / 出力 %2$s | `%1$s`:入力トークン、`%2$s`:出力トークン。診断画面専用。 |
| `diag_release` | リリース %1$s | `%1$s`:稼働中リリースID。診断画面専用。 |
| `diag_sync_now` | 未送信の在宅記録を再同期する | オンライン時の手動再同期ボタン。未送信キュー確認・同期用。 |
| `diag_empty` | 診断ログはまだ記録されていません。 | 診断レコードが0件(`empty`)のとき。再取得を許可。 |
| `away_notify_last_on` | エアコンを消し忘れている可能性があります。 | 最後のシステム指示がONで以後OFFなしのまま外出60分経過の通知本文。実運転を断定しない。 |
| `away_notify_temp_hint` | 外出から1時間です。室温の推移から運転継続の可能性がありますが確定ではありません。 | 温度傾向が運転継続を示唆するが不確実な外出60分通知本文。確定ONと書かない。 |
| `away_notify_unknown_remind` | 外出から1時間です。空調の消し忘れをご確認ください。 | 最後の指示OFF・履歴なしで状態不明かつ`remindWhenUnknown`がONの外出60分通知本文。 |
| `away_detail_summary` | %1$sに離脱を検出し、%2$s時点で外出が続いています。 | `%1$s`:離脱検出時刻、`%2$s`:確認時刻。外出詳細画面の要約。 |
| `away_detail_already_home` | すでに帰宅を確認しています。古い通知のまま停止せず、現在の状態を確認してください。 | 通知タップ後の照合で帰宅と判明したとき。古い通知からの即停止を止める。 |
| `away_detail_past_episode` | 以前の外出についての通知です。 | 現在の外出区間と通知対象が異なるとき。現在の状態へ戻す。 |
| `away_detail_status_unknown` | 最新の在宅状態を確認できません。再取得してから停止するか判断してください。 | 通知タップ後に状態取得不可・`unknown`のとき。即停止を止め再取得を優先。 |
| `away_detail_action_send_off` | 停止指示を送る | 外出詳細画面の明示停止ボタン。最新状態取得済み・オンライン時に不在でも許可。 |
| `away_detail_off_accepted` | 停止指示を受け付けました（運転状態: 未確認） | 外出詳細からの停止指示受付時。実機の停止完了は断定しない。 |
| `away_detail_outcome_unknown` | 停止指示の結果を確認できません | 停止指示が`outcome_unknown`のときの見出し。再送禁止、結果照会のみ許可。 |
| `away_detail_outcome_unknown_detail` | %1$sの停止指示に応答がありません。同じ指示は再送しません。 | `%1$s`:指示時刻(例:11:02)。結果不明時の詳細説明。 |
| `away_detail_offline_blocked` | 通信できないため停止指示を送れません。復帰後に最新状態を確認してください。 | 外出詳細画面がオフラインのとき。送信無効化しキュー投入しない。 |
| `nav_home` | ホーム | 下部ナビのタブ名（ホーム）。 |
| `nav_trends` | 推移 | 下部ナビのタブ名（推移）。 |
| `nav_history` | 履歴 | 下部ナビのタブ名（履歴）。 |
| `nav_settings` | 設定 | 下部ナビのタブ名（設定）。 |
| `common_back` | 戻る | 共通の戻るボタン。 |
| `common_next` | 次へ | 共通の次へボタン。 |
| `common_close` | 閉じる | 共通の閉じるボタン。 |
| `onboarding_url` | 接続先 URL | 初回設定手順1の接続先URL入力欄ラベル。 |
| `onboarding_token` | 個人用トークン | 初回設定手順1のBearerトークン入力欄ラベル。秘密値はマスク表示。 |
| `onboarding_connect_action` | 接続を確認 | 初回設定手順1の疎通確認ボタン。 |
| `onboarding_connect_ok` | サーバーへの接続を確認しました。 | 初回設定手順1の疎通確認成功メッセージ。 |
| `onboarding_home_here` | 現在地を自宅に設定 | 初回設定手順2の自宅座標設定ボタン。 |
| `onboarding_region` | 気象データの地域 | 初回設定手順2の気象取得用地域選択ラベル。 |
| `onboarding_region_note` | 外気温と予報の取得のため、選んだ地域の概略位置をサーバー経由で Open-Meteo に送信します。 | 概略位置が外部気象サービスへ渡る旨の事前説明。 |
| `onboarding_location_skip` | 位置の登録はあとで | 初回設定手順2のスキップ導線。観測のみ利用可。 |
| `onboarding_background` | バックグラウンドの位置情報 | 初回設定手順3の背景位置権限項目ラベル。 |
| `onboarding_enable_notifications` | 通知を許可 | 初回設定手順3の通知権限要求ボタン。 |
| `onboarding_test_notifications` | テスト通知を送る | 初回設定手順3のテスト通知送信ボタン。 |
| `onboarding_permissions_skip` | 許可はあとで | 初回設定手順3のスキップ導線。 |
| `season_heat` | 暖房 | 季節モード選択ラベル（暖房）。 |
| `season_cool` | 冷房 | 季節モード選択ラベル（冷房）。 |
| `period_day` | 日中 | 時間帯ラベル（日中）。 |
| `period_sleep` | 就寝中 | 時間帯ラベル（就寝中）。 |
| `sleep_start` | 就寝 | 就寝開始時刻の入力ラベル。 |
| `sleep_end` | 起床 | 起床予定時刻の入力ラベル。 |
| `onboarding_done` | ホームを開く | 初回設定完了ボタン。 |
| `home_indoor` | 室温 | ホームの室温指標ラベル。 |
| `home_humidity` | 湿度 | ホームの湿度指標ラベル。 |
| `home_trends` | 6時間の推移 | ホーム内小グラフの見出し。 |
| `home_away_expired` | 自動調整の許可は失効しました | 外出により自動調整許可が失効した状態表示。 |
| `home_away_off_note` | 外出中も手動で停止指示を送れます。 | 外出中でも本人の明示OFFが可能な旨の補足。 |
| `home_location_settings` | 位置情報の設定を確認 | 位置権限不足時の設定確認導線ラベル。 |
| `home_mode_auto` | 自動調整 | 調整モード表示ラベル（自動調整）。 |
| `home_mode_switch` | 調整モードを変更 | 調整モード変更への導線ラベル。 |
| `trends_min_max` | 最小〜最大 | 7日推移グラフの幅の凡例ラベル。 |
| `history_hold` | 指示を見送り | 判断履歴で見送り結果を示すラベル。 |
| `history_hold_away` | 外出中のため見送り | 判断履歴で外出による見送り理由を示すラベル。 |
| `history_result` | 送信結果を見る | 履歴行から送信結果詳細へ進む操作ラベル。 |
| `settings_mode` | 調整モード | 設定画面の調整モード項目ラベル。 |
| `settings_season` | 季節と快適帯 | 設定画面の季節・日中快適帯項目ラベル。 |
| `settings_night` | 就寝時間と快適帯 | 設定画面の就寝時間・就寝快適帯項目ラベル。 |
| `settings_radius` | 在宅判定の半径 | 設定画面のGeofence半径項目ラベル。 |
| `settings_sleep_extension` | 就寝中の位置更新の遅れを許容 | 設定画面の就寝中許可延長トグル項目ラベル。 |
| `settings_test` | 権限と通知テスト | 設定画面の権限・通知テスト項目ラベル。 |
| `settings_export` | データを書き出す | 設定画面のCSV/JSONエクスポート操作ラベル。 |
| `settings_licenses` | ライセンス | 設定画面のOSS・Open-Meteo帰属ライセンス一覧ラベル。 |
| `morning_log_time` | 気になった時刻（任意） | 朝の記録の任意時刻入力ラベル。 |
| `morning_log_note` | メモ（任意） | 朝の記録の任意メモ入力ラベル。 |
| `morning_log_save` | 記録する | 朝の記録の送信ボタン。 |
| `diag_sensor_time` | センサーの測定時刻 | 診断画面のセンサー測定時刻品質項目ラベル。 |
| `diag_weather_time` | 外気取得 / データ時刻 | 診断画面の気象取得時刻・データ時刻項目ラベル。 |
| `diag_sensor_fetch` | 定期処理 / センサー取得 | 診断画面のCron・センサー取得状況項目ラベル。 |
| `diag_backup_provider` | 予備のプロバイダー | 診断画面のフォールバック推論プロバイダー項目ラベル。 |
| `diag_last_command` | 最後の指示 | 診断画面の直近指示項目ラベル。 |
| `diag_version` | 設定の更新番号 | 診断画面の設定リビジョン番号項目ラベル。 |
| `away_notify_title` | 外出から1時間です | 外出60分確認通知のタイトル。 |
| `away_detail_title` | 外出の詳細 | 外出詳細画面のタイトル。 |
| `away_detail_departure` | 自宅の外側を通過 | 外出詳細タイムラインの離脱検出ラベル。 |
| `away_detail_confirmed` | 外出を確認 | 外出詳細タイムラインの外出確定ラベル。 |
| `away_detail_notified` | 確認通知 | 外出詳細タイムラインの通知作成ラベル。 |
| `away_detail_cancel` | 送らずに閉じる | 外出詳細画面で停止指示を送らず閉じるボタン。 |
