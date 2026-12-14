# Room Climate — Carbon UI 表示文字列と状態キー

`docs/ui-carbon/mock.html`（正式 UI 基準）に対応する Android `strings.xml` 用の文字列一覧。

- 書式引数はすべて位置指定の `%1$s`（複数引数は `%2$s`, `%3$s`, `%4$s`）に統一している。書式引数を含む文字列中のリテラル `%` は Android `strings.xml` の仕様に合わせて `%%` としている。
- 禁止表現: 「運転中」「〜前に測定」「節約額」。観測した在宅確認（`home_presence_*`）と自動調整の有効期限（`home_auto_*`）は別行のキーとして分離し、1文に混ぜない。内部識別子は `接続診断` のみに置く。
- ホームの「自動調整」状態表示の優先順: `権限不足` → `一時停止中` → `外出中` → `在宅未確認` → `見送り中`（センサー遅延） → `観測のみ` / `模擬` → `%1$sまで有効`（就寝延長 / 通常）。

| key | 日本語 | 画面 |
|---|---|---|
| app_name | Room Climate | 共通 |
| nav_home | ホーム | 共通 |
| nav_trends | 推移 | 共通 |
| nav_history | 履歴 | 共通 |
| nav_settings | 設定 | 共通 |
| common_back | 戻る | 共通 |
| common_retry | 再試行 | 共通 |
| common_refresh | 再取得 | 共通 |
| common_cancel | キャンセル | 共通 |
| common_close | 閉じる | 共通 |
| common_save | 保存 | 共通 |
| common_open_settings | 設定を開く | 共通 |
| common_unit_celsius | ℃ | 共通 |
| common_unit_percent | % | 共通 |
| common_value_unknown | -- | 共通 |
| common_loading | 読み込み中… | 共通 |
| command_heat | 暖房 %1$s℃ | 共通 |
| command_cool | 冷房 %1$s℃ | 共通 |
| command_off | 停止（OFF） | 共通 |
| command_off_manual | 停止（OFF・手動） | 共通 |
| season_heat | 暖房 | 共通 |
| season_cool | 冷房 | 共通 |
| strip_offline | オフライン · %1$s時点の表示 | ホーム・共通 |
| strip_sensor_stale | 室温を%1$s分間取得できていません | ホーム |
| strip_permission_location | 位置情報の「常に許可」が必要です | ホーム |
| strip_away_hour | 外出から1時間です | ホーム |
| strip_away_action | 確認 | ホーム |
| error_fetch_failed | 最新の状態を取得できませんでした | 共通 |
| error_send_failed | 送信できませんでした | 共通 |
| error_outcome_unknown | 応答を確認できません。同じ指示は再送していません | 共通 |
| error_request_unconfirmed | 反映を確認できません（%1$s時点の表示） | 共通 |
| error_intent_expired | 操作の有効期限が切れました。最新の状態を確認してください | 共通 |
| home_indoor_label | 室内 | ホーム |
| home_humidity_label | 湿度 | ホーム |
| home_outdoor_label | 外気 | ホーム |
| home_age_just_now | たった今 | ホーム |
| home_age_minutes | %1$s分前 | ホーム |
| home_age_at_time | %1$s取得 | ホーム |
| home_age_never | 未取得 | ホーム |
| home_band_day | 快適帯 %1$s–%2$s℃ | ホーム |
| home_band_sleep | 就寝帯 %1$s–%2$s℃ | ホーム |
| home_chart_window_6h | 過去6時間 | ホーム |
| home_chart_degree | %1$s° | ホーム |
| home_chart_aria | 室温の6時間推移 | ホーム |
| home_auto_label | 自動調整 | ホーム |
| home_auto_active_until | %1$sまで有効 | ホーム |
| home_auto_note_sleep | 就寝 | ホーム |
| home_auto_away | 外出中 | ホーム |
| home_auto_paused | 一時停止中 | ホーム |
| home_auto_paused_until | %1$sまで | ホーム |
| home_auto_paused_until_resume | 再開まで | ホーム |
| home_auto_as_of | %1$s時点で有効 | ホーム |
| home_auto_hold | 見送り中 | ホーム |
| home_auto_unknown_presence | 在宅未確認 | ホーム |
| home_auto_permission_missing | 権限不足 | ホーム |
| home_auto_mode_monitor | 観測のみ | ホーム |
| home_auto_mode_shadow | 模擬 | ホーム |
| home_presence_home | 在宅 %1$s確認 | ホーム |
| home_presence_home_with_permit | 在宅 %1$s確認 · 許可 %2$sまで | ホーム |
| home_presence_away | 外出 %1$s確認 | ホーム |
| home_presence_leaving | 外出を検知 %1$s | ホーム |
| home_presence_unknown | 在宅を確認できません | ホーム |
| home_action_pause | 一時停止 | ホーム |
| home_action_resume | 再開 | ホーム |
| home_last_command | 最後の指示 | ホーム・外出の確認 |
| home_last_command_none | なし | ホーム・外出の確認 |
| home_running_unknown | 運転状態は不明 | ホーム・外出の確認 |
| home_action_off | 停止（OFF） | ホーム |
| home_action_change_command | 指示を変更 | ホーム |
| home_offline_foot | オフラインのため操作を送信できません | ホーム |
| home_recent_title | 直近の履歴 | ホーム |
| home_recent_all | 履歴をすべて見る | ホーム |
| home_recent_empty | 履歴はまだありません | ホーム |
| home_pause_sheet_title | 自動調整を一時停止 | ホーム |
| home_pause_sheet_note | エアコンの電源は切りません | ホーム |
| home_pause_1h | 1時間 | ホーム |
| home_pause_until_wake | 起床時刻（%1$s）まで | ホーム |
| home_pause_until_resume | 再開するまで | ホーム |
| home_off_dialog_title | 停止（OFF）を送りますか | ホーム |
| home_off_dialog_note | 自動調整が有効な間は、室温が快適帯を外れると再開することがあります | ホーム |
| home_off_dialog_confirm | 停止（OFF）を送る | ホーム |
| trends_title | 推移 | 推移 |
| trends_updated_at | %1$s 更新 | 推移 |
| trends_period_aria | 表示期間 | 推移 |
| trends_range_6h | 6時間 | 推移 |
| trends_range_24h | 24時間 | 推移 |
| trends_range_7d | 7日 | 推移 |
| trends_indoor_label | 室温 | 推移 |
| trends_humidity_label | 湿度 | 推移 |
| trends_outdoor_label | 外気 | 推移 |
| trends_temp_value | %1$s℃ | 推移 |
| trends_temp_minmax | %1$s–%2$s℃ | 推移 |
| trends_outdoor_minmax_est | %1$s–%2$s℃ · 推定 | 推移 |
| trends_humidity_value | %1$s%% | 推移 |
| trends_humidity_minmax | %1$s–%2$s%% | 推移 |
| trends_7d_summary | 平均 %1$s · %2$s–%3$s（%4$s件） | 推移 |
| trends_gap_label | 欠測 | 推移 |
| trends_legend_band | 快適帯 | 推移 |
| trends_legend_commands | 指示 %1$s回 | 推移 |
| trends_legend_gap | 欠測 | 推移 |
| trends_indoor_aria | %1$sの室温推移。欠測区間は線を切断。 | 推移 |
| trends_humidity_aria | %1$sの湿度推移。欠測区間は線を切断。 | 推移 |
| trends_outdoor_aria | %1$sの外気温推移 | 推移 |
| trends_empty | この期間のデータはまだありません | 推移 |
| history_title | 履歴 | 履歴 |
| history_filter_all | すべて | 履歴 |
| history_filter_commands | 指示 | 履歴 |
| history_filter_holds | 見送り | 履歴 |
| history_filter_notifications | 通知 | 履歴 |
| history_day_today | 今日 · %1$s | 履歴 |
| history_day_yesterday | 昨日 · %1$s | 履歴 |
| history_day_date | %1$s | 履歴 |
| history_item_hold | 見送り | ホーム・履歴 |
| history_item_away_hour | 外出から1時間 | ホーム・履歴 |
| history_badge_sent | 送信済 | ホーム・履歴 |
| history_badge_unconfirmed | 未確認 | ホーム・履歴 |
| history_badge_hold | 見送り | ホーム・履歴 |
| history_badge_notified | 通知 | ホーム・履歴 |
| history_badge_failed | 失敗 | ホーム・履歴 |
| history_reason_below_band | 室温 %1$s℃、下限を下回ったため | 履歴 |
| history_reason_above_band | 室温 %1$s℃、上限を上回ったため | 履歴 |
| history_reason_pre_wake | 室温 %1$s℃、起床前の保温 | 履歴 |
| history_reason_within_band | 快適帯（%1$s–%2$s℃）の中で安定 | 履歴 |
| history_reason_sensor_stale | 室温を%1$s分間取得できなかったため | 履歴 |
| history_reason_away | 外出中のため見送り | 履歴 |
| history_reason_paused | 一時停止中のため見送り | 履歴 |
| history_reason_cooldown | 直前の指示から間もないため見送り | 履歴 |
| history_reason_presence_unknown | 在宅を確認できないため見送り | 履歴 |
| history_reason_mode_inactive | 観測・模擬モードのため送信せず | 履歴 |
| history_reason_outcome_unknown | 応答なし · 同じ指示は再送せず | 履歴 |
| history_reason_manual_off_away | 外出先から停止を送信 | 履歴 |
| history_reason_manual_off_home | 手動で停止を送信 | 履歴 |
| history_reason_manual_set | 手動で指示を送信 | 履歴 |
| history_reason_away_notif | 消し忘れの確認通知を表示 | 履歴 |
| history_reason_away_notif_queued | 確認通知を送信（端末表示は未確認） | 履歴 |
| history_empty | 履歴はまだありません | 履歴 |
| settings_title | 設定 | 設定 |
| settings_group_climate | 空調 | 設定 |
| settings_mode_label | 動作モード | 設定 |
| settings_mode_auto | 自動 | 設定 |
| settings_mode_shadow | 模擬 | 設定 |
| settings_mode_monitor | 観測のみ | 設定・初回設定 |
| settings_day_band_label | 季節と日中の快適帯 | 設定 |
| settings_day_band_value | %1$s · %2$s–%3$s℃ | 設定 |
| settings_sleep_band_label | 就寝時間と快適帯 | 設定 |
| settings_sleep_band_value | %1$s–%2$s · %3$s–%4$s℃ | 設定 |
| settings_group_presence | 在宅と通知 | 設定 |
| settings_home_radius_label | 自宅の位置と判定範囲 | 設定 |
| settings_home_radius_value | %1$sm / %2$sm | 設定 |
| settings_home_not_set | 未設定 | 設定 |
| settings_sleep_extend_label | 就寝中の自動調整を延長 | 設定・初回設定 |
| settings_sleep_extend_sub | 就寝前に在宅なら起床1時間後まで継続 | 設定・初回設定 |
| settings_away_notif_label | 外出1時間の確認通知 | 設定 |
| settings_unknown_notif_label | 運転状態が不明でも通知 | 設定 |
| settings_group_data | データと管理 | 設定 |
| settings_morning_log_label | 朝の体感記録 | 設定 |
| settings_morning_log_value | 任意 | 設定 |
| settings_diagnostics_label | 接続診断 | 設定 |
| settings_diagnostics_ok | 正常 | 設定 |
| settings_diagnostics_warn | 要確認 | 設定 |
| settings_export_license_label | データ書き出し・ライセンス | 設定 |
| settings_export_license_value | Open-Meteo ほか | 設定 |
| settings_offline_blocked | オフラインのため設定を変更できません | 設定 |
| settings_version_conflict | 設定が更新されています。再取得してから変更してください | 設定 |
| morning_title | 昨夜の体感 | 朝の体感記録 |
| morning_hot | 暑かった | 朝の体感記録 |
| morning_comfortable | 快適 | 朝の体感記録 |
| morning_cold | 寒かった | 朝の体感記録 |
| morning_saved | 記録しました | 朝の体感記録 |
| morning_saved_local | 端末に保存しました（接続時に送信） | 朝の体感記録 |
| export_action_json | 直近7日のデータを書き出す（JSON） | データ書き出し・ライセンス |
| export_done | データを書き出しました | データ書き出し・ライセンス |
| export_failed | 書き出しに失敗しました | データ書き出し・ライセンス |
| license_open_meteo | 気象データ: Open-Meteo（予報モデルの推定 · CC BY 4.0） | データ書き出し・ライセンス |
| notif_channel_name | 外出時の確認 | 外出通知 |
| notif_away_title | 外出から1時間です | 外出通知 |
| notif_away_body | エアコンを消し忘れている可能性があります。最後の指示は%1$s（%2$s）、運転状態は不明です。 | 外出通知 |
| notif_away_body_no_cmd | エアコンを消し忘れている可能性があります。運転状態は不明です。 | 外出通知 |
| away_detail_title | 外出の確認 | 外出の確認 |
| away_detail_since | 外出中 · %1$sから | 外出の確認 |
| away_detail_returned | 帰宅を確認済みです | 外出の確認 |
| away_detail_chart_title | 外出後の室温推移 | 外出の確認 |
| away_detail_chart_window | %1$s–%2$s | 外出の確認 |
| away_detail_last_at_no_off | %1$s（その後の停止指示なし） | 外出の確認 |
| away_detail_no_auto_off | 外出中は自動で停止しません | 外出の確認 |
| away_detail_action_off | 停止（OFF）を送る | 外出の確認 |
| away_detail_action_dismiss | 何もしない | 外出の確認 |
| setup_title | 初回設定 | 初回設定 |
| setup_step_meta | %1$s / %2$s | 初回設定 |
| setup_connect_heading | サーバーに接続 | 初回設定 |
| setup_url_label | 接続先 URL | 初回設定 |
| setup_token_label | アクセストークン | 初回設定 |
| setup_token_paste | 貼り付け | 初回設定 |
| setup_connect_check | 接続を確認 | 初回設定 |
| setup_check_server | サーバー | 初回設定 |
| setup_check_server_ok | 接続済み | 初回設定 |
| setup_check_sensor | 温湿度センサー | 初回設定 |
| setup_check_sensor_val | %1$s℃（%2$s） | 初回設定 |
| setup_check_ac | エアコン操作経路 | 初回設定 |
| setup_check_ac_ok | 確認済み | 初回設定 |
| setup_connect_failed | 接続を確認できませんでした | 初回設定 |
| setup_next | 次へ | 初回設定 |
| setup_home_heading | 自宅の位置 | 初回設定 |
| setup_home_use_current | 現在地を入力して確認 | 初回設定 |
| setup_home_radius_inner | 在宅の半径（%1$sm） | 初回設定 |
| setup_home_radius_outer | 離脱の半径（%1$sm） | 初回設定 |
| setup_home_privacy_note | 正確な座標はこの端末のみに保存します | 初回設定 |
| setup_skip_for_now | あとで設定 | 初回設定 |
| setup_perm_heading | 位置情報と通知 | 初回設定 |
| setup_perm_location_always | 位置情報（常に許可） | 初回設定 |
| setup_perm_notification | 通知の許可 | 初回設定 |
| setup_perm_test_notif | テスト通知を送る | 初回設定 |
| setup_perm_test_sent | テスト通知を受け付けました | 初回設定 |
| setup_perm_granted | 許可済み | 初回設定 |
| setup_perm_not_granted | 未許可 | 初回設定 |
| setup_comfort_heading | 快適帯と就寝時間 | 初回設定 |
| setup_band_day_label | 日中の快適帯 | 初回設定 |
| setup_band_sleep_label | 就寝中の快適帯 | 初回設定 |
| setup_band_range_value | %1$s–%2$s℃ | 初回設定 |
| setup_bedtime_label | 就寝 | 初回設定 |
| setup_waketime_label | 起床 | 初回設定 |
| setup_initial_mode_label | 開始時の動作モード | 初回設定 |
| setup_start_monitor | 観測のみで始める | 初回設定 |
| diag_title | 接続診断 | 接続診断 |
| diag_group_server | サーバー・制御 | 接続診断 |
| diag_group_sensor | センサー・外気 | 接続診断 |
| diag_group_decision | 推論・指示 | 接続診断 |
| diag_group_presence | 在宅・lease・通知 | 接続診断 |
| diag_key_release_id | releaseId | 接続診断 |
| diag_key_last_tick | lastTickAt | 接続診断 |
| diag_key_control_revision | controlRevision | 接続診断 |
| diag_key_mode_armed | mode / armed | 接続診断 |
| diag_key_last_sensor_fetch | lastSensorFetchAt | 接続診断 |
| diag_key_sensor_ts_quality | sensorTimestampQuality | 接続診断 |
| diag_key_last_weather | lastWeatherAt | 接続診断 |
| diag_key_last_decision | lastDecisionAt | 接続診断 |
| diag_key_provider | provider | 接続診断 |
| diag_key_provider_health | providerHealth | 接続診断 |
| diag_key_daily_attempts | dailyAttempts | 接続診断 |
| diag_key_tokens_today | tokensToday | 接続診断 |
| diag_key_last_command_result | lastCommandResult | 接続診断 |
| diag_key_outcome_unknown_24h | outcome_unknown (24h) | 接続診断 |
| diag_key_last_presence_evidence | lastPresenceEvidenceAt | 接続診断 |
| diag_key_last_device_contact | lastDeviceContactAt | 接続診断 |
| diag_key_sleep_lease | sleepPresenceLease | 接続診断 |
| diag_key_epoch_seq | installEpoch / seq | 接続診断 |
| diag_key_push_health | pushHealth / fid | 接続診断 |
| diag_action_copy | 診断情報をコピー | 接続診断 |
| diag_action_refresh | 再取得 | 接続診断 |
| diag_copied | 診断情報をコピーしました | 接続診断 |
