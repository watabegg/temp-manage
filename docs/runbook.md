# Temp Manage 運用手順

リポジトリ直下で実行する。以下は staging の例。本番では対象環境と Worker 名を [doctor](doctor.md) で照合し、`staging` を `production` に替える。

## 緊急停止と再開

1. Android のホームで「おまかせ」をオフにする。サーバーの応答で `control.paused=true` を確認する。通信失敗時は停止を確認できていない。
2. pause は新しい自動指示を止める。送信済みの指示は取り消せず、電源も切れない。必要なら実機で停止する。
3. 実機への送信を抑止して検証するには、Climate と Gateway の `ACTUATION_MODE` がともに `fake` の staging を使う。production は両方とも `live` 固定で、片方でも `fake` にするとデプロイ前の構成検査が失敗する。staging への配備では本番は止まらない。
4. 復旧後は新しい在宅観測と実機の状態を確認し、ホームで「おまかせ」をオンに戻す。サーバーの停止解除と在宅許可をそれぞれ確認する。

## デプロイ

1. `node scripts/doctor.mjs` で配備先を確認し、現在の両 Worker のバージョンと対応するコミットを控える。
2. `node scripts/deploy.mjs staging` でビルドする。`--apply` を付けるまで配備しない。
3. `node scripts/deploy.mjs staging --apply` で Gateway、Climate の順にビルド・配備する。途中で失敗したら、どちらまで更新されたか確認する。
4. staging は Cron を登録しない。DB 移行、在宅同期、通知受付、停止と復旧を確認し、毎分の取得・判断・通知配信はローカルの HomeService.tick テストで確認する。本番は対象 APK と Worker の受入完了後、停止を確認してから同じ順で進める。配備後にログと端末の状態を確認する。
   staging の `triggers: []` では既存の Cron は削除されないため、Cloudflare API で手動削除する。

## ロールバック

スキーマ v3 では `optimizer_state` テーブル、v4 では `commands_state` 索引だけを追加しています。v2 ビルドに戻す際も削除は不要です。

**ロールバック先は e376c94 以降のビルドに限る。v1（35571e6 以前）へは戻さない。** v2 で通知テーブルに `delivery_epoch` が増え、v1 の列指定なしの INSERT は失敗する。

1. 一時停止の反映を確認する。上記の範囲から動作確認済みのコミットを選び、そのソースで両 Worker を再配備する。Durable Object の名前空間や SQLite データは削除しない。
2. 通知の保存と端末同期を確認する。`issuing` の指示は再送せず、実機の状態を確認する。旧ビルドで在宅判定の修正が失われる場合は自動調整を停止したままにする。

## 秘密値の更新とキーのローテーション

1. 発行元で新しいキーを用意する。対象ごとに次のコマンドを使い、保護された入力元から JSON オブジェクトを標準入力へ渡す。値は引数、履歴、ログ、一時ファイルに残さない。
   - `node scripts/secrets.mjs staging climate` は `APP_TOKEN`、`OPENAI_API_KEY`、`FCM_CLIENT_EMAIL`、`FCM_PRIVATE_KEY` 用。
   - `node scripts/secrets.mjs staging gateway` は `SWITCHBOT_TOKEN`、`SWITCHBOT_SECRET`、`SWITCHBOT_METER_ID`、`SWITCHBOT_AC_ID` 用。
2. 更新する名前と空でない文字列値だけを渡す。入力は全体で 65,536 バイト以内。組で使う認証情報は一緒に更新する。終了コード 0 と `Secrets updated.` を確認する。
3. `APP_TOKEN` はサーバー更新後に端末でも再設定する。対象の接続・動作を確認し、発行元で旧キーを失効させる。漏えい時は旧キーの失効を優先する。

## ログ

別々の端末で次を実行し、同じ時間帯の呼び出しとエラーを照合する。

```sh
cf observability tail --worker room-climate-staging
cf observability tail --worker room-climate-gateway-staging
```

production では Climate の毎分の実行と Gateway のセンサー取得を確認する。staging では Cron がないため、定期取得・自動判断・通知配信は実行されない。`sensor_unexpected` が出たら `component` と `reason` で発生箇所を絞る。閲覧には対象 Worker のメタデータへのアクセス権が必要。対象リリースの24時間の CPU・SQL 使用量は未確認。

## SQLite の使用量

通常 tick は runtime の分スロットで重複を防ぎ、tick ジョブと未使用の予測履歴は新規保存しない。日次指標は runtime に毎分保存し、optimizer_state には15分ごと・判断時・送信時・日付変更時に反映する。`GET /v1/optimizer` は未反映分も返す。

15分・1時間集計は最後に完了したバケットから追いつき、削除は6時間ごとに各テーブル最大2,500行を処理する。境界の tick が欠けても次回実行する。移行前の大量の予測・ジョブ履歴はこの上限内で順次削除する。
