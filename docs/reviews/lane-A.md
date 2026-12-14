# Lane A 独立レビュー

対象 commit: **36ae367cc72f203ecfdab20b1ef5541e7c3c4f5b**。レビュー時の HEAD は `f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd` だが、差分は `docs/progress.md` のみ。仕様・対象実装・テストは対象 commit と一致する。コード変更なし。他レーンのレビュー結論・HANDOFF 類は参照していない。

## 実行コマンドと終了ステータス

作業ディレクトリは原則リポジトリ直下。Vitest の3コマンドのみ `workers/climate` 内で実行した。閲覧コマンドは同じ形式の反復をまとめている。

| コマンド | 終了ステータス・結果 |
|---|---|
| `pwd`、`git rev-parse HEAD`、`git show --no-patch --format=fuller 36ae367`、`git status --short` | 各0。開始時の作業ツリーはクリーン |
| `git diff --stat 36ae367 HEAD`、`git diff --name-only 36ae367 HEAD` | 各0。差分は `docs/progress.md` のみ |
| `git diff --exit-code 36ae367 HEAD -- docs/spec workers/climate android workers/switchbot-gateway` | 0。レビュー対象に差分なし |
| `git diff --stat 832f451 36ae367 -- android workers/climate workers/switchbot-gateway` | 0、差分なし。既存実機QA記録のソースとの比較 |
| `git ls-tree`、`rg`、`cat`、`nl -ba ... \| sed -n ...`、`wc -l`、`ls`、`command -v`、`readlink -f` | 閲覧・所在確認。通常0。`rg --files -g AGENTS.md ... .` は該当なしで1。`cat qa/status.json` はファイル不在で1 |
| `pnpm exec vitest run test/domain.spec.ts` | 1。RTKのパース失敗表示で終了し、テスト結果を取得できず |
| `rtk proxy pnpm exec vitest run test/domain.spec.ts` | 1。共有build-cacheのロックパスが読み取り専用で起動不可 |
| `rtk proxy node ../../node_modules/vitest/vitest.mjs run test/domain.spec.ts` | **0、24件PASS** |
| `rtk proxy node ../../node_modules/vitest/vitest.mjs run test/service.spec.ts` | **0、31件PASS** |
| `rtk proxy node ../../node_modules/vitest/vitest.mjs run test/providers.spec.ts` | **0、15件PASS** |
| `rtk proxy node --input-type=commonjs`（標準入力のインメモリ再現） | 準備2回は各1（TypeScriptの変換APIなし、直下でesbuildを解決できず）。既存の `.pnpm/esbuild@0.28.2` を解決した後の4回は各0。A-01/A-02/A-03/A-06を再現 |

Vitestは計70件PASS。`vitest.config.ts` の `config:false` / `envDir:false`、テスト用binding、`setup.ts` の未モックfetch禁止を確認してから実行した。インメモリ再現は既存TSをesbuildでメモリ内変換し、必要なSQLにはNodeの `DatabaseSync(':memory:')` を使用した。再現用のソース・DBファイルは作成していない。外部API・デプロイ・実端末操作・秘密値ファイルの閲覧は行っていない。

## 指摘

件数: **blocker 0 / high 1 / medium 5 / low 0**。

### A-01 — 季節変更後、過去の別季節の設定温度との差で自動操作が止まる

- **severity:** high
- **requirement ID:** R13、T01、F01–F04（§8.2a）
- **file:line:** `workers/climate/src/domain/candidates.ts:107`。関連: 同ファイル95、`workers/climate/src/home/service.ts:596`
- **確認済みの根拠・再現条件:** 在宅許可・Auto・有効センサー・5分以上のdwell・全cooldownを満たし、最後の指示を1時間前の `cool/on/27℃` とする。設定をheatへ変える。T=19℃ならseed22℃のset、就寝帯20–23℃でT=24℃ならoffが必要だが、どちらも候補が `[hold]` になることを実関数で再現した。seed22℃と古い冷房27℃の差5℃に、ON設定変更用の1℃上限が適用される。offにも同じ検査が掛かる。経過時間によるこの比較の失効はない。
- **影響:** 季節を変更した後、必要な起動と過剰運転停止の両方を自動実行できない。新しい手動指示などで最後の指示を変更しない限り、時間が経っても解除されない。実機が冷房のままなら、寒い状態を修正できない可能性がある（実機での影響は未確認）。
- **推奨修正:** 同一季節の有効なON設定を段階変更する場合にだけ1℃上限を適用する。offでは温度変更の検査を使わず、別季節からの初回setはその季節のseed・機器範囲で評価する。heat→coolとcool→heatのset/offを独立期待値で追加する。

### A-02 — 期限を過ぎた未評価予測が20件たまると、その後の予測評価を塞ぐ

- **severity:** medium
- **requirement ID:** R14、R18、T21
- **file:line:** `workers/climate/src/home/service.ts:1063`、同1069
- **確認済みの根拠・再現条件:** 未評価予測を期限順で20件取得するが、期限から2分を過ぎた行は `continue` するだけで未評価のまま残る。実際のRepository/HomeServiceをインメモリSQLite上で使用し、11回の毎分予測発行→約1時間のtick停止→41回の毎分復帰を行った。結果は `all_count=104, evaluated=0`。同じ古い20件が毎回選ばれ、新しい評価可能な行まで到達しない。
- **影響:** 通信断・Cron停止などの後、センサーが復旧しても予測誤差とbaseline比較を更新できなくなる。現在の段階Aによる制御は別経路で継続するため、直ちに全制御が停止する問題ではない。予測の保存期間による削除まで長期化し得る。
- **推奨修正:** 評価不能な期限超過行を終端状態にするか、取得条件を評価可能期間に限定し、古い行の失効処理を別の有界処理にする。停止・復帰後に新しい予測の評価件数が増える回帰ケースを追加する。

### A-03 — 4分分の傾きしかなくても「5分継続」として先回りONを許可する

- **severity:** medium
- **requirement ID:** R13、T01、T21、F07–F09（§8.3）
- **file:line:** `workers/climate/src/domain/prediction.ts:58`、同72。関連: `workers/climate/src/domain/candidates.ts:49`
- **確認済みの根拠・再現条件:** 直近5分内の点数が5件あれば、最初と最後の時刻差を確認せず `sustainedMinutes=5` を返す。25分窓で全体は下降傾向、5分前は欠測、6分前20.0℃、4/3/2/1/0分前が20.44/20.38/20.32/20.26/20.2℃の入力を実関数へ渡した。直近の下降は4分分だが、coverage約0.962、`sustainedMinutes=5`、候補 `[hold,set]` となった。6分前から4分前には上昇しており、直近5分の下降継続を確認できた入力ではない。
- **影響:** 未較正予測に対する限定許可を緩め、現在温度が帯内でも必要条件を満たさない先回り起動・再設定が可能になる。F07/F09の既存テストはTrendを直接組み立てるため、この時間判定を検証していない。
- **推奨修正:** サンプル数から継続時間を固定値で作らず、実際の時刻と傾向の継続を検査する。予測関数から候補生成まで通す、欠測・傾向反転・4分/5分境界のfixtureを追加する。

### A-04 — 測定時刻不明のセンサー値に、取得時刻と測定時刻の区別が表示されない

- **severity:** medium
- **requirement ID:** R09、R15、R21、D16（§15.3、§19.3-2/8）
- **file:line:** `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:109`、同33。関連: `android/app/src/main/res/values/strings.xml:37`、`android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:57`
- **確認済みの根拠:** `sensorAgeText` は `fetchedAt` だけから、オンラインでは「たった今」「N分前」を返す。ホーム・推移に「測定時刻は不明」の表示はなく、`measuredAt` による表示分岐もない。診断画面も品質enumをそのまま表示する。Gatewayは `measuredAt=null, quality=timestamp_unknown` を正しく保存しており、これはデータ生成の偽装ではなく表示の不足である。
- **影響:** 通常Meterの値がクラウドキャッシュでも、画面上は新しい室内測定のように読める。取得の成功と測定鮮度を区別する仕様を満たさない。
- **推奨修正:** オンラインでも「N分前に取得」と明記し、測定時刻がnullならその旨を短く表示する。取得時刻を新しい測定時刻に変換しない。表示テストはnullの測定時刻を明示的に扱う。

### A-05 — ホームの外気値は古くなっても、推定・鮮度の区別なく表示される

- **severity:** medium
- **requirement ID:** R12、R15、R21、T12（§15.3、§19.3-8）
- **file:line:** `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:43`。関連: `android/app/src/main/java/dev/roomclimate/ui/HomePresentation.kt:19`、`workers/climate/src/home/service.ts:138`
- **確認済みの根拠・再現条件:** 室内取得は健康だが気象取得だけ失敗し、最後のWeatherの `sourceTime/fetchedAt` が60分以上古いstatusを想定する。status APIは最新の保存済みWeatherをそのまま返し、ホームは `status.weather.temperatureC` を「外気」として通常の色で描画する。気象独自の時刻・鮮度・`source=open_meteo_model` の表示分岐はない。推移画面には「推定」、ライセンス画面には予報モデルの説明があるが、ホームにはない。一方、判断入力では古いWeatherをnullにする処理がある（service.ts:933）。
- **影響:** 判断側で利用を止めた古い外気値が、利用者には現在の外気実測のように見える。室内だけ新しい場合でも、両者の時刻差を画面から判別できない。
- **推奨修正:** ホームでも「外気（推定）」とデータ時刻を示し、古い場合は古い値であることを表示するか現在値表示から外す。室内の取得時刻・stale判定を外気へ共用しない。気象だけ古い表示ケースを追加する。

### A-06 — 在宅同期の応答喪失後、正常な再送が「内容不一致」の400になる

- **severity:** medium
- **requirement ID:** R18、R20、T13（§6.4）
- **file:line:** `workers/climate/src/home/service.ts:249`。関連: `android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:30`、`android/app/src/main/java/dev/roomclimate/sync/ClimateWork.kt:101`
- **確認済みの根拠・再現条件:** サーバーがHOME snapshotを保存した後にHTTP応答が失われ、端末の未ACK行が残る。Androidは同じeventId/sequenceを再送するが、`observation(clock)` により `observationAgeMs` を再計算する。サーバーはreceivedAt以外の全項目をcanonical比較するため、この正常なage増加も拒否する。実Repository/HomeServiceで、同じイベントをage=0で適用し、1秒後にage=1000で再送すると400 `invalid_request`「在宅イベントの内容が一致しません。」を再現した。
- **影響:** この再送をWorkerは恒久失敗として終了する。新しい観測を作れない間、同じ未ACK snapshotを選ぶ後続同期も失敗し、outboxのACK・排出が進まない。新しい観測が届けば回復し得るため、永久に在宅許可が失われるとまでは断定しない。
- **推奨修正:** 不変な観測内容と配送時に変わるageを分けて重複を検査する。適用済みイベントの再送はACKし、受信時刻や許可期限を更新しない。応答喪失→age更新→同一ID再送をAndroid/サーバー間のfixtureにする。

## R01–R22の照合

「確認したが問題なし」は以下に記したコード上の観点に対する判定。実機試験の代用にはしていない。

| ID | 照合結果・根拠 |
|---|---|
| R01 | 確認したが問題なし。固定名 `home` のDO、singleton設定・登録epoch。ログイン画面・ユーザー管理はない |
| R02 | Kotlin/Composeの実装を確認。既存QAには署名APK・hash・実機導入の記載がある。今回のビルド・端末照合は未実施 |
| R03 | 確認したが問題なし。`PresenceController.observeFresh` が距離を端末内で計算し、送信はpresence/age等のみ。気象座標は別設定。軌跡をAI入力に送る経路なし |
| R04 | 確認したが問題なし。候補生成と実行直前の再生成でpermission/pausedを検査。LEAVING中のAI結果を棄却するT02がPASS |
| R05 | 確認したが問題なし。接近だけの起動経路なし。手動ONにも在宅許可を要求 |
| R06 | 確認したが問題なし。外出episode開始から60分、同episodeで重複抑止、帰宅時は作成・送信を抑止。通知文は実状態不明を明記し、自動OFFはしない。T16/T17 PASS、実地D15は未確認 |
| R07 | 確認したが問題なし。F11/T06で必要性再確認後の同一ONを許可。commandIdのretryと別判断を分離し、純正OFFを永久pauseにしない。実IRのD14は未確認 |
| R08 | 確認したが問題なし。明示pauseはrevision更新と許可失効、IRのOFFを伴わない。在宅復帰だけではpause解除なし。T24/T29/T30 PASS |
| R09 | 毎分Cron・対象センサー取得・測定時刻nullの保存は確認したが問題なし。表示にA-04。センサー遅延・断線時キャッシュのD11/D12は未確認 |
| R10 | 定時slotと温度/湿度/trendイベントを共通cycleで処理し、重複・cooldownを通す点は確認したが問題なし。T04/T05 PASS。予測の継続判定にA-03 |
| R11 | 確認したが問題なし。OpenAI→Workers AI→rules、未知候補・不正JSON・refusal/incompleteを棄却し共通候補/Executorを使用。T09/T10/T23 PASS。実プロバイダー疎通は未確認 |
| R12 | 外気温・湿度・短期予報の取得、鮮度判定、AI contextへの利用は確認。ホーム表示にA-05。現地気象設定・実取得は未確認 |
| R13 | 専用就寝帯・日跨ぎ・sleep leaseの固定期限/失効を確認。T14/T15/T29 PASS。季節変更にA-01、先回り条件にA-03。一晩の実運転は未確認 |
| R14 | ロバスト傾き・bounded予測・誤差/不確かさ・介入別保存を確認。評価復旧にA-02。calibratedモデルを実行する経路はなく、B/C学習器と自動昇格は未実装。高度モデル待ちでも基本制御を完了可能とする§8.2aの方針に照合し、この留保自体は不具合としない |
| R15 | 時系列min/max/avg/count/gap、指示/判断/通知履歴を確認。単位別パネル、欠測を線で接続しない描画は確認したが問題なし。非観測データの表示にA-04/A-05 |
| R16 | 確認したが問題なし。GatewayのToken/Secretはsecret binding、AndroidはClimate APIと端末入力Bearerのみを使用。秘密の実値・配備APKの解析は未確認 |
| R17 | BearerをDO到達前に検証するコードを確認したが問題なし。認証全般の故障注入・公開URL検査は今回未実施 |
| R18 | issuing先行保存、結果不明を再配信しない、世代fencing、共通予約、最新候補照合は確認したが問題なし。T02/T07/T08/T25–T28 PASS。観測/評価の復旧にA-02/A-06 |
| R19 | 確認したが問題なし。monitor/shadow/unarmed/ACTUATION_MODEの実行ゲートとfake port。T24 PASS。実配備状態は未確認 |
| R20 | boot/update/unlock/位置設定変更からの再整合、epoch切替時shadow/unarmed、復号失敗時null、restore時旧指示を再生しないコードを確認。同期再送にA-06。実端末D07/D09は未確認 |
| R21 | 日本語の主要画面とOFF/pauseの分離、実運転不明を明記する表示を確認。取得/推定の説明にA-04/A-05。モック一致・大フォント・アクセシビリティ実機検証は未確認 |
| R22 | 本レビューで仕様/コード/既存テストを独立照合。既存実機QA記録はD01/D02/D10の一部で、記録中の未修正事項も残る。全要求の実機受入完了は確認できない。他レーンの結果は参照していない |

## §8候補決定表とF01–F16

通常のheat下側set/上側off、cool上側set/下側offは固定期待値で確認したが問題なし。帯内安定時に不要なsetを作らず、確認済みoff-responseモデルなしでは節電offを作らない点も問題なし。候補は常にholdを含み、setはpower=onとして同じ在宅・回数・機器ゲートを通す。例外はA-01の履歴条件とA-03の予測条件。

| Fixture | 確認結果 |
|---|---|
| F01 | PASS。heat/19℃、履歴なし→seed22℃set |
| F02 | PASS。heat/24℃、帯20–23→off |
| F03 | PASS。cool/28℃、履歴なし→seed27℃set |
| F04 | PASS。cool/24℃→off |
| F05 | PASS。heat帯内、offモデルなし→hold |
| F06 | PASS。cool帯内、offモデルなし→hold、不要なsetなし |
| F07 | 直接与えた適格heuristicではPASS。実際のpredictから継続条件を作る経路にA-03 |
| F08 | PASS。8分窓では予測起動なし |
| F09 | 直接与えた適格cool heuristicではPASS。実際の継続判定はF07と同じ制約 |
| F10 | PASS。合成したcalibrated/confirmed off-responseでoffを許可し、trendでの代用を拒否。実モデルの較正・学習は未実装 |
| F11 | PASS。同じ22℃ONが20分前でも再設定を許可。10分/1時間2回の制限も検査 |
| F12 | PASS。permission=falseの候補はholdのみ。pause/monitor/shadowと離脱はservice/providerテストでも送信なしを確認 |
| F13 | PASS。湿度75%の15分イベント、再発火抑止、温度帯内でhold。湿度だけのset/季節反転なし |
| F14 | PASS。8分前取得ではhold |
| F15 | PASS。timestamp_unknownを自動invalidにせず、許可条件下でset。measuredAtはnull。表示はA-04 |
| F16 | PASS。指示世代変更をintervenedとし、介入なしMAEから除外するSQL保存・集計まで検査。停止後の評価復旧は別問題A-02 |

## §19.3の不変条件

| 条件 | 照合結果 |
|---|---|
| 1 不在/離脱/明示unknown/pauseでdispatchしない | 確認したが問題なし。presenceの失効、候補ゲート、実行直前再生成、T02/T24/T29 |
| 2 取得と測定、受付と運転観測を区別 | 保存は問題なし。actualPowerは常にunknown、Gateway測定時刻はnull。表示にA-04 |
| 3 provider切替でゲートを迂回しない | 確認したが問題なし。同じ候補とExecutor、T09/T10/T23。予測候補自体の許可条件にA-03 |
| 4 状態変化時は未送信の古い判断を棄却 | 確認したが問題なし。revision/設定版/lease generation/最新候補/温度差を照合、T02/T03/T08 |
| 5 重複排除と後の同一設定を区別 | 確認したが問題なし。F11/T06、期限後の同key照会T07/T27。presenceイベントの重複処理はA-06 |
| 6 復旧・再配備・復元で旧IRを再生しない | コードとT07/T08、restoreのshadow/unarmed化は確認したが問題なし。実再配備・バックアップ復元の運用検証は未確認 |
| 7 sleep設定を新たな在宅観測にしない | 確認したが問題なし。既存証拠のage/episode/固定期限を使用し、観測時刻をlease発行で更新しない。通常HOME失効後も有効なsleep許可を別途保持 |
| 8 表示・統計・通知で実測/指示/推定/不明を区別 | 運転状態不明・通知の不確実性・介入別統計・欠測は確認したが問題なし。センサー/外気表示にA-04/A-05 |

電気代については、確認した表示実装に架空の節約額・kWh・実稼働時間の表示はなかった。API token/costの管理は空調の電気代として表示されていない。

## 未確認の領域

- 実地の在宅判定、Doze・一晩のsleep lease継続、純正リモコンOFF後の実IR再ON、機器の絶対OFF/設定変更、D03–D09/D11–D18の実機受入。既存QAは部分的な記録としてのみ扱った。
- 実センサー/Hub切断時のキャッシュ挙動と測定鮮度、実際の機器範囲・刻み、本人が選択した温度帯・sleep extension・配備時設定。
- 実OpenAI/Workers AI/FCM/Open-Meteo疎通、運用コスト、実配備の認証・公開範囲。外部APIは禁止範囲のため呼び出していない。
- Androidのビルド・unit/instrumentedテスト・大フォント/小画面/ダークモードの実画面。表示に関する指摘はコード照合に基づく。
- 学習済みモデルの精度・実運用での快適性・実消費電力。段階B/Cはコード上も未実装で、較正済みとしての実制御は評価できない。
- テストは指定したVitest3ファイルのみ実行。他ファイル・全体テスト・他レーンの結論は今回の判定に含めていない。
