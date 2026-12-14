# Temp Manage 修正再レビュー

**判定: production へ進めない。staging は IR を抑止した検証用途に限る。** 離脱済みの端末が古い HOME を採用し直す条件が残る（C-01 / R-01）。v1→v2 migration の再適用防止と例外時のロールバックはローカル workerd で確認できたが、移行後に旧コードへ戻すと通知 INSERT が失敗する（R-02）。実機受入と運用計測も未完了。

## 対象と件数

- Backend: `e376c941ae1bc0d378798da2f90b29437e98c4d0`
- Android / レビュー時 HEAD: `400931d095b7a951bc870d9b6a48ace8b349568a`
- 差分: `35571e62111524626f4fb9e1312c6b593f8516fa..400931d095b7a951bc870d9b6a48ace8b349568a`。コード中心。前回3レーン、gap-check、実機QA、修正報告2件、契約変更メモと照合。
- 前回46 ID: **解消38 / 部分4 / 未解消4**。未完了は部分を含め8 ID。重複する症状にも資料ごとの判定を付けた。
- 新規: **blocker 0 / high 1 / medium 1 / low 0**。R-01 は C-01 の修正で残った条件であり、独立した別の問題として二重加算しない。

ここで「解消」は指摘されたコード上の原因の解消を表す。対象署名APKによる実機試験の合格は表さない。秘密値・`.env` 類は閲覧せず、デプロイ・外部API・実端末操作は実施していない。リポジトリへの変更は本書のみ。補助ハーネスは `/tmp/temp-manage-rereview/` に置いた。オーケストレータ向け中間レビューとして直接記載し、外部ライターは使用していない。

## 実行コマンドと終了ステータス

原則 cwd はリポジトリ直下。通常の Git / ファイル閲覧は同種の反復をまとめた。RTK の省略を避ける箇所には `rtk proxy` を使用。

| コマンド | 終了 | 結果 |
|---|---:|---|
| `git status --short`、`git log -4 --oneline`、`git rev-parse HEAD e376c94 400931d 35571e6`、対象範囲の `git diff` / `git show` | 0 | 開始時クリーン。対象コミットと実コードを確認 |
| `cat` / `nl -ba` / `sed` / `rg` / `rg --files` / `javap`、PythonによるJUnit集計・文書の存在確認 | 原則0 | コード、前回指摘、テスト、成果物を照合。AGENTS.md 検索は該当なしで1、存在しない kotlin-stdlib 2.3.21 の所在確認は2。その後キャッシュ済み2.3.10を使用 |
| `rtk proxy pnpm -r typecheck && rtk proxy pnpm -r test` | 1 | 共通キャッシュのランチャーが読み取り専用ロックパスで停止。検査本体は未実行 |
| `BUILD_CACHE_BYPASS=1 rtk proxy pnpm -r typecheck && BUILD_CACHE_BYPASS=1 rtk proxy pnpm -r test` | **0** | 両Workerの型検査、Climate **196件**、Gateway **11件**成功。共通設定は変更せず |
| `rtk proxy node contracts/validate.mjs` | **0** | OpenAPI、20 schema、16操作、81 fixture成功 |
| `ORG_GRADLE_PROJECT_withoutFirebase=true ./gradlew --offline :app:testDebugUnitTest`（cwd: `android/`） | 0 | UP-TO-DATE。秘密の google-services.json を処理しない設定 |
| `ORG_GRADLE_PROJECT_withoutFirebase=true ./gradlew --offline :app:testDebugUnitTest --rerun`（同上） | **0** | テストtaskを実行。JUnit XML: **52件、failure/error/skipped 0** |
| `BUILD_CACHE_BYPASS=1 rtk proxy node /tmp/temp-manage-rereview/run.mjs` | 準備2回は1、最終0 | 初回2回はMiniflare 5のoptions形式への対応漏れ。`convertV4MiniflareOptions` 使用後、実Repository・HomeService・presence関数をバンドルしてworkerdで検証。下記migration、R-01、R-02を確認 |
| `rtk proxy java -cp <アプリのruntime classes.jar>:<kotlin-stdlib-2.3.10.jar>[:<kotlinx-serialization-core-jvm-1.9.0.jar>] /tmp/temp-manage-rereview/PresenceRepro.java` | 1 → **0** | 初回はserialization jar不足。追加後、実際にコンパイルされた `PresenceReducer.advance` と `newerHome` で R-01 を再現。Controllerの保存式による行はハーネスで組み立てた |
| Pythonによるfinding一覧検査、`rtk proxy git diff --no-index --check /dev/null docs/reviews/rereview.md`、`rtk proxy git diff --exit-code HEAD -- workers android contracts scripts`、`rtk proxy git status --short` | **0** | 46 IDの網羅・件数一致、文書の空白エラーなし。コード差分なし、追加は本書のみ |

Vitest は `envDir:false` / `config:false` と未モックfetch禁止を確認して実行。追加workerdも `configFile:false` / `envDir:false`、外向きfetch禁止。Gradleはoffline。検証は外部サービスとの疎通を含まない。

## 前回 finding ごとの判定

表の `service` / `repository` は `workers/climate/src/home/`、Android のパスは `android/app/src/main/java/dev/roomclimate/` を起点とする。

### Lane A / B / C

| ID | 判定 | 実コードで確認した根拠・残り |
|---|---|---|
| A-01 | 解消 | `workers/climate/src/domain/candidates.ts:115`。1℃差の制限を同季節・直前ON・今回setに限定。季節変更後のset/offを両方向で検証するdomain試験が成功 |
| A-02 | 解消 | `service.ts:1213`。未評価予測の取得条件をdue時刻から2分以内に限定。古い20件を飛び越えて評価を再開する試験が成功 |
| A-03 | 解消 | `workers/climate/src/domain/prediction.ts:55`。実時刻差で継続を算出し、1.5分超の欠測と逆向き変化で打ち切る。4分/5分・欠測・反転の試験が成功 |
| A-04 | 解消 | `ui/HomeAndHistory.kt:34`、`ui/TrendScreen.kt:55`、`ui/DiagnosticsScreen.kt`。取得と測定を分離し、測定時刻nullは不明。文字列も「取得」を明記 |
| A-05 | 解消 | `ui/HomePresentation.kt` の `Weather.fresh` と `ui/HomeAndHistory.kt:231`。取得・元時刻の両方を60分で検査し、古い値を現在値から外す。「外気（推定）」を使用 |
| A-06 | 解消 | `service.ts:265`。配送age以外の不変項目を照合。`applySnapshot` は適用済みsequenceを再適用せず、元の証拠・許可期限を維持。再送fixtureとservice試験が成功 |
| B-01 | 解消 | A-02と同じ取得条件・復旧試験を確認 |
| B-02 | 解消 | `service.ts:1466`。送信待ちの各行をtransactionで再取得し、generation・status・再試行時刻・回数を再検査。別tickが先にBを完了させる競合試験が成功 |
| B-03 | 解消 | `migration-0002.ts:2` の `(status,lease_until)` と `jobs(at)`。回復処理のrowsReadを検査する試験が成功。v1からのindex追加も追加ハーネスで成功 |
| B-04 | 解消 | `repository.ts` の `maintain` がsaved_requestsを365日・100件単位で削除。`service.ts:424` / `:479` は指示のpreparedAtを保持。期限・遅延完了の試験が成功 |
| C-01 | **部分** | transaction内の観測時刻比較で単純なEXIT→古いHOMEは拒否する。ただしAWAY遷移で比較基準が巻き戻る。**R-01を参照。highの影響が残る** |
| C-02 | 解消 | `sync/ClimateWork.kt`。取消は別名 `presence-revocation` のREPLACE、通常は `presence-delivery`。通常backoffのprerequisiteから分離。実OSの配送時刻は未測定 |
| C-03 | 解消 | A-06と同じ。Androidはageを増やし続け、Backendが正当な重複をACKする |
| C-04 | 解消 | `data/LocalStore.kt` のdestination更新で世代を増加。`notifications/ClimateMessagingService.kt` の同一FID callbackも更新し、`sync/ClimateWork.kt` はepoch/FID/世代のACK済みfingerprintと比較 |
| C-05 | 解消 | `workers/climate/src/adapters/fcm.ts:129` はdataのみ。Androidは前景・背景共通のparse/displayで期限・権限・channel・業務IDを検査し、notify後の記録を保存。実FCM背景・ロック試験はGAP-001に残る |
| C-06 | 解消 | `data/ClimateApi.kt` の `rangeEvents` が期間を最大20ページ走査。`ui/TrendScreen.kt:67` は未完了を「一部」と表示。グラフの読み上げも「表示中の指示」。51件と循環cursorの試験が成功 |
| C-07 | 解消 | `ui/SettingsAndSetup.kt` のToggleは行全体の `toggleable(role=Role.Switch)` と子 `Switch(...,null)`。OS権限は状態と矢印を持つ遷移行。TalkBack実測はGAP-014に残る |

### gap-check

| ID | 判定 | 実コードで確認した根拠・残り |
|---|---|---|
| GAP-001 | **未解消** | 同一リリースの署名APK・exact Worker versionによるD01–D18受入、実地・障害・一晩試験の新しい証跡なし。highの受入ゲートを維持 |
| GAP-002 | 解消 | `ui/HomeMap.kt:53` 以降。MapLibre/OpenFreeMap、タップ・ドラッグ、実距離の二重円・半径変更、明示保存、帰属リンク、失敗時再試行が存在。現在地はカメラ移動だけ。ライフサイクルとreleaseの範囲は後述 |
| GAP-003 | 解消 | FCMにkind/title/bodyを追加。Android `parsePush` は空の外出IDを拒否。testは専用題名、episodeなしで診断へ遷移 |
| GAP-004 | 解消 | `ui/HomePresentation.kt` が未設定を権限不足より先に判定。`ui/HomeAndHistory.kt:23` は未設定なら地図、設定済みなら権限へ遷移 |
| GAP-005 | 解消 | `service.ts:1396` のreceiptは認証経路・current epoch・delivery_epoch・notificationIdを検査し初回ackAtを保持。Androidは表示記録とreceiptをRoom transactionで保存しReceiptWorkerで配送。送信完了とACKの競合試験も成功。タップとは別 |
| GAP-006 | 解消 | `ui/SettingsAndSetup.kt:266` の専用同意操作、`ClimateApi.kt` のHALF_UP小数2桁化と通常保存時キー省略。解除は明示null。Backendは精度を検査し、null時は旧環境値fallbackも停止。AI設定入力から位置を除外 |
| GAP-007 | 解消 | `service.ts:626` の `candidateInput` が受付済み同季節ONの10–60分後、5分以上の連続した有効な帯外観測から強化条件を供給。候補生成の1℃・回数・間隔制限を維持。heat/cool両試験成功 |
| GAP-008 | 解消 | `home/calibration.ts` / `domain/calibration.ts`。日次学習、非重複の訓練/holdout、30点以上・3夜以上・baseline改善・P90条件、版付き保存/読込と夜間候補への接続を確認。昇格と不採用の試験成功。確認OFFラベルがないoff_responseを無効に保つ判断は維持 |
| GAP-009 | 解消 | `service.ts:956` / `:1019` / `:1167` が判断文脈と見送りをdecision履歴へ保存。取消は理由も差し替える。`ui/HomeAndHistory.kt:213` がdecisionIdを結合し、未取得なら追加ページを読める |
| GAP-010 | 解消 | statusのawayEpisodeに不変の開始時刻を追加。`ui/ClimateViewModel.kt:77` はAway用1時間系列を取得。`ui/HomeAndHistory.kt:239` は現在episode照合・取得経過・期間・古い系列の抑止を実装。異なるepisodeの停止操作を隠す |
| GAP-011 | 解消 | `data/ClimateApi.kt` の `writeExport` はページ間1.05秒、429時は同cursorで一度再試行。出力close後だけ成功表示。1001件のJSON再読込試験成功 |
| GAP-012 | 解消 | statusにlastDecisionProviderを追加。診断はprovider名別health/attempts、判断回数、in/out tokens、FID末尾を表示。コピーはstatus DTOで、トークンや正確座標を含めない |
| GAP-013 | 解消 | C-06と同じ。通常履歴と別の期間走査結果を使用し、未完了時に確定総数と表示しない |
| GAP-014 | **部分** | debug Previewは本番部品・各設定・初回段階・小幅/大字等へ拡充。実地図、通知トレイ、TalkBack、実機領域のD16受入は未実施。静的文字列テストをsemanticsの実測とは扱わない |
| GAP-015 | **未解消** | 対象署名APKのダミートークン入力/貼付後のuiautomator・TalkBack回帰証拠なし。QA-01のコード対応だけでは実機 finding を閉じない |
| GAP-016 | **未解消** | 対象APKで接続画面のみ撮影不可、離脱後に撮影可能という回帰証拠なし。QA-03の静的スコープ確認とは分ける |
| GAP-017 | 解消 | `ui/SettingsAndSetup.kt` のPermissionContentは通知権限をSettingsRowで表示。実際の設定値remindWhenUnknownだけがSwitch。存在しない外出通知設定を操作する構成は除去 |
| GAP-018 | **未解消** | `docs/runbook.md` / `docs/doctor.md` は存在せず、対象リリースの24時間CPU/SQL等の実測追加もない。特にR-02を踏まえたrollback手順が必要 |
| GAP-019 | 解消 | `service.ts:678` のaccountingは予約費用と精算額を分離し、既知usageを入力/出力別単価で精算。欠測は予約維持。同一日と日跨ぎ/遅着の試験成功。v1の当日costを移行時に実費へ再構成する処理はなく、当日残額は引き続き保守的になり得る |
| GAP-020 | 解消 | `ui/Glyphs.kt` のSettingsは `ic_settings`。12 VectorDrawableと出典/Apache-2.0を確認。独自の歯車Canvasは除去。出典確認の限界は後述 |
| GAP-021 | 解消 | Away/Diagnostics/Setupは本文をweight付きスクロール領域にし操作行を下部へ分離。4 segmentとtopbarの段階表示がある。実機の見切れはGAP-014で未確認 |
| GAP-022 | 解消 | QA記録でIME切替・復元済み。アプリの修正項目ではない。今回adb入力は実施していない |

### 実機QA finding

| ID | 判定 | 根拠・残り |
|---|---|---|
| QA-01 | **部分** | `ui/SettingsAndSetup.kt:76` はBasicSecureTextField/Hidden、Password IME、値を含めないclearAndSetSemantics/password属性、保存状態を使わないTextFieldState。静的には改善。ただし前回の平文露出を対象APKで再測定していないため解消認定しない（GAP-015） |
| QA-02 | 解消 | GAP-003と同じ。専用kind/題名と診断への遷移をコード・試験で確認。実通知の再受入はGAP-001に残る |
| QA-03 | **部分** | `ui/SettingsAndSetup.kt:54` のConnectionContentがLocalActivityのwindowに設定し、disposeでclear。MainActivityに全画面指定なし。Setupの次段階/別screenではConnectionContentが外れる構成。対象APKで離脱後の撮影は未測定（GAP-016） |
| QA-04 | 解消 | GAP-004と同じ。自宅設定とOS権限を別の原因・導線に分離 |
| QA-05 | 解消 | GAP-005と同じ。notify後のdurable receiptとBackendの冪等ACKが接続済み。FCM受付だけで表示済みにしない |
| QA-06 | 解消 | GAP-006と同じ。本人同意の概略気象位置を設定できる。未同意時の「--」自体は正しい。実Open-Meteo疎通は未実施 |
| QA-07 | 解消 | GAP-022と同じ。QA手順上の問題として処置済み、アプリ変更不要 |

## 新規 finding

### R-01 / high — AWAYへの遷移で観測時刻の比較基準が巻き戻り、古いHOMEを採用する

- **file:line:** `android/app/src/main/java/dev/roomclimate/presence/PresenceController.kt:42`。関連 `:38`、`:107`、`:117`、`android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:42`。
- **根拠:** newerHomeは最新行の `elapsedMs-initialAgeMs` だけを比較する。離脱中の新しいEXITは最新の観測時刻を保存するが、leavingSinceMsは最初の離脱時刻を維持する。fixMsのないAWAY遷移では、この古いleavingSinceMsを再び証拠時刻として保存するため、HOMEを拒否する比較基準も過去へ戻る。
- **再現条件:** 同一起動中、通信停止下で最初のEXITを100,000ms、次のEXITを690,000msで保存。700,000msでadvanceDepartureしてAWAYにする。その後、観測680,000msのHOME callbackを受ける。ageは20秒で鮮度検査を通る。AWAYへの遷移前は `680000 > 690000` が偽、遷移後は `680000 > 100000` が真になる。
- **確認結果:** コンパイル済み実関数で `beforeAdvance=false, afterAdvance=true, state=away, watermark=100000, homeAgeMs=20000`。Controllerの保存式からAWAY行を作る部分はハーネスで再現した。さらに実 `applySnapshot` に、seq4のHOME snapshotとseq1–3のEXIT/EXIT/AWAY historyを渡すと `state=home, allowed=true`。サーバーがその離脱をまだ受け取っていない条件を使用した。実Room/Receiver/実機の一連の配送は未実施。
- **影響:** 検知済みの後の離脱がhistoryに下がり、外出中に在宅許可が復活する。auto/armed等の他の条件が揃えば、新しい自動操作を許可し得る。前回C-01の目的を完全には満たしていない。現在の単体試験は単一EXITとの比較だけで、この遷移を通さない。
- **推奨修正:** 離脱開始時刻と、同一bootの最新の取消観測時刻を別に保持する。AWAYへの論理遷移・行のpruneでも後者を小さくしない。EXIT→より新しいEXIT→AWAY→その二つのEXITの間のHOME、オフラインbatchの順で、HOME不採用とサーバー許可非復活を検証する。

### R-02 / medium — v2 migration後のDBへ旧Backendを戻すと通知の作成がSQLエラーになる

- **file:line:** `workers/climate/src/home/migration-0002.ts:6`。関連 `workers/climate/src/home/service.ts:1377`、旧 `35571e6:workers/climate/src/home/service.ts:1198` / `:804`、旧 `home/archive.ts:61`。
- **根拠:** migrationはnotificationsに11列目のdelivery_epochを追加する。修正前コードは列名を指定せず10値の `INSERT ... INTO notifications VALUES(...)` を使う。v2マーカーを消したり旧コードへ戻したりしても、この列は消えない。
- **確認結果:** 実v1 Repositoryから作ったDO SQLiteを移行後、旧コードと同形式の10値INSERTは `table notifications has 11 columns but 10 values were supplied: SQLITE_ERROR`。移行の例外時にDDLを巻き戻せることとは別の、**移行成功後のコードrollback互換性**の問題。
- **影響:** 直前リリースへそのままrollbackすると、テスト/外出通知や障害記録の新規挿入、旧restoreの通知挿入が失敗する。DBの破損や全API停止を確認したという意味ではない。
- **推奨修正:** v2スキーマと互換なrollbackビルドを用意し、通知INSERTを明示列指定にする。段階配備できるなら先にv1側へ明示列指定の互換変更を配る。移行後に戻せるリリースをrunbookで固定し、その往復を検証する。履歴マーカーだけの削除や無計画な列削除で戻さない。

## migration・契約・重点項目の確認

### 稼働中v1からのmigration

`repository.ts:129` の `transactionSync` 内に、v1の再適用可能なDDL、v2履歴確認、migration0002、version 2記録、初期行のINSERT OR IGNOREが入る。ネットワークawaitは挟まない。既存テーブルのDROP/再作成やruntimeの上書きはない。`CREATE INDEX` / `ALTER TABLE` 自体にはIF NOT EXISTSを付けていないが、正常なv1からの適用と再起動は履歴判定で一度に限定される。

追加workerd試験は対象baseの実Repositoryを `/tmp` に取り出し、auto/armedのruntime、将来期限のrunning job、issuing command、saved_request、登録、通知、予測を持つv1 DBを作成した。以下を確認した。

1. v2のDDLが実行された後、履歴INSERT直前で例外注入。schemaと既存データは呼出し前と一致し、versionは1のみ、通知は10列のまま。
2. 再試行でversion 2が追加され通知は11列へ。既存JSON/ジョブ/登録/指示/予測を保持し、auto/armedも変わらない。既存通知のdelivery_epochはNULLになる。
3. 同じRepositoryを再構築しても追加適用・データ変更なし。v1 runtimeにないreservedCostMicroUsdはreconcileで0へ補完される。
4. issuingのlease期限後はoutcome_unknownへ回復し、保存応答も同じ結果になる。AC送信の呼出しは0。

従って、通常v1での一度の適用と同期例外からの回復には問題を再現しなかった。OSプロセス強制終了・実namespace・大規模な本番DBのindex構築時間は試験していない。DDLはロールバックできても、成功後の旧コードrollbackはR-02の制約を持つ。既存auto/armedを解除するmigrationでもないため、検証用の配備前には既存の停止・解除手順が必要。

### 契約とAndroid

`docs/fix-contract-changes.md` のweatherLocation、receipt、FCM data、awayEpisode、lastDecisionProvider、decision文脈について、schema/生成型/ルート/Android DTO/API/UIの対応を確認した。81 fixtureとAndroidのfixture試験も成功。decision文脈やawayEpisode等はAndroid側で既定値nullを持ち、追加項目のない旧保存履歴も読める。settingsの通常保存ではweatherLocationを省略し、既存値を保持する。

旧Androidの `Wire` は未知キーを拒否するため、Backendだけを先に切り替えるとstatus等を読めなくなる。これは修正報告でも既知の契約切替条件であり、新規件数には含めない。同一リリースの切替手順、旧FCMが残る期間、端末更新の順序をstagingで確認する必要がある。新Androidと新Backendの型一致だけで配備中の互換性まで認定しない。

### 正確座標と気象同意

正確な自宅座標はConfigStoreのnoBackup領域へ保存され、presence送信DTOに座標はない。地図のGeoJSONはローカルsourceで、ClimateApiの自宅座標送信経路も見当たらない。現在地ボタンはcenterを変更するだけでpinや保存を変更しない。

WeatherEditorの明示操作だけがcoarseWeatherを送信する。HALF_UP小数2桁、通常保存でキー省略、解除時nullという端末実装と、schema/invariants/weatherPortの精度検査が対応する。WeatherPortは位置nullなら外部取得せず、undefinedの場合だけ従来の明示的な運用設定へfallbackする。本人同意に基づくアプリからの送信を確認したもので、本番環境変数の設定状況は照会していない。AI contextからweatherLocationは除外される。地図閲覧自体はOpenFreeMapのタイル通信を行う構成で、今回その通信は実行していない。

### 地図・トークン・アイコン

- **地図:** 帰属は画面内にOpenFreeMap / OpenMapTiles / OpenStreetMapのリンクとして残る。MapViewのonCreate/start/resume/pause/stop/destroy、observer解除、dispose後のcallback抑止を確認。style/tile失敗には再試行導線がある。onLowMemoryの橋渡しと状態保存は実装されていない。回転・低メモリ・TalkBack・実タイルの実機受入は未確認。半径計算の単体試験は成功。
- **release / R8:** `android/app/build.gradle.kts:33` は **isMinifyEnabled=false**。現設定ではR8縮小を実行しないため、R8で壊れないとは認定できない。proguard-rules.proも将来有効化時の追記を前提にしている。今回releaseビルドやSDKの縮小後実行は行っていない。
- **トークン:** 表示マスク・Password IME・値を出さないsemantics・再生成で復元しない状態を確認。FLAG_SECUREはConnectionContentの存続中だけで、トークン欄のfocus中だけという意味ではない。確認dialogもその範囲内。前回QAとソースが食い違った経緯があるため、静的文字列テストを実機秘匿の証明にしない。
- **アイコン:** `android/THIRD_PARTY_ICONS.md` のGoogle Material Symbols Rounded公式12 URLと、対応する12 VectorDrawable、Glyphsの参照、Apache-2.0本文、ライセンス表示、thermostatを使うadaptive/monochrome launcherを確認。公式Roundedの960 viewport/path形式に沿う素材で、独自Canvasの代替ではなくリソースを使う。外部アクセス禁止のため公式リモートとの差分/ハッシュ一致までは照合しておらず、取得報告だけを根拠に完全一致と断定しない。

## staging → production の判断

**staging:** IRを抑止した状態でのmigration・契約切替・修正再現の検証は可。R-01が残るため、在宅許可の正しさの受入や実IRによる自動運転の合格には進めない。v1の実データ相当を保持する移行、失敗再試行、再起動、R-02に対応したrollback先を確認する。

**production:** 現コミットのままは不可。R-01の修正とオフライン復帰を含む回帰、対象署名APKでのQA-01/03再測定、GAP-001の同一リリース受入、GAP-018の運用手順・計測を完了してから判断し直す。migrationを本番で初めて試したり、Backend単独更新と旧コードへの単純rollbackを安全な前提にしたりしない。センサー遅延・機器能力の既存検証ゲートは、実機確認なしに有効化しない。
