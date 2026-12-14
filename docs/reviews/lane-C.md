# Lane C 独立レビュー

対象 commit: `36ae367cc72f203ecfdab20b1ef5541e7c3c4f5b`。レビュー日: 2026-12-15（JST）。新規指摘は **blocker 0 / high 2 / medium 5 / low 0**。

## 実行したコマンドと終了ステータス

| コマンド・操作 | 終了ステータス / 結果 |
|---|---|
| `git status --short`、`git rev-parse HEAD`、`git rev-parse 36ae367` | 0。開始時は変更なし。HEAD は `f6546cc` |
| `git show --stat --oneline 36ae367`、`git ls-tree -r --name-only 36ae367` | 0 |
| `git diff --name-status 36ae367 HEAD` | 0。差分は `docs/progress.md` のみ |
| `git diff --name-status 36ae367 -- android docs/spec docs/ui-carbon docs/qa/device-qa-2026-12-15.md` | 0。対象コード・仕様・QA と作業ツリーに差分なし |
| `git diff --name-status 832f451 36ae367` | 0。実機 QA の APK 記載 commit との差分は QA 文書の追加のみ |
| `git show` による仕様・QA・対象 Android ソースの確認、`git log` による QA 記載 commit 以降の確認 | 0 |
| `cat` / `nl -ba` / `sed -n` / `wc -l` / `rg` / `rg --files` による仕様全文、Android、テスト、Carbon 正本、関連する presence/FCM サーバー処理の閲覧 | 0（パイプラインの終了値）。他レーンのレビュー・実装者の HANDOFF は未読 |
| `pgrep -af 'GradleWrapperMain\|GradleDaemon\|org.gradle.launcher'` | 0。検索自身以外の Gradle プロセスは検出せず、その後に単独でテストを開始 |
| `./gradlew --offline :app:testDebugUnitTest`（cwd: `android/`） | **0 / BUILD SUCCESSFUL、16秒**。29 tasks、2 executed / 27 up-to-date |
| Python 標準ライブラリで `android/app/build/test-results/testDebugUnitTest/TEST-*.xml` を集計 | 0。**34 tests / failures 0 / errors 0 / skipped 0** |
| `jar tf` / `javap -c -p` でキャッシュ済み Firebase Messaging 26.0.3、WorkManager 2.11.1 を確認 | 0。通知の背景表示分岐、同じ FID の登録 callback、APPEND_OR_REPLACE の依存関係を確認 |
| Python 標準ライブラリで本レポートの ID・severity 件数・必須項目を検査 | 0。C-01〜07、high 2 / medium 5 と各必須項目を確認 |

Git 閲覧等は必要に応じて `rtk proxy` を使用。外部 API・デプロイ・実機操作は行っていない。秘密設定や `.env` は読んでいない。以下の再現条件はコードに基づくもので、今回実機で再現したという意味ではない。

## Findings

### C-01 / high / R04・R18・T13・D06 — 遅着した HOME が、すでに保存した離脱を現在 snapshot から消す

- **file:line:** `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:87`、同 `:28`、`android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:35`。
- **確認済みの根拠:** DWELL は triggeringLocation の age が2分以内なら、直前に LEAVING/AWAY を保存していても HOME を保存する。観測の monotonic 時刻と最後の離脱観測の前後を比較せず、sequence は保存順に増える。fresh location も観測取得と保存の間を直列化していない。
- **再現条件:** 通信停止中、時刻 t0 の内側 DWELL が遅れ、t1 の外側 EXIT が先に保存される。その後 t0 の callback を t0+2分以内に処理する。古い HOME に大きい sequence が付く。復帰時の `presenceBatch` はそれを snapshot、EXIT を history にする。サーバーは history を現在状態へ適用しないため、離脱をまだ受信していなければ HOME 許可を作れる（`workers/climate/src/domain/presence.ts:130`）。
- **影響:** 端末では離脱を検知済みなのに、外出先で自動 ON・設定変更・OFF を許可し得る。HTTP 到着順の検査だけでは防げない。
- **推奨修正:** 同一 boot の観測 monotonic 時刻を比較し、離脱以前の HOME を現在 snapshot に採用しない。判定・最新行の読み出し・保存を同じ直列化境界に置く。EXIT→古い DWELL、EXIT→取得中だった古い位置、オフライン復帰を固定時刻で検証する。

### C-02 / high / R04・R18・R20・D04・D06 — expedited の離脱配送が、通常配送の backoff 待ちに連結される

- **file:line:** `android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:19`（特に `:24`、`:99`）。
- **確認済みの根拠:** 通常・緊急とも同じ `presence-delivery` に `APPEND_OR_REPLACE` で追加する。SDK 2.11.1 の EnqueueRunnable も、未成功の既存 work を prerequisite とし、FAILED/CANCELLED の場合だけ置換する。`Result.retry()` の ENQUEUED/backoff 中は置換しない。
- **再現条件:** 通常配送が一時的な503等で再試行待ちになった後に、ネットワーク・サーバーが復旧し、端末が EXIT または権限喪失を保存する。新しい expedited work は既存 work の成功まで BLOCKED となる。periodic からの追加も同じ待ち列に入る。
- **影響:** OS の Doze 制約に加え、アプリ自身の依存関係によって許可取消が遅れる。クラウドの通常 HOME 許可や就寝延長が残っている間、検知済みの離脱を制御へ反映できない。
- **推奨修正:** 許可取消の配送を、通常 work の backoff に依存しない unique work として起動する。既存の `syncLock` と durable outbox で同時配送を調整し、通常再試行待ちの途中に EXIT を入れて即時配送を試みる試験を追加する。

### C-03 / medium / R18・R20・T13・D06 — presence の応答喪失後、正当な同一イベント再送が400になる

- **file:line:** `android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:28`、`android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:90`。照合先: `workers/climate/src/home/service.ts:246`。
- **確認済みの根拠:** Android は同じ eventId/sequence の再送時にも `observationAgeMs` を経過時間分増やす。一方、サーバーは保存済みイベントから receivedAt だけを除き、age を含む全項目の canonical 比較で不一致なら400を返す。worker は400を永続失敗にする。
- **再現条件:** サーバーが snapshot を保存した直後に HTTP 応答だけを失い、新しい観測がまだない状態で再配送する。age が異なるため拒否され、未 ACK の最新行が残る。新しい観測を作れない間は、次の work も同じ拒否になる。
- **影響:** 通信復旧だけでは outbox を回復できず、heartbeat・履歴配送・就寝継続の整合確認が止まる。新しい snapshot が生成されれば回復し得るが、位置 null/Doze 中には保証されない。既存 unit test は age 増加と batch の構成を別々に確認しており、この往復を検証していない。
- **推奨修正:** イベントの不変項目と配送ごとの age を区別し、正当な重複は ACK する。初回の receivedAt と適用結果を維持し、重複 HOME で許可を延ばさない。サーバー commit 後の応答切断を含む往復試験で確認する。age を固定するだけの修正は未着イベントの鮮度を偽るため避ける。

### C-04 / medium / R06・R20・T17・D09 — 同じ FID の正常登録 callback がサーバー再登録に届かない

- **file:line:** `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:58`、`android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:84`。関連: `workers/climate/src/home/service.ts:1335`。
- **確認済みの根拠:** `onRegistered` は FID を保存して sync を予約するが、登録済み fingerprint の失効・世代更新をしない。worker は epoch:FID がローカル cache と同一なら device/register を呼ばない。サーバーは UNREGISTERED で宛先を null にする。キャッシュ済み SDK の `register()` は同じ FID でも callback を呼べるが、Android 側の fingerprint は変わらない。
- **再現条件:** 登録済み端末の宛先をサーバーが UNREGISTERED により失効させた後、同じ FID について正常登録 callback が来る。
- **影響:** 次の正常登録を受けてもサーバーの宛先が空のままで、外出確認通知が再開しない。サーバー側が再送を停止する処理自体は妥当だが、Android からの回復が欠ける。
- **推奨修正:** 正常登録 callback を未同期の登録世代として記録し、同じ FID でも認証済み device/register の ACK まで配送する。UNREGISTERED→同一 FID callback→登録 ACK→通知再開を検証する。

### C-05 / medium / R06・R18・T17・D10 — 背景通知はアプリの期限・重複判定を通らない

- **file:line:** `android/app/src/main/java/dev/roomclimate/notifications/ClimateMessagingService.kt:66`、同 `:40`。送信形式: `workers/climate/src/adapters/fcm.ts:129`。
- **確認済みの根拠:** サーバーは notification と data を併送する。SDK 26.0.3 の FirebaseMessagingService は背景時に DisplayNotification で表示して return し、アプリの `onMessageReceived` に到達しない。アプリの notificationId cache、expiresAt 検査、`setOnlyAlertOnce`、`setTimeoutAfter` はこの callback 内の経路にしかない。サーバーは SDK 表示用の timeout を指定していない。
- **再現条件:** アプリが背景・ロック中に受信し、通知を残したまま期限を過ぎる。または送信結果の喪失等で、同じ業務 notificationId を別 FCM message として受信する。
- **影響:** 配送 TTL はあるが、表示後の通知は期限で消えず、notificationId 単位の重複抑止も働かない。同じ tag による置換はされても、再表示・再通知を抑えるアプリの記録は残らない。タップ後に最新 status を取得するため、古い通知だけで IR を即実行する問題はない。QA-05 の受付/表示の区別に加え、背景経路そのものの差がある。
- **推奨修正:** 前景・背景で期限と業務 ID の重複抑止を同じ契約にする。アプリで表示する形式へ統一するか、SDK 自動表示に必要な期限・再通知抑止を設定する。ロック中、期限経過、同一業務 ID/別 message ID を D10/T17 で確認する。

### C-06 / medium / R15・R21・D16 — 期間全体の「指示回数」とマーカーを直近50件だけで表示する

- **file:line:** `android/app/src/main/java/dev/roomclimate/ui/TrendScreen.kt:60`、同 `:66`、`android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:175`、`android/app/src/main/java/dev/roomclimate/data/ClimateApi.kt:54`。
- **確認済みの根拠:** 推移を開くと events を limit=50 の1ページだけ取得し、`commandsInRange` はその配列だけから指示回数・マーカーを作る。nextCursor が残っていても「一部」の表示や期間分の追加取得がない。ホームへの移動でも events は先頭ページへ置き換わる。
- **再現条件:** 7日表示など、対象期間に50件を超える判断・通知・指示がある。古い指示が2ページ目以降にある。
- **影響:** 実際には指示があってもグラフから消え、「指示0回」等の不正確な期間統計になる。Carbon の操作マーカーと回数表示、指示ベースの履歴確認を満たさない。
- **推奨修正:** 対象期間の指示を有界に取得するか、期間集計・マーカー用 API を使う。全件未取得なら確定回数として表示しない。50件を境界に指示が前後ページへ分かれるケースを検証する。

### C-07 / medium / R21・D16 — 設定の Switch と名称がアクセシビリティ上で結び付いていない

- **file:line:** `android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:172`（使用箇所 `:216`、`:219`、`:221`）。
- **確認済みの根拠:** Toggle は clickable Row の Text と、独立して操作可能な `Switch(checked,onChecked)` を並べる。Row に toggleable/Role.Switch を付けず、Switch にも名前を付けない。子 Switch が独立した操作ノードになるため、行を一つの名前付きスイッチとして扱う構成になっていない。
- **影響の推論:** TalkBack では名称のない Switch と別のクリック行が現れ、就寝延長・不明時通知のどれを変更するか分かりにくくなる。今回、実機の semantics tree と発話は測定していない。
- **推奨修正:** 行全体を名前付き `toggleable(role=Role.Switch)` にし、子 Switch の onCheckedChange を null にする等で一つの操作ノードにまとめる。TalkBack とキーボード操作で名称・現在値・変更結果を確認する。

## 既知 QA-01〜07 の妥当性と追加の影響（新規件数には含めない）

QA 記録の APK 記載 commit `832f451` と対象 commit のコードは同じ。以下を後続修正済みとは扱っていない。

| 既知項目 | コードとの照合・追加の影響 |
|---|---|
| QA-01 トークンがツリーに平文 | 実機で得た証跡として維持。ただし対象ソース `SettingsAndSetup.kt:60` は BasicSecureTextField / Hidden / password semantics を指定しており、記録だけでは漏洩経路を特定できない。漏れるなら個人用 API 全操作に使える Bearer の露出なので優先度が高い。同一 APK hash の UI ツリーを、秘密値を保存せずダミー入力で再確認する必要がある。 |
| QA-02 テスト通知のタイトル | 妥当。サーバーが null episode を空文字で送り、Android は null 以外を外出扱いする（`ClimateMessagingService.kt:48`）。背景は SDK 側の「空調の確認」、前景は「外出から1時間です」と表示経路でも異なる。テスト通知タップも MainActivity から Away 画面へ進む。新規の C-05 は期限・重複処理の差を扱う。 |
| QA-03 全画面 FLAG_SECURE | 記録された実機現象は維持。ただしソース上は ConnectionForm の DisposableEffect だけで追加し、dispose 時に解除する（`SettingsAndSetup.kt:46`）。MainActivity に全画面設定はない。設定終了後・再作成後を同じ APK で再確認しない限り、全画面への恒久適用とも解消済みとも断定できない。D01/D16 の画像比較は未完了。 |
| QA-04 自宅未設定を権限不足表示 | 妥当。`HomePresentation.kt:24` が未設定と権限不備を同一条件で表示する。OS 設定を直しても解決しない導線になり、観測のみが動いている理由も読み取りにくい。 |
| QA-05 表示した通知が履歴で未確認 | 慎重な表示は妥当。「受信時の表示確認報告が未反映」の範囲にとどまらず、Android はローカル cache にしか displayed を保存せず、表示 ACK API の呼出し自体がない。背景はその cache 更新にも到達しない。表示完了をサーバーに報告するか、未確認を意図した仕様として表示・QA の期待値を明示する必要がある。 |
| QA-06 外気が -- | 気象の概略座標未設定という記録と矛盾しない。未取得を0℃で埋めない表示は妥当。正確な自宅座標を Android に保存することと、気象の概略位置を設定することは別なので、自宅設定だけで気象が復旧したと判定しない。 |
| QA-07 IME と adb 入力 | QA 手順の注意として妥当。アプリの自動化・在宅判定の不具合とは計上しない。 |

## 確認したが問題なし

- **getLastLocation 禁止・位置の鮮度:** 呼出しなし。getCurrentLocation は maxUpdateAge=0、取得期限、null の処理があり、fresh 判定は monotonic age と精度・内外半径を使う。曖昧な中間帯で HOME を更新しない。ただし C-01 の観測順序は別問題。
- **位置情報の送信範囲:** 正確な自宅座標は noBackup の DataStore に保存し、presence DTO に座標を持たない。fine と background を分けて案内し、approximate のみでは healthy にしない。
- **durable outbox の基本:** 採番・保存は Room transaction。最新 snapshot と最大100件の履歴を分離し、ACK された ID だけを削除する。前 boot のイベントは古い age として扱い、壁時計変更で HOME を若返らせない。C-01〜03 を除くこの構成は妥当。
- **background / 再起動の構成:** 15分 periodic は測位・配送用で、クラウド制御のタイマーではない。測位 work に network 制約を付けず、離脱は durable 保存後に expedited を要求する。boot、更新、unlock、位置設定・時刻変更と onResume に再整合経路がある。常時 GPS/常時 FGS はない。force-stop 中の無人復旧を保証する実装・表示は見当たらない。
- **FCM の基本:** stable BoM 35.3.0 / Messaging 26.0.3、Manifest の installation ID opt-in、onRegistered、fid 宛先を使用。UNREGISTERED だけでサーバー宛先を失効させ、単なる payload 不正を一律 FID 削除にしない。ただし C-04/C-05 と QA-05 が残る。
- **Keystore / backup:** Bearer は Keystore AES-GCM で暗号化し noBackup に保存。自宅座標・epoch・FID・Room/outbox も noBackup。allowBackup に加え cloud-backup / device-transfer の除外 XML がある。復号失敗は null として扱う。送信側 API 秘密鍵を Android ソースに埋め込む実装は見当たらない。
- **手動 command / オフライン:** OkHttp の暗黙再送・redirect を止め、応答喪失時は同一 key/同一 body を最大1回だけ再要求する。端末保存は結果照会用で、古い命令の自動配送用ではない。commandId がなければ server の確認時刻で31秒以上経過してから同一要求で照会する。端末壁時計の変更で intent を延長しない。
- **pause / settings:** 操作前に status/settings を再取得し、ACK と revision/version を受けて確定する。通信失敗時に停止済みへ楽観更新せず、反映不明を示す。OFF と一時停止は分離され、手動 OFF は不在時も要求できる。
- **Carbon の基本:** 無彩色と青緑、20dp 余白、56sp/22sp の数字、下部4タブ、6時間ミニグラフ、直近3履歴、観測した在宅と許可期限の分離を実装。250個の正本コピーと書式引数は CarbonCopyTest で一致。「運転状態は不明」、取得 age、外気推定・ライセンスを表示し、架空の節約額を出さない。
- **グラフ・cache:** 温度/湿度/外気は別パネル。欠測 bucket を生成して線を切断し、0埋め・滑らかな補間をしない。7日表示には min/max/count がある。オフラインは cache と最終更新を示し、制御を無期限にキューへ入れない。ただし指示回数は C-06。

## 未確認の領域

- 今回、端末・外部 API は操作していない。既存記録で確認できるのは D01/D02/D10 の一部とホームの実データ表示のみ。D03〜D09、D10 の背景/ロック/拒否、D15/D16、および一晩の D05/D18 の合格証跡は得ていない。
- C-01〜C-05 の条件を実機/WorkManager/サーバー統合で故障注入していない。34件は JVM unit test であり、Room 実 DB、receiver/service の寿命、WorkManager の実行順、FCM 配送、Compose semantics を通す試験ではない。
- 再起動後 unlock、権限の自動失効、位置サービス OFF/ON、force-stop・task swipe・process kill を分けた復旧、自然/forced Doze、通知 channel 無効化、バックアップ移行・Keystore 失効後の再設定は実機未確認。
- QA-01/03 のソースと実測の食い違い、ダミートークンでのアクセシビリティ検査、実機同寸法の Carbon 比較、大フォント・小画面・ダーク・TalkBack の見切れと操作性は未確認。静的な構成一致を D16 PASS とは扱わない。
- 実地 Geofence の遅延・IR 到達・センサー/Hub 障害・一晩の快適性は今回のコードレビューだけでは判定できない。全要件の traceability と本番運用の最終受入も本レーンでは認定していない。
