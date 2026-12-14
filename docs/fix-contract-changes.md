
## Backend → Android

- GET/PUT /v1/settings の settings に任意の weatherLocation を追加。本人が同意し端末で小数2桁に丸めた数値だけを {"weatherLocation":{"latitude":35.68,"longitude":139.76}} として送る。null で解除、省略は既存値維持。未設定は null またはキーなし。正確な自宅座標は送らない。
- FCM は data のみ。notificationId, kind ("test" / "away_reminder" / "dependency_failure"), title, body, expiresAt (UTC ISO) を送る。awayEpisodeId は外出だけ。テストの title は「テスト通知」。
- 表示後に Bearer 認証付き POST /v1/notifications/receipt へ {"installEpoch":"登録済みepoch","notificationId":"受信したID"} を送る。200 {"notificationId":"同じID","ackAt":"UTC ISO"}。重複可、別epochは409、存在しないIDは404。events の status は acknowledged、ackAt は初回報告受信時刻。タップとは別。
- GET /v1/status の presence.awayEpisode は {"id":"外出ID","startedAt":"UTC ISO"} または null。diagnostics.lastDecisionProvider は openai / workers_ai / rules / null。
- events の decision.data（type=decision の data）に temperatureC (数値|null), band ({minC,maxC}), sensorAgeMs (整数|null、取得からの経過), gate ("validated"/"cancelled"/"paused"/"permission"/"monitor"/"cooldown"/"shadow"/"disarmed"/"busy"), executable (boolean) を追加。旧履歴は追加フィールドなし。見送りも decision (rules,hold) として返す。command.decisionId で関連付ける。
