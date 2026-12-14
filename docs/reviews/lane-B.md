# Lane B: Backend・認証・運用レビュー

対象 commit: `36ae367`。レビュー時の HEAD は `f6546ccf9f7fea9ebe152318ab99bf65b4ed82cd`。`git diff 36ae367 HEAD -- workers scripts contracts docs/spec/CLIMATE_APP_PLAN.md docs/spec/DESIGN_REVIEW.md` は終了0・差分なし。対象コードと仕様は指定 commit と一致している。

実行コマンドと終了ステータス:

| コマンド | 終了 | 結果 |
|---|---:|---|
| `pnpm -r typecheck && pnpm -r test` | 1 | 共有キャッシュのランチャーが読み取り専用のロック保存先で停止。検査本体は未実行 |
| `BUILD_CACHE_BYPASS=1 pnpm -r typecheck && BUILD_CACHE_BYPASS=1 pnpm -r test` | 0 | 2 Worker の型検査成功。Climate 156件、Gateway 10件成功 |
| `node --test scripts/secrets.test.mjs` | 0 | 5件成功。偽の `cf` だけを使用 |
| `node contracts/validate.mjs` | 0 | OpenAPI lint、20 schema・15操作・77 fixture 成功 |
| `node /tmp/room-climate-lane-b/bundle-smoke.mjs` | 0 | 両 Worker のエントリを Vite でメモリ内バンドルし、Miniflare/workerd で認証・入力検証・SQLite・Gateway RPC を確認 |
| `node /tmp/room-climate-lane-b/repro.mjs` | 0 | 下記4件の再現結果を確認 |
| `git diff --no-index --check /dev/null docs/reviews/lane-B.md` | 0 | レビュー文書の空白エラーなし |

補助試験は `/tmp` のハーネスから実際のソースを import し、リポジトリのコード・テスト・設定を変更せず実行した。ハーネス準備中の試行は終了1（Vite の戻り値と Miniflare 5 の設定形式への対応漏れ）、修正後の最終実行は上表のとおり。共有キャッシュの設定は変更していない。他レーンの結論、実装者の要約は参照していない。仕様2文書を全文読み、コード・既存テスト・Ajv 修正 commit `21a6b8c` と照合した。

判定: **blocker 0件、high 0件、medium 4件、low 0件**。以下はすべてローカルで再現した事実。実環境での発生頻度・課金額は未確認。

## B-01 / medium / 期限を過ぎた予測が後続の予測評価を塞ぐ

- Requirement: **R14、R18、T21**。仕様 §8.3、§10.1 の障害復旧。
- Location: `workers/climate/src/home/service.ts:1063`、`workers/climate/src/home/service.ts:1069`。
- 根拠: 未評価の予測を期限の古い順に20件取得し、評価期限から2分を超えた行は `continue` する。その行を未評価のまま残すため、次の tick でも同じ20件が選ばれる。
- 再現: 模擬時計で40回の毎分 tick を実行し、2時間中断してから40回再開。再開時点で古い未評価20件が存在し、再開後に評価時刻を迎えた33件のうち評価済みは0件。先頭20件の ID は変わらなかった。実際の `HomeService.tick()` と DO SQLite を使用した。
- 影響: 収集が復旧しても予測誤差の評価・集計が復旧しない。現在の未較正制御が直ちに危険な指示を出す問題ではないが、R14 の継続評価が止まる。コード上、古い行が保持処理で消えるまで長期間続き得る。
- 推奨修正: 期限超過を「評価不能」として終端化するか、評価可能な時間帯だけを取得し、期限超過行を別の有界処理で片付ける。中断後に新しい予測の評価が再開する回帰ケースを追加する。

## B-02 / medium / 古い通知一覧から再 claim して同一外出通知を二重送信する

- Requirement: **R06、R18、T04、T17**。仕様 §14.1 の episode ごと1回、§10.2 の fencing。
- Location: `workers/climate/src/home/service.ts:1271`、`workers/climate/src/home/service.ts:1287`、`workers/climate/src/home/service.ts:1289`。
- 根拠: 通知一覧を取得した後、各通知の送信を `await` する。次の通知の claim は一覧取得時の `row.data_json`、`attempts`、`generation` を使い、DB の現在の status・期限・generation を再取得しない。更新の条件も `WHERE id=?` だけで、別 tick が受付済みにした行を再び `sending` に戻せる。
- 再現: 未送信の通知Aと外出通知Bを用意。遅延して分末に始まった tick がAの送信中に、1秒後の次の分の tick を実行する。後者がBを送信・完了してからAを完了させると、前者が古い一覧のBを再送した。送信順は `A, B, B`。Bの保存結果は `attempts=2`、`generation=1` で、世代が増えずに再利用された。11秒の送信 deadline 内に再現しており、タイムアウト後の意図された再試行ではない。
- 影響: FCM がすでに受け付けた同一外出通知を重複送信する。FCM の tag/collapse による表示抑制とは別に、サーバー側の重複送信と generation の衝突が発生する。
- 推奨修正: 短い transaction 内で現在行を読み直し、未送信・再試行期限・試行回数・generation を確認して claim する。条件付き UPDATE で所有を確定し、古い一覧から accepted 行を再 claim できないようにする。

## B-03 / medium / ジョブ回復が毎 tick、保持中の jobs 全件を走査する

- Requirement: **R18、T23**。仕様 §12 の有界 SELECT・index、§16.3 の SQL 読取量とコスト。
- Location: `workers/climate/src/home/service.ts:62`、`workers/climate/src/home/migration-0001.ts:21`。
- 根拠: 回復 UPDATE の条件は `status` と `lease_until` だが、既存 index は `(kind,status,at)`。通常経路でこの UPDATE が tick claim、collection claim、通知、評価などから繰り返し実行される。
- 再現: DO SQLite に完了済み tick job を7日分相当の10,080行投入し、同じ UPDATE を実行。`EXPLAIN QUERY PLAN` は `SCAN jobs`、カーソルの実測 `rowsRead` は **10,080**。回復対象の running job は0件。
- 影響: 回復対象がなくても履歴件数に比例した読み取りを続ける。この件数で毎分1回だけ実行しても約1,451万 rows/day、実装では複数回実行する。これはローカル計測からの計算であり、本番の請求額や上限超過を確認したものではない。小さな個人用システムとして不要な CPU・SQL 読み取りを増やす。
- 推奨修正: 回復検索に合う `(status,lease_until)` または running job 向けの部分 index を番号付き migration で追加する。`jobs.at` による保持処理の検索も併せて確認する。

## B-04 / medium / 指示を1年で削除しても saved_requests の完全なコピーが残り続ける

- Requirement: **R15、T22**。仕様 §12 の判断・指示1年保持。
- Location: `workers/climate/src/home/repository.ts:289`、`workers/climate/src/home/repository.ts:460`、`workers/climate/src/home/migration-0001.ts:17`。
- 根拠: 指示は `commands` に加えて `saved_requests.response_json` に完全な結果を保存する。保持処理は `commands` を削除するが、`saved_requests` は削除対象に含まれず、他にも削除処理がない。設定・session・feedback 等の要求結果も蓄積する。
- 再現: 400日前の受付済み指示と同じ結果の保存要求を投入し、`maintain(now)` を実行。`commands` の指示は削除された一方、`saved_requests` からは元の `api_accepted` の完全な結果を取得できた。
- 影響: 指示・時刻の保存が仕様の1年保持を超え、要求結果の保存領域が無期限に増える。通常の指示一覧・export からは、この残存コピーを確認できない。
- 推奨修正: 保存要求にも用途に応じた期限と時刻 index を設け、有界の保持処理に含める。指示結果の照会保証期間と保持期間を揃え、少なくとも有効期間内の同 key 再要求を再送しない性質は維持する。

## 確認したが問題なし

- **workerd バンドル互換性:** `21a6b8c` の CJS runtime import 修正を確認。追加試験ではテスト設定の `nodejs_compat` を付けず、compatibility date `2026-12-08` で両エントリを実行した。Bearer 比較、ID・時刻を含む register/session/presence/series の検証、DO SQLite、別 Worker の Gateway RPC によるセンサー保存が成功した。確認した経路に同種の追加障害はなかった。
- **認証・公開範囲:** SHA-256 で等長化して `crypto.subtle.timingSafeEqual` で比較。未認証要求は DO 呼出し前に拒否。公開 health は定数のみ。HTTP route は許可リストに限定され、debug/tick・restore route、任意の機器ID・URLを受け付ける proxy はない。Gateway の fetch は404、設定上 `workersDev=false`、`previewUrls=false`、公開 domain/route なし。
- **staging/production:** Worker 名、DO binding、Gateway binding、secret の配置先が分かれ、staging の Climate と Gateway の双方が IR 送信を抑止する。
- **共通送信予約・IR結果不明:** 手動と自動が同じ永続予約を通り、busy は409。送信前に issuing を記録し、期限切れを outcome_unknown として復旧する。同 key の照会は intent 期限検査より先。古い command 完了は新しい要約を上書きせず、Gateway に副作用の自動再送はない。
- **lease・実行直前検証:** collection/inference の世代と所有者、revision・設定版・在宅・pause・最新センサー・候補・cooldown を検査。センサー収集だけでは controlRevision を増やさない。外部 I/O を長い transaction 内で待たない。
- **deadline・Cron:** sensor/weather/IR/OAuth/FCM/AI に有界待機を置き、手動指示の送信待機も6秒で結果不明へ進む。`scheduled()` と Home の `tick()` は処理を await する。通知・保持処理の障害境界と、核心DB失敗時の未送信を既存テストで確認した。
- **migration・restore:** SQLite-backed DO の lifecycle 宣言と内部 migration が分かれている。初期 schema の再適用はデータを消去しない。archive 復元では旧 issuing を結果不明にし、job・登録・実行許可を復活させず shadow に戻す。
- **秘密値・scripts:** ソース内の秘密参照は Workers Secrets。`secrets.mjs` は stdin の許可キーだけを渡し、秘密値を argv・一時ファイル・子CLIの出力に出さない。偽CLIが stdout/stderr に入力を反射しても漏れないことと失敗終了値を確認した。秘密値の実ファイルは読んでいない。
- **日次上限・fallback:** decision cycle・attempt・token の永続カウンター、使用量不明時の予約維持、OpenAI の価格未設定時の呼出し抑止、circuit breaker、ルールへの縮退を確認した。B-03 の SQL 負荷はこの AI 上限の対象外。

## 未確認の領域

- 外部 API、デプロイ、本番の実際の URL・binding・secret 値・DO namespace、アカウントの料金枠・使用量、24時間の負荷は未確認。
- 追加バンドル試験は Vite のメモリ内バンドルであり、`cf build/deploy` が生成した本番成果物そのものの再実行ではない。FCM/OAuth の実認証・端末表示、実 IR、非中断の一晩運転は未実施。
- Android/UI、実地在宅判定、制御・予測モデルの全要件判定は担当範囲外。B-01 は予測の数理ではなく、Backend の復旧と評価処理の進行を確認した指摘。
