# Temp Manage 制御変更レビュー

対象: `a136853ac8ca4211289c295c43f385c621fcbf78`。比較元: `d03e99696d081d1beff017094a5ecb81404077fa`。実施日: 2026-12-15。

**本番 auto・armed 配備は見送り。finding は medium 2件、blocker / high / low は各0件。** 帯外で AI が hold を選び続ける原因は修正されている。ただし、暖房上限超えが続く間の OFF 反復送信と、低温時に操作を見送る理由が履歴から分からない点を、実操作を有効にする前に修正することを推奨する。

ソース、既存仕様、ローカルテストによる独立レビュー。実機の IR 到達・コンプレッサー動作は未確認。秘密値・`.env` は参照せず、デプロイと外部 API 呼び出しは行っていない。テストの fetch / AI / 空調送信はモックであり、Android はオフライン・Firebase 設定なしで検証した。

## Findings

### F1 — medium: 上限超えが続くと、API 受理済みの OFF を10分ごとに反復する

- **箇所:** `workers/climate/src/adapters/decision.ts:93`、`workers/climate/src/domain/candidates.ts:139`、`workers/climate/src/domain/candidates.ts:145`。関連: 同 `candidates.ts:89`、`:96`、`:98`、`workers/climate/src/home/repository.ts:296`。
- **根拠:** excess の候補も `comfortRequired` として AI を通さず、末尾の `off` を必ず選ぶ。候補生成には直前の成功済み OFF を抑制する条件がなく、OFF→OFF は10分間隔だけで再び許される。1時間2回の制限は `set` にだけ適用され、集計 SQL も power=on の指示だけを数える。
- **再現:** 昼の暖房帯20–24℃、在宅、auto・armed、live、毎分新しい25℃の観測、初回から dwell 5分。モック送信は毎回 `api_accepted` を返す。60分未満の ticks で、開始から **0 / 10 / 20 / 30 / 40 / 50分に6回 OFF** が送信され、`commandsSince(start)` は0。最初の OFF が API で受理された後も、室温が高いという同じ条件だけで送信が続く。
- **影響:** ON と異なり、OFF は1時間の回数上限で止まらず過剰な指示になる。日射・余熱などで上限超えが続く場合にも反復し、純正リモコンで再開した運転を次の評価で停止し得る。また、各 OFF が最終指示時刻を更新し、その後の ON に必要な20分の起算点も延びる。数秒単位の連打や20分未満の電源反転は確認していない。
- **変更との関係:** OFF 候補の再送条件と ON 限定の回数集計は既存実装。今回、excess を AI の任意判断から必須のルール実行に変更したため、この反復を毎回実行する。既存の「1時間2回」を全指示に対する実装済み保証とは解釈できない。
- **推奨修正:** 最初の excess OFF は決定的に実行し、同じ帯外状態での成功済み OFF 再送には別の回数上限・再送条件を設ける。実機状態を観測できないため、成功応答だけで永久に再送禁止にはせず、再主張の必要性と上限を明示する。毎分の実行経路で、上限超えの継続と OFF 後の need への反転を回帰検証する。

### F2 — medium: 低温が続いて回数上限に達しても、履歴が stable の1件だけになる

- **箇所:** `workers/climate/src/home/service.ts:1175`、`:1183`、`:1204`。関連: 同 `service.ts:1000`、`workers/climate/src/domain/candidates.ts:98`、`:147`、`workers/climate/src/domain/decision-reason.ts:33`。
- **根拠:** 指示間隔・回数上限・センサー条件などで候補が hold だけになると、ルールは一律 `reasonCode=stable` を返す。今回、この経路は AI を呼ばず、同じ `skipState / gate / action` の記録を省くようになった。`skipState` に操作を止めた具体的な理由や解除予定時刻はない。
- **再現:** 昼の暖房帯20–24℃、在宅、auto・armed、live、17.4℃を毎分観測。開始0分に22℃の ON、10分に23℃の ON を送信した後、1時間2回の上限で追加 ON が止まる。60分未満の decisions は **0分 set / comfort_risk、10分 set / comfort_risk、20分 hold / stable の3件だけ**。20分の理由は「現在の指示を維持します。」で、30 / 40 / 50分の同じ見送りは履歴に残らない。
- **影響:** 寒いまま動かない原因が、安定と判断したためか、回数上限か、指示間隔かを履歴から区別できない。今回の障害と似た「低温なのに操作しない」状況の診断が難しい。`lastDecisionAt` は記録を省いた評価でも更新され、Android 診断画面に表示されるため、評価の生存確認が完全に失われるわけではない。しかし停止理由は説明されない。
- **変更との関係:** hold の理由を stable にする処理自体は従来からある。今回の AI 省略と履歴重複排除により、同じ帯外状態で制限にかかる後続の評価まで表示されなくなる。
- **推奨修正:** 候補生成から「指示間隔」「ON 回数上限」「センサー利用不可」などの抑制理由を返し、通常の帯内 hold と区別する。重要な抑制理由への遷移時には、理由と解除条件を少なくとも1件保存・表示し、その理由を重複排除キーに含める。通常の10分判断 cooldown を毎回履歴へ戻す必要はない。

## 重点項目の確認結果

| 項目 | 結果と根拠 |
|---|---|
| need / excess の決定的実行 | `candidates.ts:129` が根拠を付与し、`decision.ts:93` が AI を迂回する。heat 17.4℃→ON、heat 25℃→OFF、cool 30℃→ON、cool 24℃→OFF の既存追加テストが通過。トークン予約・AI 呼び出しも0。 |
| 最初の hold 後に帯外5分が成立 | `service.ts:999` が実行可能な comfort 候補では判断 cooldown を迂回。既存追加テストは、最初の hold から5分後に ON 1回を確認。ただし評価トリガーや操作制限があるため、あらゆる状況で帯外5分ちょうどの送信を保証する処理ではない。 |
| 在宅・停止・実行モード | 追加の一時テストで、17.4℃・dwell 成立・live に対し away / leaving / unknown / 許可期限切れ / paused / monitor / shadow / disarmed の8条件を確認。すべて送信0、対応する見送り gate の履歴1件。候補生成、評価受付、実行前再検証の条件も確認した。 |
| 指示間隔・ON 上限 | 同一電源の再設定10分、異なる電源への切替20分、ON は1時間2回の制限が残る。持続 need の一時テストでは ON は0分と10分の2回だけ。excess→need の一時テストでは OFF が0分・10分、ON は30分で、最終 OFF から20分未満の反転なし。OFF の回数制限は F1。 |
| 純正リモコン直後の上書き | 純正リモコン操作の時刻・実電源は観測できない。`service.ts:188` もその旨を明示し、仕様 `docs/spec/CLIMATE_APP_PLAN.md:315` の間隔制限は自システムの指示だけが対象。直前の純正操作を保護する保証はない。必要な自動再開を許す既存要件 R07 と区別して扱う。不要な OFF 反復は F1。 |
| 暖房上限超えによる OFF | 方向は妥当。既存仕様 `docs/spec/CLIMATE_APP_PLAN.md:305`、`:313` が heat の上側逸脱を過剰暖房の停止とし、停止後予測モデルなしで許可している。5分 dwell、共通ゲート、指示間隔を通り、冷房への自動切替はしない。初回 OFF と F1 の反復は別問題。 |
| 見送り履歴 | `service.ts:1027` は通常の判断 cooldown を除外し、paused / monitor / permission は状態変化時の1件を残す。shadow / disarmed / busy / cancelled も後段で一律削除せず重複排除する。AI を試行した判断はこの非AI重複排除の対象外。重要な候補抑制理由が分からない点は F2。 |
| 日本語理由・Android の拒否理由 | Workers AI の理由はテンプレートへ置換し、保存済み履歴も表示時に変換。OpenAI は最低限の文字種・長さ検査を通る日本語を保持する。Android は HTTP 拒否の `messageJa` を120文字以内で表示し、結果不明と区別する。`ApiTransportTest` 6件通過。実画面操作は未実施。 |

## テストが修正前に失敗するか

親コミットのソースを `/tmp` に展開し、今回の `control-regression.spec.ts` と `harness.ts` をそのままコピーして実行した。依存はインストール済みのものをリンクし、ダウンロードはしていない。

- **現行:** 追加された21ケースはすべて成功（climate 全219件に含まれる）。
- **親コミット:** 21件中20件失敗、1件成功。帯外4ケースは実際に Workers AI のモックが呼ばれ、「呼ばない」の検証で失敗。最初の hold 後に5分経過するケースは ON 指示がなく失敗。hold-only のトークン予約なし、cooldown 履歴除外、日本語理由の変換も失敗した。
- predictive / energy の2ケースは、親に存在しない `basis` の検証で先に失敗する。この2件は振る舞いの修正前失敗の証拠には数えない。適切な OpenAI 日本語を保持する1件は親でも成功した。

主要な回帰テストは不具合を検出している。一方、追加テストの重複排除ケースは短い3回の評価であり、F1 の成功済み OFF の1時間反復や、F2 の持続 need と回数上限の組合せは検出していない。今回、それらを一時コピー上の追加テストで確認した。リポジトリのコード・テストは変更していない。

## 実行コマンドと終了ステータス

相対パスの基準は `/home/watabegg/android-templ`。一時検証のソース・テスト・JSON ログはレビュー後に削除し、成果物は本ファイルだけとする。

| 作業ディレクトリ | コマンド | 終了ステータス・結果 |
|---|---|---|
| リポジトリ | `git status --short`、`rtk proxy git status --porcelain=v1` | 各0。開始時、および文書作成直前は変更なし。 |
| リポジトリ | `git show --stat --oneline a136853`、`rtk git show a136853 -- <対象パス>`、`rtk proxy git show a136853 -- <Android の変更4ファイル>` | 各0。対象14ファイルの変更と周辺実装を確認。 |
| リポジトリ | `rtk proxy git rev-parse HEAD`、`rtk proxy git rev-parse a136853^` | 各0。対象・比較元の完全 SHA を確認。 |
| リポジトリ | `pnpm -r test` | **1、テスト未起動。** 共有 build-cache の `/home/watabegg/.local/state/build-cache/locks/node.lock` が読み取り専用。共有設定は変更していない。以下でインストール済み Vitest を直接実行。 |
| `workers/climate` | `node ../../node_modules/vitest/vitest.mjs run` | **0。7ファイル、219件成功。** |
| `workers/switchbot-gateway` | `node ../../node_modules/vitest/vitest.mjs run` | **0。1ファイル、11件成功。** |
| `workers/climate` | `node ../../node_modules/typescript/bin/tsc -p tsconfig.json && node ../../node_modules/typescript/bin/tsc -p test/tsconfig.json` | **0。ソース・テストの型検査成功。** |
| `android` | `./gradlew --offline -PwithoutFirebase :app:testDebugUnitTest --tests dev.roomclimate.ApiTransportTest` | **0。BUILD SUCCESSFUL。XML 結果で6件、失敗・エラー・skip 各0。** |
| リポジトリ | `python3 - <<'PY' … PY`（対象と親の指定ソースを `git archive` で `/tmp/temp-manage-review4/{current,parent}` に展開、既存依存をリンク） | 0。親側には現行の追加テストと harness だけを移植。秘密ファイルを含むリポジトリ全体のコピーはしていない。 |
| `/tmp/temp-manage-review4/parent/workers/climate` | `node /home/watabegg/android-templ/node_modules/vitest/vitest.mjs run test/control-regression.spec.ts` | 初回 **1、起動失敗**（一時コピーから `hono` を解決できず）。worker の既存 `node_modules` をリンクした後の再実行は **1、21件中20件失敗・1件成功**。後者は意図した修正前検証。 |
| 同上 | `node /home/watabegg/android-templ/node_modules/vitest/vitest.mjs run test/control-regression.spec.ts --reporter=json --outputFile=/tmp/temp-manage-review4/parent-results.json` | **1。20件失敗・1件成功を JSON でも確認。** |
| `/tmp/temp-manage-review4/current/workers/climate` | `node /home/watabegg/android-templ/node_modules/vitest/vitest.mjs run test/review4-probe.spec.ts` | 初回 **0、10件成功**。OFF→ON 間隔検証を追加した最終実行も **0、11件成功**。8条件の送信禁止、F1、F2、電源切替間隔を確認。F1/F2 は上記の現状動作を期待値として再現したもので、不具合がないという合格判定ではない。 |

ソース・仕様の読み取りには `rg`、`nl -ba`、`sed`、`cat` を使用した（通常0、AGENTS ファイルの検索など一致なしの `rg` は1）。Android テスト XML と親コミットの JSON 集計は `python3` で確認し、終了0。外部サービスを用いる調査・公開・執筆ツールは実行していない。

最終の `rtk proxy git diff --check` は終了0、`rtk proxy git status --porcelain=v1` も終了0で、変更は未追跡の `docs/reviews/review4.md` だけ。一時検証ディレクトリの削除も終了0。

## 配備判断

**このコミットのまま本番 auto・armed へ配備することは推奨しない。** 帯外で AI が hold を続ける障害は解消しており、在宅・paused・monitor・指示間隔・ON 回数上限の破綻に相当する blocker / high は見つからなかった。

配備前に、F1 の OFF 再送を制限し、F2 の重要な操作抑制理由を履歴で説明できるようにする。今回確認した持続 excess / 持続 need / excess→need の時系列を回帰テストに追加し、再確認する。純正リモコン直後の実機起動間隔は現設計では観測できず、今回のルール化によって保証が追加されたわけではない。
