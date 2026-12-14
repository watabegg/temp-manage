# 日本語 UI コピー表

作成: Gemini 4 Neon (High) via `agy`（model `gemini-4-neon-high`）2026-12-15。キーは states.md と一致。オーケストレータが禁止語・キー網羅を検査済み。

| key | 日本語 | 用途・制約メモ |
|---|---|---|
| nav_home | ホーム | 下部ナビ。常時表示のため短く2–3文字 |
| nav_trend | 推移 | 下部ナビ |
| nav_history | 履歴 | 下部ナビ |
| nav_settings | 設定 | 下部ナビ |
| banner_offline | オフラインです。%1$s 時点の内容を表示しています | 共通バナー（info）。%1$s=最終取得時刻（24時間制・Asia/Tokyo）。最新状態と誤認させない |
| action_retry | 再試行 | 共通ボタン（バナー・エラー時） |
| action_open_settings | 設定を開く | 共通ボタン（権限不足バナー・設定画面の権限行） |
| action_cancel | キャンセル | 共通ボタン（ダイアログ・シート） |
| banner_sensor_stale | 室温を%1$d分間取得できていません | 共通バナー（warning）。%1$d=未取得の経過分数。「測定」ではなく「取得」を使う |
| banner_perm_location | 位置情報が「常に許可」ではないため、在宅を確認できません | 共通バナー（error/warning）。権限不足の最優先バナー |
| banner_away_60 | 外出から1時間たちました | ホームの外出1時間バナー。通知権限なし時の代替も兼ねる |
| banner_away_60_action | 確認する | 外出1時間バナーの操作。外出の確認画面へ遷移（即時停止しない） |
| request_unconfirmed | 反映を確認できません。%1$s 時点の状態を表示しています | 通信断・応答不明時の案内。%1$s=最後に確認できたサーバー状態の時刻。「変更済み」と断定しない |
| command_failed | 送信できませんでした | 指示・設定変更の明確な失敗スナックバー |
| command_outcome_unknown | 指示が届いたか分かりません。再送はしていません | 送信タイムアウト等の結果不明スナックバー。無条件再送しないことを明記 |
| outdoor_estimate_label | 予報モデルの推定 | 外気温の補足ラベル。自宅外の実測温度ではないことを明示 |
| home_section_room | 室内 | ホームのセクション見出し |
| home_section_auto | 自動調整 | ホームのセクション見出し |
| home_section_presence | 在宅 | ホームのセクション見出し |
| home_section_ac | エアコン | ホームのセクション見出し |
| home_humidity_label | 湿度 | ホームの室内セクション内ラベル |
| home_outdoor_label | 外気（予報モデルの推定） | ホームの室内セクション内ラベル。モデル推定であることを併記 |
| home_fetched | %1$d分前に取得 / 測定時刻は不明 | ホームの取得鮮度（通常時）。%1$d=経過分数。取得時刻と測定時刻を必ず区別 |
| home_fetched_abs | %1$s に取得（%2$d分前）/ 測定時刻は不明 | ホームの取得鮮度（オフライン・遅延時）。%1$s=絶対時刻、%2$d=経過分数 |
| home_fetched_never | まだ取得していません | ホームの empty 状態（初回未取得） |
| band_day | 日中の許容帯 %1$s–%2$s℃ | ホームの BandBar 補足。%1$s=下限、%2$s=上限（en dash） |
| band_sleep | 就寝の許容帯 %1$s–%2$s℃ | ホームの BandBar 補足。%1$s=下限、%2$s=上限（en dash） |
| band_state_in | 帯の中 | BandBar 右側の判定文言 |
| band_state_below | 下限より低い | BandBar 右側の判定文言 |
| band_state_above | 上限より高い | BandBar 右側の判定文言 |
| band_state_undetermined | 判定できません | BandBar 右側（データなし・取得不可時） |
| auto_on | 有効 | ホームの自動調整状態（通常・日中） |
| auto_on_sleep | 有効（就寝） | ホームの自動調整状態（就寝時間帯） |
| auto_next_decision | 次の定時判断 %1$s ごろ | 自動調整の補足。%1$s=予定時刻（30分スロット） |
| auto_hold_stale | 見送り中 | ホームの自動調整状態（センサー古い時） |
| auto_hold_stale_sub | 室温が古いため、新しい自動の指示を止めています | auto_hold_stale の補足 |
| auto_paused | 一時停止中（%1$s まで） | ホームの自動調整状態（期限付き一時停止）。%1$s=解除予定時刻 |
| auto_paused_sub | 自動の指示を止めています。エアコンの電源は変えていません。 | auto_paused / auto_paused_indefinite の補足。電源操作ではないことを明記 |
| auto_paused_indefinite | 一時停止中（再開するまで） | ホームの自動調整状態（無期限一時停止） |
| auto_away | 外出中は行いません | ホームの自動調整状態（外出時） |
| auto_away_sub | 在宅を確認すると再開します | auto_away の補足（明示一時停止でない場合のみ表示） |
| auto_blocked_permission | 停止中（権限不足） | ホームの自動調整状態（位置権限不足時） |
| auto_blocked_permission_sub | 在宅を確認できるまで自動の指示を行いません | auto_blocked_permission の補足 |
| auto_monitor | 観測のみ | ホームの自動調整状態（monitor モード） |
| auto_monitor_sub | エアコンには指示しません | auto_monitor の補足 |
| auto_shadow | 模擬 | ホームの自動調整状態（shadow モード） |
| auto_shadow_sub | 判断を記録しますが、エアコンには指示しません | auto_shadow の補足 |
| home_state_as_of | %1$s（%2$s 時点） | オフライン時の状態併記。%1$s=状態文言、%2$s=最終確認時刻 |
| home_state_unconfirmed | 現在の状態は確認できません | オフライン時の自動調整・許可の補足。「停止済み」等と楽観表示しない |
| presence_home_confirmed | 在宅を確認 %1$s（%2$s） | 在宅セクションの観測行。%1$s=確認時刻、%2$s=根拠（presence_source_*）。許可の文と混ぜない |
| presence_source_geofence | 位置情報 | 在宅確認の根拠。通常画面では Geofence 等の技術語を出さない |
| presence_source_location | 位置情報 | 在宅確認の根拠（fresh_location）。通常画面では位置情報に統一 |
| presence_source_manual | 手動 | 在宅確認の根拠（手動確認時） |
| presence_permit_until | 自動操作の許可は %1$s まで | 在宅セクションの許可行。%1$s=許可期限時刻。観測の文と別行にする |
| presence_permit_none | 自動操作の許可なし | 在宅セクションの許可行（許可失効・権限不足時） |
| presence_permit_paused | 一時停止中のため自動操作は行いません | 在宅セクションの許可行（一時停止中） |
| presence_sleep_lease | 就寝中の自動調整は %1$s まで有効 | 在宅セクションの許可行（就寝延長中）。%1$s=終了時刻。観測行と別表示 |
| presence_last_home | 最後の在宅確認 %1$s（%2$s） | 在宅セクションの観測行（就寝延長中・不在時等）。%1$s=時刻、%2$s=根拠 |
| presence_away_detected | 外出を検知 %1$s（%2$s） | 在宅セクションの観測行（外出時）。%1$s=時刻、%2$s=根拠 |
| presence_leaving | 外出の可能性があります（%1$s）。自動操作は止めています。 | 在宅セクション（leaving 時）。%1$s=時刻。観測と自動操作停止を別の文で表現 |
| presence_unknown | 在宅: 不明 | 在宅セクションの観測行（不明時） |
| presence_checking | 在宅: 確認中 | 在宅セクションの観測行（確認中） |
| home_last_command | 最後の指示: %1$s | ホームのエアコン見出し。%1$s=command_*。「運転中」は禁止 |
| home_last_command_none | 最後の指示: なし | ホーム・外出の確認（送信履歴なし時） |
| home_last_command_none_sub | このアプリからの指示はまだありません | home_last_command_none の補足 |
| command_heat | 暖房%1$s℃ | 指示内容の書式。%1$s=設定温度（例: 23） |
| command_cool | 冷房%1$s℃ | 指示内容の書式。%1$s=設定温度（例: 27） |
| command_off | 停止 | 指示内容の書式（停止指示） |
| home_last_command_meta | %1$s %2$s / %3$s | 最後の指示のメタ行。%1$s=時刻、%2$s=origin_*、%3$s=result_* |
| origin_auto | 自動 | 指示の起票元（自動判断） |
| origin_manual | 手動 | 指示の起票元（ユーザー操作） |
| result_accepted | 送信受付 | 指示結果（API受付。実機運転の確認ではない） |
| result_unknown | 結果不明 | 指示結果（タイムアウト等。再送していない） |
| result_failed | 送信失敗 | 指示結果（明確な失敗） |
| result_cancelled | 取消 | 指示結果（送信前キャンセル） |
| home_no_off_since | その後の停止指示なし | 外出の確認・ホームの補足（最後のON指示後にOFF指示がない場合） |
| home_power_unknown | 運転状態: 未確認 | ホーム・外出の確認で常時表示。「運転中」と断定しない |
| home_estimate_likely_on | 推定: 運転している可能性（指示と室温の変化から） | 補助推定ラベル。確定表現を避け根拠を明示 |
| home_estimate_likely_on_away | 推定: 運転が続いている可能性（外出後の室温傾向から） | 外出時の補助推定ラベル。暖房・冷房どちらの季節でも破綻しない表現 |
| home_estimate_likely_off | 推定: 止まっている可能性（室温の変化から） | 補助推定ラベル。確定表現を避け根拠を明示 |
| home_estimate_none | 推定できません | 補助推定の根拠不足時 |
| home_action_off | 停止指示を送る | ホーム下部 ActionBar（Outlined）。一時停止とは別操作 |
| home_action_pause | 自動調整を一時停止 | ホーム下部 ActionBar（Tonal）。停止指示とは別操作 |
| home_action_resume | 自動調整を再開 | ホーム下部 ActionBar（一時停止中の切替） |
| home_action_set | 指示を変更 | ホームのエアコンセクション右上ボタン（在宅許可時のみ有効） |
| home_actions_offline_note | オフラインのため送信できません。復旧後に自動で送ることはありません。 | オフライン時の操作無効理由。後送キューに入れない仕様を明示 |
| off_dialog_title | 停止指示を送りますか | 停止確認ダイアログ見出し |
| off_dialog_body | エアコンに停止を指示します。自動調整が有効なため、室温が許容帯を外れると再び運転を指示することがあります。 | 停止確認ダイアログ本文。自動調整が有効なら再開し得ることを必須明記 |
| off_dialog_hint | 止めたままにするには「自動調整を一時停止」を使ってください。 | 停止確認ダイアログ補足。一時停止との違いを案内 |
| pause_sheet_title | 自動調整を一時停止 | 一時停止ボトムシート見出し |
| pause_sheet_body | 新しい自動の指示を止めます。エアコンの電源は変えません。 | 一時停止ボトムシート本文。電源OFFにならないことを明記 |
| pause_1h | 1時間 | 一時停止期間の選択肢 |
| pause_until_morning | 明日の朝まで | 一時停止期間の選択肢 |
| pause_until_resume | 再開するまで | 一時停止期間の選択肢 |
| pause_confirm | 一時停止する | 一時停止ボトムシートの確定ボタン |
| trend_range_6h | 6時間 | 推移画面の範囲切替（SegmentedRange） |
| trend_range_24h | 24時間 | 推移画面の範囲切替（SegmentedRange） |
| trend_range_7d | 7日 | 推移画面の範囲切替（SegmentedRange） |
| trend_indoor_title | 室温 ℃ | 推移グラフ（室温パネル見出し） |
| trend_outdoor_title | 外気温 ℃ | 推移グラフ（外気温パネル見出し）。outdoor_estimate_label と併用 |
| trend_humidity_title | 湿度 % | 推移グラフ（湿度パネル見出し） |
| trend_indoor_note | 取得値（測定時刻は不明） | 室温パネル補足（6h/24h）。取得値であり測定時刻不明であることを明示 |
| trend_indoor_note_7d | 1時間ごとの平均と最小〜最大 | 室温パネル補足（7d集計） |
| trend_humidity_ref | 参考帯 35–65%（点線） | 湿度パネル補足（en dash）。空調で独立制御できるとは書かない |
| trend_legend_set | 設定の指示 | グラフ凡例（三角マーカー） |
| trend_legend_off | 停止の指示 | グラフ凡例（四角マーカー） |
| trend_legend_manual | 手動 | グラフ凡例（円マーカー） |
| trend_legend_unknown | 結果不明 | グラフ凡例（中抜きひし形＋破線） |
| trend_legend_band | 許容帯 | グラフ凡例（塗り帯） |
| trend_gap | 欠測 | グラフ欠測区間ラベル（斜線区間、補間しない） |
| trend_stat_out_of_band | 許容帯の外だった時間（在宅中） | 推移の集計項目名 |
| trend_stat_commands | このアプリからの指示 | 推移の集計項目名。純正リモコン操作は含まない |
| trend_stat_commands_value | %1$d回（うち手動 %2$d / 結果不明 %3$d） | 指示回数の値。%1$d=合計、%2$d=手動件数、%3$d=結果不明件数 |
| trend_stat_away | 外出 | 推移の集計項目名 |
| trend_stat_away_value | %1$s–%2$s（自動の指示なし） | 外出区間の値。%1$s=開始時刻、%2$s=終了時刻（en dash） |
| trend_stat_count | 取得件数 | 推移の集計項目名（7d）。取得成功件数（測定時刻不明のため取得ベースで表記） |
| trend_stat_minmax | 室温の最小〜最大 | 推移の集計項目名 |
| trend_cache_at | キャッシュ: %1$s に更新 | 推移の読込中・オフライン時キャッシュ時刻。%1$s=更新時刻 |
| trend_empty | この期間のデータはまだありません | 推移の empty 状態 |
| trend_load_failed | 読み込めませんでした | 推移の読み込み失敗メッセージ |
| history_filter_all | すべて | 履歴フィルタチップ |
| history_filter_command | 指示 | 履歴フィルタチップ |
| history_filter_hold | 見送り | 履歴フィルタチップ |
| history_filter_notification | 通知 | 履歴フィルタチップ |
| history_set | %1$s を指示 | 履歴行の見出し（設定送信）。%1$s=command_* |
| history_off | 停止を指示 | 履歴行の見出し（停止送信） |
| history_hold | 変更なし | 履歴行の見出し（見送り時） |
| history_suffix_manual | （手動） | 履歴行の見出し接尾辞（手動操作時） |
| history_suffix_cancelled | （取消） | 履歴行の見出し接尾辞（送信前取消時） |
| tag_accepted | 送信受付 | ResultTag（チェック）。実機運転確認とは区別 |
| tag_outcome_unknown | 結果不明 | ResultTag（?・warning） |
| tag_failed | 送信失敗 | ResultTag（×・error） |
| tag_hold | 見送り | ResultTag（−） |
| tag_cancelled | 取消 | ResultTag（⊘） |
| tag_shadow | 模擬 | ResultTag（i） |
| tag_notified | 通知 | ResultTag（ベル）。端末表示済みとは断定しない |
| tag_undelivered | 表示未確認 | ResultTag（×・error）。通知の表示未確認を明示 |
| history_unknown_body | 応答がなく、エアコンに届いたか分かりません。再送はしていません | 履歴一覧の要約（結果不明時） |
| history_unknown_detail | SwitchBot からの応答が時間内に届きませんでした。指示がエアコンに届いたかどうかは分かりません。 | 履歴詳細の本文（結果不明時） |
| history_unknown_followup | 同じ指示の再送はしていません。%1$s に、新しい室温をもとに別の指示として%2$sを送りました。 | 履歴詳細の追跡説明。%1$s=後続指示時刻、%2$s=command_* |
| history_detail_result | 送信の結果 | 履歴詳細のセクション見出し |
| history_detail_reason | 判断の理由 | 履歴詳細のセクション見出し |
| history_detail_context | 判断時の状況 | 履歴詳細のセクション見出し |
| history_detail_diag_link | 診断で詳細を見る | 履歴詳細から診断画面へのリンク |
| history_notif_undelivered | 送信は受け付けられましたが、端末での表示を確認できていません | 履歴詳細（通知の表示未確認時）。受付と表示を区別 |
| history_empty | まだ履歴がありません | 履歴の empty 状態 |
| history_load_failed | 読み込めませんでした | 履歴の読み込み失敗メッセージ |
| reason_set_below_lower | 室温 %1$s℃ が下限 %2$s℃ を5分以上下回った | 理由コード表示。%1$s=現在室温、%2$s=許容帯下限 |
| reason_set_above_upper | 室温 %1$s℃ が上限 %2$s℃ を5分以上上回った | 理由コード表示。%1$s=現在室温、%2$s=許容帯上限 |
| reason_off_overshoot | 室温 %1$s℃ が許容帯を超えたため停止を指示 | 理由コード表示。%1$s=現在室温 |
| reason_hold_in_band | 室温 %1$s℃ は%2$sの中 | 理由コード表示。%1$s=現在室温、%2$s=許容帯名（例: 日中の許容帯） |
| reason_hold_await_observation | 前の指示の結果が不明なため、室温の変化を待っています | 理由コード表示（outcome_unknown 後の保留） |
| reason_hold_sensor_stale | 室温を取得できなかったため判断を見送り | 理由コード表示（センサー取得不可・鮮度切れ） |
| reason_hold_cooldown | 前の指示から時間がたっていないため見送り | 理由コード表示（cooldown 中） |
| reason_hold_not_home | 在宅を確認できないため見送り | 理由コード表示（不在・在宅不明・許可切れ） |
| reason_hold_paused | 自動調整を一時停止中のため見送り | 理由コード表示（一時停止中） |
| reason_cancel_presence_changed | 送信前に外出を検知したため取り消し | 理由コード表示（実行直前の再検証で取消） |
| reason_manual_rejected | SwitchBot が要求を拒否しました。もう一度お試しください | 理由コード表示（手動送信の明確な拒否） |
| reason_away_60_last_on | 最後の指示が%1$sで、その後の停止指示なし | 理由コード表示（外出1時間通知）。%1$s=command_* |
| reason_away_60_unknown | 運転状態が分からないため確認をお願いしました | 理由コード表示（状態不明時の外出1時間リマインダー） |
| reason_sensor_unavailable | 30分以上取得に失敗。自動の指示を止めました | 理由コード表示（センサー長期取得失敗） |
| reason_push_reregistered | アプリの再インストールを検知 | 理由コード表示（端末 epoch / 通知宛先の再登録） |
| notif_away_title | 外出から1時間です | 外出1時間プッシュ通知タイトル |
| notif_away_last_on | エアコンを消し忘れている可能性があります。最後の指示は%1$s（%2$s）で、その後の停止指示はありません。運転状態は未確認です。 | 外出1時間通知本文（最後がON指示）。%1$s=command_*、%2$s=時刻。確定ONと書かない |
| notif_away_trend_hint | エアコンが動いたままの可能性があります。外出後の室温傾向からの推定で、運転状態は未確認です。 | 外出1時間通知本文（温度傾向示唆）。暖房・冷房共通。不確実性を明記 |
| notif_away_unknown | 空調の消し忘れをご確認ください。このアプリでは運転状態を確認できません。 | 外出1時間通知本文（状態不明時・remindWhenUnknown=true） |
| notif_away_action | 詳細を開く | 通知タップ時の導線ラベル（通知から直接IR送信しない） |
| away_title | 外出の確認 | 外出の確認画面タイトル |
| away_still_away | %1$s 時点でも帰宅は確認されていません | 外出の確認画面の現在状態。%1$s=最新確認時刻 |
| away_returned | %1$s に在宅を確認しました | 外出の確認画面（すでに帰宅済みの場合）。%1$s=在宅確認時刻 |
| away_unknown_body | このアプリからの指示がないため、運転状態は分かりません | 外出の確認画面（指示履歴なし時） |
| away_no_auto_off | このアプリが自動でエアコンを止めることはありません。 | 外出の確認画面の仕様明示 |
| away_action_off | 停止指示を送る | 外出の確認画面の主ボタン（Filled）。送信確認後に実行 |
| away_action_dismiss | 何もしない | 外出の確認画面の補助ボタン |
| away_action_home | ホームへ | 外出の確認画面（送信後・帰宅済み時の遷移） |
| away_sent | 停止指示を送りました（%1$s 送信受付）。実際に止まったかは確認できません。 | 外出の確認画面（停止指示送信後）。%1$s=受付時刻。「停止済み」と断定しない |
| away_sent_followup | 室温が変わり始めるかは、しばらくしてから推移で確認できます | away_sent の補足。暖房・冷房どちらでも成立する表現 |
| settings_group_hvac | 空調 | 設定セクション見出し |
| settings_group_auto | 自動調整 | 設定セクション見出し |
| settings_group_notif | 通知 | 設定セクション見出し |
| settings_group_presence | 在宅の判定 | 設定セクション見出し |
| settings_group_connection | 接続 | 設定セクション見出し |
| settings_group_data | データ | 設定セクション見出し |
| settings_group_about | このアプリ | 設定セクション見出し |
| settings_season | 季節 | 設定項目（手動固定。自動切替しない） |
| season_heat | 暖房 | 季節の選択肢 |
| season_cool | 冷房 | 季節の選択肢 |
| settings_band_day | 日中の許容帯 | 設定項目 |
| settings_band_sleep | 就寝の許容帯 | 設定項目 |
| settings_sleep_time | 就寝時間 | 設定項目 |
| settings_sleep_lease | 就寝中の位置更新の遅れを許容 | 設定項目（就寝時の在宅許可延長トグル） |
| settings_sleep_lease_sub | 在宅を確認できた夜だけ、起床予定の1時間後まで自動調整を続けます | settings_sleep_lease の補足 |
| settings_mode | 動作 | 設定項目（動作モード） |
| mode_monitor | 観測のみ | 動作モード選択肢 |
| mode_shadow | 模擬（指示は送らない） | 動作モード選択肢 |
| mode_auto | 自動 | 動作モード選択肢 |
| settings_pause | 一時停止 | 設定項目 |
| settings_pause_none | なし | 一時停止していない時の値 |
| settings_notif_away | 外出1時間の確認 | 通知設定項目 |
| settings_notif_unknown | 運転状態が分からないときも通知 | 通知設定項目（remindWhenUnknown） |
| settings_notif_test | テスト通知を送る | 通知設定の実行項目 |
| settings_home_location | 自宅の位置 | 在宅判定設定（端末内保存） |
| settings_home_location_sub | 座標はこの端末にだけ保存 | settings_home_location の補足 |
| settings_radius | 判定の半径 | 在宅判定設定（内側・外側半径） |
| settings_perm_location | 位置情報の権限 | 権限状態行 |
| settings_perm_notif | 通知の権限 | 権限状態行 |
| perm_always | 常に許可 | 位置情報権限の状態値 |
| perm_granted | 許可 | 権限の状態値 |
| perm_not_granted | 未許可 | 権限不足時の状態値 |
| settings_endpoint | 接続先 | 接続設定項目 |
| settings_token_reset | アクセストークンを再設定 | 接続設定項目 |
| settings_diag | 診断 | 診断画面への入口 |
| settings_diag_sub | 接続・判断経路・通知の状態 | settings_diag の補足 |
| settings_morning | 朝の記録 | 朝の記録画面への入口 |
| settings_export | 履歴を書き出す | エクスポート項目 |
| settings_license | ライセンス | ライセンス・Open-Meteo 帰属表示への入口 |
| settings_version | バージョン | アプリバージョン行 |
| settings_offline_note | オフラインのため変更できません | サーバー保存項目の無効時補足 |
| settings_save_failed | 保存できませんでした | 設定保存失敗時のスナックバー |
| morning_question | 昨夜の寝室はどうでしたか | 朝の記録画面の質問見出し |
| morning_hot | 暑かった | 朝の記録の3択 |
| morning_ok | 快適だった | 朝の記録の3択 |
| morning_cold | 寒かった | 朝の記録の3択 |
| morning_summary_title | 昨夜の記録 | 昨夜の集計セクション見出し |
| morning_stat_out_of_band | 就寝の許容帯 %1$s–%2$s℃ の外だった時間 | 昨夜の集計項目。%1$s=下限、%2$s=上限（en dash） |
| morning_optional_note | 記録しなくても自動調整はそのまま動きます。 | 任意入力であることの補足 |
| morning_skip | 記録しない | 朝の記録の補助ボタン |
| morning_save | 記録する | 朝の記録の主ボタン（Filled） |
| morning_no_data | 昨夜のデータがありません | 昨夜の集計がないときの表示（3択は選択可） |
| morning_saved_local | 端末に保存しました。接続できたときに送ります | オフライン時の保存完了案内（記録は空調操作でないため後送可） |
| morning_save_failed | 保存できませんでした | 朝の記録の保存失敗メッセージ |
| diag_group_server | サーバー | 診断画面セクション見出し（項目キー自体は API フィールド名を翻訳せず表示） |
| diag_group_sensor | センサー・外気 | 診断画面セクション見出し |
| diag_group_decision | 判断 | 診断画面セクション見出し |
| diag_group_presence | 在宅・lease | 診断画面セクション見出し（診断画面のみ lease 表記可） |
| diag_group_push | 通知 | 診断画面セクション見出し |
| diag_copy | 診断情報をコピー | 診断画面ボタン（秘密値・自宅座標は含めない） |
| diag_recheck | 接続を再確認 | 診断画面ボタン |
| diag_as_of | %1$s 時点 | 診断画面のオフライン時表示。%1$s=最終取得時刻 |
| diag_unknown | 不明 | 診断画面の値が不明な項目 |
| diag_fetch_failed | 取得できませんでした | 診断画面の取得失敗メッセージ |
| diag_token_invalid | アクセストークンが無効です。設定から再設定してください | 診断画面のトークン失効エラー |
| setup_step | 手順 %1$d / 5 | 初回設定の進捗表示。%1$d=現在ステップ（1–5） |
| setup_1_title | サーバーに接続 | 初回設定 ステップ1見出し |
| setup_2_title | 自宅の位置 | 初回設定 ステップ2見出し |
| setup_3_title | 権限と通知 | 初回設定 ステップ3見出し |
| setup_4_title | 季節と温度 | 初回設定 ステップ4見出し |
| setup_5_title | 就寝中の自動調整 | 初回設定 ステップ5見出し |
| setup_url_label | 接続先 URL | ステップ1 入力欄ラベル |
| setup_token_label | アクセストークン | ステップ1 入力欄ラベル（平文表示や不要なクリップボード残留を避ける） |
| setup_paste | 貼り付け | ステップ1 入力補助ボタン |
| setup_check | 接続を確認 | ステップ1 疎通確認ボタン |
| setup_check_server | サーバー | ステップ1 疎通確認項目 |
| setup_check_token | アクセストークン | ステップ1 疎通確認項目 |
| setup_check_sensor | 温湿度センサー | ステップ1 疎通確認項目 |
| setup_check_ac | エアコンの操作経路 | ステップ1 疎通確認項目 |
| setup_check_ok_server | 接続できました | サーバー疎通 OK |
| setup_check_ok_token | 有効 | トークン検証 OK |
| setup_check_ok_ac | 経路を確認 | エアコン操作経路の設定確認 OK（実機IR送信や運転確認ではない） |
| setup_check_pending | 未確認 | センサー未取得・未確認時 |
| setup_check_note | 確認ではエアコンに指示を送りません。トークンはこの端末の保護された領域に保存します。 | ステップ1 の安全・セキュリティ説明 |
| setup_token_invalid | 無効です | トークン不一致時の項目結果 |
| setup_token_invalid_hint | トークンが正しいか確認して、もう一度貼り付けてください。 | トークン無効時の補足 |
| setup_server_unreachable | 接続できません | サーバー到達不可時の項目結果 |
| setup_offline | オフラインです。通信がつながってからもう一度お試しください | ステップ1 のオフライン時メッセージ |
| setup_use_current_location | 現在地を自宅にする | ステップ2 ボタン（本人操作でのみ設定し自動推定しない） |
| setup_inner | 在宅とみなす範囲 | ステップ2 内側半径ラベル |
| setup_inner_sub | ここに5分とどまると在宅 | setup_inner の補足 |
| setup_outer | 外出とみなす範囲 | ステップ2 外側半径ラベル |
| setup_outer_sub | ここを出ると自動の指示を止めます | setup_outer の補足 |
| setup_location_privacy | 自宅の座標はこの端末にだけ保存します。サーバーには在宅・外出の判定結果だけを送り、移動の記録は送りません。 | ステップ2 のプライバシー説明 |
| setup_perm_fine | 位置情報（正確な位置） | ステップ3 権限項目 |
| setup_perm_bg | 位置情報を「常に許可」 | ステップ3 権限項目 |
| setup_perm_notif | 通知 | ステップ3 権限項目 |
| setup_perm_bg_missing | 未設定。アプリを閉じている間は在宅・外出を判定できません | 背景位置未設定時の結果説明 |
| setup_perm_notif_missing | 未許可。外出1時間の確認通知を受け取れません | 通知未許可時の結果説明 |
| setup_perm_continue_note | 「常に許可」がなくても先へ進めますが、自動調整は在宅を確認できるまで動きません。 | ステップ3 進行可否の補足 |
| setup_notif_test_title | 通知テスト | ステップ3 通知テスト見出し |
| setup_notif_test_body | 外出1時間の確認が届くことを確かめます。 | ステップ3 通知テスト説明 |
| setup_notif_test_send | テスト通知を送る | ステップ3 通知テスト実行ボタン |
| setup_notif_test_received | %1$s にこの端末へ届きました | 端末表示を確認できた場合の結果。%1$s=受信時刻 |
| setup_notif_test_not_received | 届きませんでした。通知の設定を確認してください | 通知が届かなかった場合の結果 |
| setup_season_note | 季節（自動では切り替わりません） | ステップ4 季節選択のラベル |
| setup_bedtime | 就寝 | ステップ4 時刻入力ラベル |
| setup_wake | 起床 | ステップ4 時刻入力ラベル |
| setup_initial_note | はじめの値は仮の設定です。朝の記録や推移を見ながら、設定でいつでも変えられます。 | ステップ4 暫定初期値の説明 |
| setup_lease_why | 就寝中はスマートフォンが省電力になり、在宅の確認が遅れます。オフのままだと、夜中に自動調整が止まることがあります。 | ステップ5 目的説明（Doze 対策） |
| setup_lease_on_title | オンにすると | ステップ5 見出し |
| setup_lease_on_body | 就寝時間の前後に在宅を確認できた夜だけ、起床予定の1時間後（%1$s）まで自動調整を続けます。毎晩の操作は不要です。 | ステップ5 動作説明。%1$s=起床予定+1時間の時刻 |
| setup_lease_end_title | すぐに終了する場合 | ステップ5 見出し |
| setup_lease_end_body | 外出を検知したとき、位置情報の権限がなくなったとき、自動調整を一時停止したとき。 | ステップ5 即時失効条件 |
| setup_lease_limit_title | 検知できない場合 | ステップ5 見出し |
| setup_lease_limit_body | スマートフォンを置いたまま外出したときや、通信できないまま外出したときは、在宅のままとして扱われます。 | ステップ5 残る限界の説明 |
| setup_recommended | 推奨 | ステップ5 推奨設定ラベル |
| setup_initial_mode | はじめの動作 | ステップ5 初期モード見出し |
| setup_initial_mode_sub | データを集めるだけで、エアコンには指示しません。設定で「自動」に変えられます | ステップ5 初期モード（観測のみ）の補足 |
| setup_back | 戻る | 初回設定 下部ボタン |
| setup_next | 次へ | 初回設定 下部ボタン |
| setup_finish | 設定を完了 | 初回設定 ステップ5 主ボタン（Filled） |
