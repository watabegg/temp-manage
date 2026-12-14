# Room Climate 画面状態表とコピーキー

`mock.html` の各フレームに対応する。日本語は仮で、キーを正とする（`strings.xml` のキー候補）。`{}` は実行時の値。
禁止: 「運転中」「〜前に測定」「節約額」。送信受付を運転の確認として書かない。観測した在宅と自動操作の許可を1文にまとめない。

## 1. 状態表

列: empty = データなし / loading = 取得中 / offline = 端末が通信不可 / unknown = 値や結果が不明 / error = 明確な失敗 / blocked = 権限不足。

| 画面 | empty | loading | offline | unknown | error | blocked |
|---|---|---|---|---|---|---|
| ホーム | 数値は「--」、`home_fetched_never`、帯は `band_state_undetermined`、最後の指示は `home_last_command_none` | 前回の値を残し、トップバー下に細い進行表示。初回だけ骨組み表示 | `banner_offline` + 再試行。値は薄く表示し取得時刻を絶対時刻で出す。自動調整と許可は「{time} 時点」+ `home_state_unconfirmed`。操作3つは無効 + `home_actions_offline_note` | 運転状態は常に `home_power_unknown`。在宅が不明なら `presence_unknown`。センサーが古ければ `banner_sensor_stale` + `auto_hold_stale` | 指示の失敗はスナックバー `command_failed` と履歴。反映を確認できない設定操作は `request_unconfirmed` | `banner_perm_location` + 設定を開く。`auto_blocked_permission`、`presence_unknown` + `presence_permit_none`。停止指示と一時停止は有効 |
| 推移 | `trend_empty`（軸だけ表示） | 前回のキャッシュを表示し `trend_cache_at`。初回は軸だけ + 進行表示 | キャッシュ + `trend_cache_at` + `banner_offline` | 欠測は斜線 + `trend_gap`。測定時刻不明は `trend_indoor_note`。結果不明の指示は中抜きマーカー | `trend_load_failed` + 再試行。キャッシュがあれば残す | 影響なし（外出区間が出ないことがある） |
| 履歴 | `history_empty` | 一覧の先頭に進行表示。既存行は残す | キャッシュ + `banner_offline` | `tag_outcome_unknown` + `history_unknown_body`。通知の表示未確認は `tag_undelivered` | `tag_failed` + 理由。読み込み失敗は `history_load_failed` + 再試行 | 影響なし |
| 設定 | — | サーバー値の行は取得まで値を「…」 | サーバーに保存する行は無効 + `settings_offline_note`。端末内の項目（自宅位置など）は変更可 | 反映結果が返らない: 元の値に戻し `request_unconfirmed` | `settings_save_failed` | 権限行に `perm_not_granted` + 設定を開く |
| 朝の記録 | 昨夜の集計がない: `morning_no_data`。3択は選べる | 集計部分だけ進行表示 | 選択は端末に保存し `morning_saved_local`（記録は空調操作ではないため後送してよい） | — | `morning_save_failed` + 再試行 | 影響なし |
| 診断 | 値がない項目は「—」 | 各値を「…」 | 最後に取得した値 + `diag_as_of` | `diag_unknown`（例: providerHealth 不明） | `diag_fetch_failed` + 接続を再確認。トークン失効は `diag_token_invalid` | 権限の行に状態をそのまま表示 |
| 外出の確認 | episode が終了済み: `away_returned`、停止ボタンは残す | 最新状態を取るまで停止ボタン無効 + 進行表示 | `banner_offline`、停止ボタン無効 + `home_actions_offline_note` | 最後の指示なし: `home_last_command_none` + `away_unknown_body` | 送信失敗: `command_failed`。結果不明: `command_outcome_unknown` | 通知権限なしでは通知自体が出ない。ホームの外出バナーで代替 |
| 初回設定 | 未入力: 「接続を確認」無効 | 確認中: 各行に進行表示 | `setup_offline` | センサー未取得: `setup_check_pending` | `setup_token_invalid` / `setup_server_unreachable`。「次へ」無効 | 位置「常に許可」なし: `setup_perm_bg_missing`（進行は可）。通知拒否: `setup_perm_notif_missing` |

ホームの自動調整の表示は次の優先順で1つだけ出す: 権限不足 → 一時停止中 → 外出中 → 在宅不明 → センサー古い → 観測のみ / 模擬 → 就寝 → 有効。

## 2. コピーキー

### 共通

| key | 仮の文言 |
|---|---|
| `nav_home` / `nav_trend` / `nav_history` / `nav_settings` | ホーム / 推移 / 履歴 / 設定 |
| `banner_offline` | オフラインです。{time} 時点の内容を表示しています |
| `action_retry` / `action_open_settings` / `action_cancel` | 再試行 / 設定を開く / キャンセル |
| `banner_sensor_stale` | 室温を{n}分間取得できていません |
| `banner_perm_location` | 位置情報が「常に許可」ではないため、在宅を確認できません |
| `banner_away_60` / `banner_away_60_action` | 外出から1時間たちました / 確認する |
| `request_unconfirmed` | 反映結果を確認できません。{time} 時点の状態を表示しています |
| `command_failed` | 送信できませんでした |
| `command_outcome_unknown` | 指示が届いたか分かりません。再送はしていません |
| `outdoor_estimate_label` | 予報モデルの推定 |

### ホーム

| key | 仮の文言 |
|---|---|
| `home_section_room` / `home_section_auto` / `home_section_presence` / `home_section_ac` | 室内 / 自動調整 / 在宅 / エアコン |
| `home_humidity_label` / `home_outdoor_label` | 湿度 / 外気（予報モデルの推定） |
| `home_fetched` | {n}分前に取得 / 測定時刻は不明 |
| `home_fetched_abs` | {time} に取得（{n}分前）/ 測定時刻は不明 |
| `home_fetched_never` | まだ取得していません |
| `band_day` / `band_sleep` | 日中の許容帯 {lo}–{hi}℃ / 就寝の許容帯 {lo}–{hi}℃ |
| `band_state_in` / `band_state_below` / `band_state_above` / `band_state_undetermined` | 帯の中 / 下限より低い / 上限より高い / 判定できません |
| `auto_on` / `auto_on_sleep` | 有効 / 有効（就寝） |
| `auto_next_decision` | 次の定時判断 {time} ごろ |
| `auto_hold_stale` / `auto_hold_stale_sub` | 見送り中 / 室温が古いため、新しい自動の指示を止めています |
| `auto_paused` / `auto_paused_sub` | 一時停止中（{until} まで）/ 自動の指示を止めています。エアコンの電源は変えていません |
| `auto_paused_indefinite` | 一時停止中（再開するまで） |
| `auto_away` / `auto_away_sub` | 外出中は行いません / 在宅を確認すると再開します |
| `auto_blocked_permission` / `auto_blocked_permission_sub` | 停止中（権限不足）/ 在宅を確認できるまで自動の指示を行いません |
| `auto_monitor` / `auto_monitor_sub` | 観測のみ / エアコンには指示しません |
| `auto_shadow` / `auto_shadow_sub` | 模擬 / 判断を記録しますが、エアコンには指示しません |
| `home_state_as_of` / `home_state_unconfirmed` | {state}（{time} 時点）/ 現在の状態は確認できません |
| `presence_home_confirmed` | 在宅を確認 {time}（{source}） |
| `presence_source_geofence` / `presence_source_location` / `presence_source_manual` | 位置情報 / 位置情報 / 手動 |
| `presence_permit_until` | 自動操作の許可は {time} まで |
| `presence_permit_none` | 自動操作の許可なし |
| `presence_permit_paused` | 一時停止中のため自動操作は行いません |
| `presence_sleep_lease` | 就寝中の自動調整は {time} まで有効 |
| `presence_last_home` | 最後の在宅確認 {time}（{source}） |
| `presence_away_detected` | 外出を検知 {time}（{source}） |
| `presence_leaving` | 外出の可能性 {time}。自動操作を止めています |
| `presence_unknown` / `presence_checking` | 在宅: 不明 / 在宅: 確認中 |
| `home_last_command` | 最後の指示: {command} |
| `home_last_command_none` / `home_last_command_none_sub` | 最後の指示: なし / このアプリからの指示はまだありません |
| `command_heat` / `command_cool` / `command_off` | 暖房{n}℃ / 冷房{n}℃ / 停止 |
| `home_last_command_meta` | {time} {origin} / {result} |
| `origin_auto` / `origin_manual` | 自動 / 手動 |
| `result_accepted` / `result_unknown` / `result_failed` / `result_cancelled` | 送信受付 / 結果不明 / 送信失敗 / 取消 |
| `home_no_off_since` | その後の停止指示なし |
| `home_power_unknown` | 運転状態: 未確認 |
| `home_estimate_likely_on` | 推定: 運転している可能性（指示と室温の変化から） |
| `home_estimate_likely_on_away` | 推定: 運転が続いている可能性（室温が下がっていない） |
| `home_estimate_likely_off` | 推定: 止まっている可能性（室温の変化から） |
| `home_estimate_none` | 推定できません |
| `home_action_off` | 停止指示を送る |
| `home_action_pause` / `home_action_resume` | 自動調整を一時停止 / 自動調整を再開 |
| `home_action_set` | 指示を変更 |
| `home_actions_offline_note` | オフラインのため指示を送信できません。あとで自動的に送ることはありません。 |
| `off_dialog_title` | 停止指示を送りますか |
| `off_dialog_body` | エアコンに停止を指示します。自動調整が有効なため、室温が許容帯を外れると再び運転を指示することがあります。 |
| `off_dialog_hint` | 止めたままにするには「自動調整を一時停止」を使ってください。 |
| `pause_sheet_title` / `pause_sheet_body` | 自動調整を一時停止 / 自動の指示を止めます。エアコンの電源は変えません。 |
| `pause_1h` / `pause_until_morning` / `pause_until_resume` / `pause_confirm` | 1時間 / 明日の朝まで / 再開するまで / 一時停止する |

### 推移

| key | 仮の文言 |
|---|---|
| `trend_range_6h` / `trend_range_24h` / `trend_range_7d` | 6時間 / 24時間 / 7日 |
| `trend_indoor_title` / `trend_outdoor_title` / `trend_humidity_title` | 室温 ℃ / 外気温 ℃ / 湿度 % |
| `trend_indoor_note` / `trend_indoor_note_7d` | 取得値（測定時刻は不明）/ 1時間ごとの平均と最小〜最大 |
| `trend_humidity_ref` | 参考帯 35–65%（点線） |
| `trend_legend_set` / `trend_legend_off` / `trend_legend_manual` / `trend_legend_unknown` / `trend_legend_band` / `trend_gap` | 設定の指示 / 停止の指示 / 手動 / 結果不明 / 許容帯 / 欠測 |
| `trend_stat_out_of_band` | 許容帯の外だった時間（在宅中） |
| `trend_stat_commands` | このアプリからの指示 |
| `trend_stat_commands_value` | {n}回（うち手動 {m} / 結果不明 {u}） |
| `trend_stat_away` / `trend_stat_away_value` | 外出 / {from}–{to}（自動の指示なし） |
| `trend_stat_count` / `trend_stat_minmax` | 測定件数 / 室温の最小〜最大 |
| `trend_cache_at` | キャッシュ: {time} に更新 |
| `trend_empty` / `trend_load_failed` | この期間のデータはまだありません / 読み込めませんでした |

### 履歴

| key | 仮の文言 |
|---|---|
| `history_filter_all` / `_command` / `_hold` / `_notification` | すべて / 指示 / 見送り / 通知 |
| `history_set` / `history_off` / `history_hold` | {command} を指示 / 停止を指示 / 変更なし |
| `history_suffix_manual` / `history_suffix_cancelled` | （手動）/（取消） |
| `tag_accepted` / `tag_outcome_unknown` / `tag_failed` / `tag_hold` / `tag_cancelled` / `tag_shadow` / `tag_notified` / `tag_undelivered` | 送信受付 / 結果不明 / 送信失敗 / 見送り / 取消 / 模擬 / 通知 / 未達 |
| `history_unknown_body` | 応答がなく、エアコンに届いたか分かりません。再送はしていません |
| `history_unknown_detail` | SwitchBot からの応答が時間内に届きませんでした。指示がエアコンに届いたかどうかは分かりません。 |
| `history_unknown_followup` | 同じ指示の再送はしていません。{time} に、新しい室温をもとに別の指示として{command} を送りました。 |
| `history_detail_result` / `_reason` / `_context` / `_diag_link` | 送信の結果 / 判断の理由 / 判断時の状況 / 診断で詳細を見る |
| `history_notif_undelivered` | 送信は受け付けられましたが、端末での表示を確認できていません |
| `history_empty` / `history_load_failed` | まだ履歴がありません / 読み込めませんでした |

理由コード → 文言（`reason_*`。コード側の確定名に合わせて置換する）:

| key | 仮の文言 |
|---|---|
| `reason_set_below_lower` | 室温 {t}℃ が下限 {lo}℃ を5分以上下回った |
| `reason_set_above_upper` | 室温 {t}℃ が上限 {hi}℃ を5分以上上回った |
| `reason_off_overshoot` | 室温 {t}℃ が許容帯を超えたため停止を指示 |
| `reason_hold_in_band` | 室温 {t}℃ は{band}の中 |
| `reason_hold_await_observation` | 前の指示の結果が不明なため、室温の変化を待っています |
| `reason_hold_sensor_stale` | 室温を取得できなかったため判断を見送り |
| `reason_hold_cooldown` | 前の指示から時間がたっていないため見送り |
| `reason_hold_not_home` | 在宅を確認できないため見送り |
| `reason_hold_paused` | 自動調整を一時停止中のため見送り |
| `reason_cancel_presence_changed` | 送信前に外出を検知したため取り消し |
| `reason_manual_rejected` | SwitchBot が要求を拒否しました。もう一度お試しください |
| `reason_away_60_last_on` | 最後の指示が{command} で、その後の停止指示なし |
| `reason_away_60_unknown` | 運転状態が分からないため確認をお願いしました |
| `reason_sensor_unavailable` | 30分以上取得に失敗。自動の指示を止めました |
| `reason_push_reregistered` | アプリの再インストールを検知 |

### 外出1時間通知と外出の確認

| key | 仮の文言 |
|---|---|
| `notif_away_title` | 外出から1時間です |
| `notif_away_last_on` | エアコンを消し忘れている可能性があります。最後の指示は{command}（{time}）で、その後の停止指示はありません。運転状態は未確認です。 |
| `notif_away_trend_hint` | エアコンが動いたままの可能性があります。外出後も室温が下がっていません。運転状態は未確認です。 |
| `notif_away_unknown` | 空調の消し忘れをご確認ください。このアプリでは運転状態を確認できません。 |
| `notif_away_action` | 詳細を開く |
| `away_title` | 外出の確認 |
| `away_still_away` | {time} 時点でも帰宅は確認されていません |
| `away_returned` | {time} に在宅を確認しました |
| `away_unknown_body` | このアプリからの指示がないため、運転状態は分かりません |
| `away_no_auto_off` | このアプリが自動でエアコンを止めることはありません。 |
| `away_action_off` / `away_action_dismiss` / `away_action_home` | 停止指示を送る / 何もしない / ホームへ |
| `away_sent` | 停止指示を送信しました（{time} 送信受付）。エアコンが止まったかどうかは確認できません。 |
| `away_sent_followup` | 室温が下がり始めるかは、しばらくしてから推移で確認できます |

### 設定

| key | 仮の文言 |
|---|---|
| `settings_group_hvac` / `_auto` / `_notif` / `_presence` / `_connection` / `_data` / `_about` | 空調 / 自動調整 / 通知 / 在宅の判定 / 接続 / データ / このアプリ |
| `settings_season` / `season_heat` / `season_cool` | 季節 / 暖房 / 冷房 |
| `settings_band_day` / `settings_band_sleep` / `settings_sleep_time` | 日中の許容帯 / 就寝の許容帯 / 就寝時間 |
| `settings_sleep_lease` / `settings_sleep_lease_sub` | 就寝中の位置更新の遅れを許容 / 在宅を確認できた夜だけ、起床予定の1時間後まで自動調整を続けます |
| `settings_mode` / `mode_monitor` / `mode_shadow` / `mode_auto` | 動作 / 観測のみ / 模擬（指示は送らない）/ 自動 |
| `settings_pause` / `settings_pause_none` | 一時停止 / なし |
| `settings_notif_away` / `settings_notif_unknown` / `settings_notif_test` | 外出1時間の確認 / 運転状態が分からないときも通知 / テスト通知を送る |
| `settings_home_location` / `settings_home_location_sub` / `settings_radius` | 自宅の位置 / 座標はこの端末にだけ保存 / 判定の半径 |
| `settings_perm_location` / `settings_perm_notif` / `perm_always` / `perm_granted` / `perm_not_granted` | 位置情報の権限 / 通知の権限 / 常に許可 / 許可 / 未許可 |
| `settings_endpoint` / `settings_token_reset` / `settings_diag` / `settings_diag_sub` | 接続先 / アクセストークンを再設定 / 診断 / 接続・判断経路・通知の状態 |
| `settings_morning` / `settings_export` / `settings_license` / `settings_version` | 朝の記録 / 履歴を書き出す / ライセンス / バージョン |
| `settings_offline_note` / `settings_save_failed` | オフラインのため変更できません / 保存できませんでした |

### 朝の記録

| key | 仮の文言 |
|---|---|
| `morning_question` | 昨夜の寝室はどうでしたか |
| `morning_hot` / `morning_ok` / `morning_cold` | 暑かった / 快適だった / 寒かった |
| `morning_summary_title` | 昨夜の記録 |
| `morning_stat_out_of_band` | 就寝の許容帯 {lo}–{hi}℃ の外だった時間 |
| `morning_optional_note` | 記録しなくても自動調整はそのまま動きます。 |
| `morning_skip` / `morning_save` | 記録しない / 記録する |
| `morning_no_data` / `morning_saved_local` / `morning_save_failed` | 昨夜のデータがありません / 端末に保存しました。接続したときに送ります / 保存できませんでした |

### 診断

項目名は `status` API のフィールド名をそのまま表示し、翻訳しない。

| key | 仮の文言 |
|---|---|
| `diag_group_server` / `_sensor` / `_decision` / `_presence` / `_push` | サーバー / センサー・外気 / 判断 / 在宅・lease / 通知 |
| `diag_copy` / `diag_recheck` | 診断情報をコピー / 接続を再確認 |
| `diag_as_of` / `diag_unknown` | {time} 時点 / 不明 |
| `diag_fetch_failed` / `diag_token_invalid` | 取得できませんでした / アクセストークンが無効です。設定から再設定してください |

### 初回設定

| key | 仮の文言 |
|---|---|
| `setup_step` | 手順 {n} / 5 |
| `setup_1_title` / `setup_2_title` / `setup_3_title` / `setup_4_title` / `setup_5_title` | サーバーに接続 / 自宅の位置 / 権限と通知 / 季節と温度 / 就寝中の自動調整 |
| `setup_url_label` / `setup_token_label` / `setup_paste` / `setup_check` | 接続先 URL / アクセストークン / 貼り付け / 接続を確認 |
| `setup_check_server` / `_token` / `_sensor` / `_ac` | サーバー / アクセストークン / 温湿度センサー / エアコンの操作経路 |
| `setup_check_ok_server` / `_token` / `_ac` / `setup_check_pending` | 接続できました / 有効 / 確認済み / 未確認 |
| `setup_check_note` | 確認ではエアコンに指示を送りません。トークンはこの端末の保護された領域に保存します。 |
| `setup_token_invalid` / `setup_token_invalid_hint` | 無効です / トークンが正しいか確認して、もう一度貼り付けてください。 |
| `setup_server_unreachable` / `setup_offline` | 接続できません / オフラインです。接続してからもう一度お試しください |
| `setup_use_current_location` | 現在地を自宅にする |
| `setup_inner` / `setup_inner_sub` / `setup_outer` / `setup_outer_sub` | 在宅とみなす範囲 / ここに5分とどまると在宅 / 外出とみなす範囲 / ここを出ると自動の指示を止めます |
| `setup_location_privacy` | 自宅の座標はこの端末にだけ保存します。サーバーには在宅・外出の判定結果だけを送り、移動の記録は送りません。 |
| `setup_perm_fine` / `setup_perm_bg` / `setup_perm_notif` | 位置情報（正確な位置）/ 位置情報を「常に許可」/ 通知 |
| `setup_perm_bg_missing` | 未設定。アプリを閉じている間は在宅・外出を判定できません |
| `setup_perm_notif_missing` | 未許可。外出1時間の確認を受け取れません |
| `setup_perm_continue_note` | 「常に許可」がなくても先へ進めますが、自動調整は在宅を確認できるまで動きません。 |
| `setup_notif_test_title` / `_body` / `_send` / `_received` / `_not_received` | 通知テスト / 外出1時間の確認が届くことを確かめます。/ テスト通知を送る / {time} にこの端末へ届きました / 届きませんでした。通知の設定を確認してください |
| `setup_season_note` | 季節（自動では切り替わりません） |
| `setup_bedtime` / `setup_wake` | 就寝 / 起床 |
| `setup_initial_note` | はじめの値は仮の設定です。朝の記録や推移を見ながら、設定でいつでも変えられます。 |
| `setup_lease_why` | 就寝中はスマートフォンが省電力になり、在宅の確認が遅れます。オフのままだと、夜中に自動調整が止まることがあります。 |
| `setup_lease_on_title` / `_body` | オンにすると / 就寝時間の前後に在宅を確認できた夜だけ、起床予定の1時間後（{time}）まで自動調整を続けます。毎晩の操作は不要です。 |
| `setup_lease_end_title` / `_body` | すぐに終了する場合 / 外出を検知したとき、位置情報の権限がなくなったとき、自動調整を一時停止したとき。 |
| `setup_lease_limit_title` / `_body` | 検知できない場合 / スマートフォンを置いたまま外出したときや、通信できないまま外出したときは、在宅のままとして扱われます。 |
| `setup_recommended` | 推奨 |
| `setup_initial_mode` / `_sub` | はじめの動作 / データを集めるだけで、エアコンには指示しません。設定で「自動」に変えられます |
| `setup_back` / `setup_next` / `setup_finish` | 戻る / 次へ / 設定を完了 |
