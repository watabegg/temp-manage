# Temp Manage 修正検証 2

**R-01 は解消。R-02 は互換ビルドへの rollback に限って解消。staging での検証は可、production への昇格は不可。** 修正差分による新規 finding は検出しなかった。前回の実機受入・運用計測の未完了を閉じる証拠は今回もない。

対象は `367c295d70fb643b1ef6c17b429f0ef51928b7ae`、比較は `git diff 400931d..367c295`。開始時の HEAD は対象コミットで、作業ツリーはクリーン。`docs/reviews/rereview.md` の再現条件を基に、修正後の実関数・実 Repository / HomeService を独自ハーネスで実行した。実装者の報告を合否の根拠には使っていない。

秘密値・`.env` 類は読まず、デプロイ・外部 API 呼出しも実施していない。Gemini 呼出しも今回の外部 API 禁止を優先して省き、本検証記録を直接作成した。リポジトリの変更は本書のみ。補助ハーネスは `/tmp/temp-manage-verify2/` に置いた。

## 実行コマンドと終了ステータス

cwd は特記以外 `/home/watabegg/android-templ`。調査用の反復した閲覧・検索はまとめた。`BUILD_CACHE_BYPASS=1` は共有キャッシュのロックパスが読み取り専用だったための迂回で、恒久設定は変更していない。

| コマンド | 終了 | 結果 |
|---|---:|---|
| `rtk git status --short`、`rtk git log -3 --oneline`、`rtk proxy git rev-parse HEAD 400931d 367c295`、対象範囲の `git diff` / `git show` | 0 | コミット・差分・旧コードと開始時のクリーン状態を確認 |
| `cat` / `nl -ba` / `sed` / `rg` / `rg --files` / `javap`、Python による schema・履歴比較 | 0 / 1 / 2 | 実装・生成コード・文書・CLI 登録を照合。無一致の検索は1、存在しない候補パスの検索・閲覧は2。探索中の `app` / `server` / `.github` / `test/archive.spec.ts` 等は、有効な実パスで再確認 |
| `rtk proxy pnpm -r typecheck` | 1 | キャッシュランチャーが `node.lock` の読み取り専用エラーで停止。型検査本体は未実行 |
| `BUILD_CACHE_BYPASS=1 rtk proxy pnpm -r typecheck` | **0** | 両 Worker のソース・テストの型検査成功 |
| `BUILD_CACHE_BYPASS=1 rtk proxy pnpm -r test` | **0** | Climate **197件**、Gateway **11件**成功 |
| `ORG_GRADLE_PROJECT_withoutFirebase=true ./gradlew --offline :app:testDebugUnitTest --rerun`（cwd: `android/`） | **0** | テスト task を再実行。JUnit XML は **53件、failure/error/skipped 0**。コンパイル等は UP-TO-DATE |
| `rtk proxy python3 /tmp/temp-manage-verify2/prepare.py` | **0** | Git から旧 Backend のソースを `/tmp` に抽出。Room の保存済み schema 1 / 2 から、各テーブルにダミーデータを持つ SQLite DB を作成 |
| `BUILD_CACHE_BYPASS=1 rtk proxy node /tmp/temp-manage-verify2/run.mjs` | 1 → **0** | 初回は `/tmp` 側の Ajv 解決不足。依存先を接続後、ローカル workerd で migration・rollback・restore・presence を検証 |
| `java --enable-native-access=ALL-UNNAMED -cp <classpath.txt の内容> /tmp/temp-manage-verify2/PresenceRepro.java`、同 `RoomRepro.java`（`rtk proxy python3 /tmp/temp-manage-verify2/run-java.py` から実行） | 最終 **0 / 0** | コンパイル済み実関数と生成済み migration / Room 検証関数を実行。Room ハーネス準備中は Android API jar 不足、JDBC アダプターの列情報取得漏れ、移行失敗を予想した誤った期待値により各1。修正後は 1→3 / 2→3 とも合格 |
| `rtk proxy python3 /tmp/temp-manage-verify2/schema-check.py` | **0** | 2→3 の schema 差分と、実 DAO の prune SQL による最新行・取消時刻の保持を確認 |
| `BUILD_CACHE_BYPASS=1 rtk proxy node /tmp/temp-manage-verify2/docs-check.mjs` | **0** | doctor の構成検査・出力、deploy の Gateway→Climate の build 順序をローカル偽 `cf` で検査。参照パス・package script・インストール済み CLI のコマンド登録を照合 |
| `BUILD_CACHE_BYPASS=1 rtk proxy node --test scripts/secrets.test.mjs` | **0** | **5件**成功。偽 CLI と合成値だけで標準入力・終了コード・出力抑止を検査。実秘密値・実 CLI の更新処理は使用せず |
| JUnit XML 集計、`rtk proxy git diff --exit-code HEAD -- android workers contracts scripts` | **0** | テスト件数を集計。検査対象コードに変更なし |
| `rtk proxy git diff --no-index --check /dev/null docs/reviews/verify2.md` | 1 | 新規ファイルとの差分あり。空白エラーの診断出力はなし |
| Python による本書の末尾空白・改行検査、`rtk proxy git diff --exit-code HEAD -- . ':!docs/reviews/verify2.md'`、最終 `git status --short` と変更範囲検査 | **0** | 空白検査成功。変更は本書のみ |

Vitest / Vite は `envDir:false`、Cloudflare テストは `config:false`。未モック fetch は禁止され、追加 workerd も外向き通信を例外にする設定で実行した。Gradle は offline・Firebase 処理なし。doctor / deploy の検証では実 `cf` を起動せず、ローカルの偽コマンドだけを使用した。

## R-01 / high：解消

根拠は `android/app/src/main/java/dev/roomclimate/presence/PresenceRules.kt:43` / `:55`、`PresenceController.kt:39` / `:46` / `:115`、`data/LocalStore.kt:42`。論理的な離脱開始時刻とは別に `latestRevocationMs` を保存し、AWAY へのタイマー遷移でも最新の取消観測時刻を保持する。HOME は両方の基準より新しい場合に限って採用する。

前回と同じ同一 boot の EXIT 100,000ms → EXIT 690,000ms → 700,000ms で AWAY → 観測 680,000ms の HOME を、コンパイル済み `PresenceReducer` / `observationTiming` / `newerHome` で再実行した。

```text
beforeAdvance=false afterAdvance=false state=away age=600000 watermark=690000
```

AWAY の送信用 age は離脱開始を表す 600,000ms のまま、HOME を拒否する基準は 690,000ms に保たれた。690,000ms と同時刻の HOME は拒否、690,001ms の HOME は許可。HOME 行になっても取消基準は残り、古い EXIT による巻き戻りも拒否した。ACK 済みの最新行だけを残す条件を確認し、さらに実 DAO の prune SQL を SQLite で実行して `(sequence=3, latestRevocationMs=690000)` が残ることを確認した。

サーバー側は `workers/climate/src/domain/presence.ts:134` が、一括送信の history にある「snapshot の HOME より新しい、または同時刻の取消観測」を比較基準へ取り込む。前回の seq4 HOME（age 20秒）と EXIT / EXIT / AWAY の history を、`400931d` と修正後の実関数で比較した。

```text
400931d: allowed=true
367c295: allowed=false, state=unknown
```

実 HomeService / DO SQLite でも古い HOME を拒否し、後続の新しい HOME を採用、Repository 再構築後も結果を保持した。Android 側で古い HOME を保存しない修正と、既に旧端末が作成した一括送信をサーバーが拒否する修正の両方を確認した。

## R-02 / medium：条件付き解消

**v2 と互換な rollback 先は確保された。v1 コードへそのまま戻せるようになったわけではない。** `docs/runbook.md:21` は `e376c94` 以降に制限し、v1（`35571e6` 以前）への rollback を禁止している。`:24` は在宅判定の修正が失われる場合に自動調整を停止したままにする手順を明記する。

`workers/climate/src/home/service.ts:897` / `:1377`、`home/archive.ts:61` は通知 INSERT の列を明示する。Repository・集計・モデル保存の変更も列名と値の対応を確認し、既存テストに加えて次を実行した。

1. `35571e6` の実 Repository で通知が10列の DB を作り、現コードで11列へ移行。
2. 同じ DB へ旧 v1 の実 `HomeService.insertNotification` を実行すると、今も `table notifications has 11 columns but 10 values were supplied: SQLITE_ERROR`。
3. runbook が許可する最小コミット `e376c94` の実 Repository / HomeService では通知 INSERT が成功。現コードへ戻しても成功し、双方の新規通知で `delivery_epoch=NULL` を確認。
4. 現コードと `e376c94` の実 `restoreArchive` が同じ v2 DB で成功。現コードの保存状態へ復帰できた。

したがって、前回指摘の「互換な rollback ビルドを用意し、戻せるリリースを固定する」という対処は確認できた。旧 v1 への rollback 互換性は残存制約であり、無制限な rollback を前提にした解消判定にはしない。

## migration・既存インストール・presence の退行確認

### Room AutoMigration 2→3 と既存 DB

`android/app/src/main/java/dev/roomclimate/data/LocalStore.kt:70` は version 3 と 1→2 / 2→3 の AutoMigration を宣言する。schema 2→3 の実差分は nullable INTEGER の `latestRevocationMs` 追加だけ。生成済み `ClimateDb_AutoMigration_2_3_Impl` の実行 SQL は次のとおり。

```sql
ALTER TABLE `presence_events` ADD COLUMN `latestRevocationMs` INTEGER DEFAULT NULL
```

保存済み schema 1 / 2 から作成した SQLite DB に、コンパイル済みの実 migration を JDBC アダプター経由で実行し、現 `ClimateDb_Impl` の実 `onValidateSchema` に渡した。**1→2→3、2→3 とも `valid=true, dataPreserved=true`**。identity、presence、cache、未解決指示、feedback の既存値を保持し、新列は NULL。Version 2 の既存 feedback note も保持した。インデックスは Version 1 から存在し、schema 不一致はなかった。

旧 AWAY 行の新列が NULL の場合、`PresenceRules.kt:45` は保存時の `elapsedMs` を保守的な取消基準に使う。最新行しか残っていなくても、前回条件の古い HOME と基準時刻と同時刻の HOME を拒否し、それより新しい観測を許可した。boot が変わった場合の基準切替、unknown による取消も確認した。

### Backend の既存 DB

v1 DB に auto/armed、実行中 job、issuing command、保存応答、端末登録、通知、予測を持たせて移行した。migration マーカー保存直前に例外を注入すると schema / データとも元に戻り、再試行で移行できた。再構築・再適用でデータは変わらず、履歴は version 1 / 2 の各1件。lease 期限後の issuing は保存応答も含め `outcome_unknown` へ回復し、AC 呼出しは0だった。

migration は既存の `auto` / `actuationArmed=true` を解除しない。この挙動は前回と同じで、staging の両 Worker の `fake` 設定と停止手順を必要とする。

### サーバーの presence

追加ハーネスで、取消と同時刻の HOME、権限不健康な history による拒否、新しい HOME の許可、同じ snapshot の再送による許可期限の非延長を確認した。異なる epoch、snapshot より後の sequence、HOME より古い取消は新設比較に混入しない。`revoke` に古い時刻を渡しても取消基準は小さくならない。既存の sleep / pause / 通知を含む Worker テストも全件成功し、修正による退行は再現しなかった。

## runbook / doctor の存在・実装整合

存在しないコマンド・参照ファイルは検出しなかった。

- `scripts/doctor.mjs` / `deploy.mjs` / `secrets.mjs`、両 `cloudflare.config.ts`、相互リンク先の Markdown は実在する。`pnpm doctor` もルート `package.json` に定義されている。
- doctor の実構成検査は文書の Worker 名・binding・SQLite・staging=fake / production=live・Cron・公開範囲を照合する。秘密値は名前を列挙するだけ。偽 `cf --version` で本体を実行し、文書どおりの `NOT_RUN` / `NOT_READ_OR_SET` 出力を確認した。
- deploy の適用なし実行を偽 CLI で検査し、Gateway、Climate の順に `cf build --mode staging` のみを呼ぶことを確認。`scripts/deploy.mjs:26` の `cf deploy --prebuilt --mode …` は `--apply` 時だけの分岐にある。実 build / deploy は実行していない。
- インストール済み `cf` 1.1.0 の実装に `observability tail --worker`、`workers secrets bulk-edit --worker … --file …`、`build`、`deploy` / `prebuilt` が存在する。ログの Worker 名も設定に一致する。実 tail・認証・秘密値更新・CLI の実バージョン取得は実行していない。

## 新規 finding

**blocker 0 / high 0 / medium 0 / low 0。** 修正による新しい再現不具合はなし。R-02 の旧 v1 非互換は上記の既知制約として扱い、重複加算しない。

今回の動的検証はローカル workerd、JVM の実関数、生成済み Room migration / schema 検証まで。Android OS 上での実 Room open、署名 APK の上書き更新、Receiver→Room→Worker の配送、実 FCM / IR、実環境の rollback、24時間計測は未実施。DB 検証成功を実機更新の受入合格には置き換えない。

## staging → production デプロイ可否

**staging：検証用途は可。** 両 Worker の IR 送信を `fake` で抑止し、停止を確認した上で、対象署名 APK の既存インストールからの更新、オフライン復帰、契約切替、互換 rollback 先を検証する段階へ進める。今回は配備していない。

**production：現時点では不可。** R-01 と rollback 手順の対処は確認できたが、前回 `GAP-001` の同一リリース APK / Worker による D01–D18・実地・障害・一晩受入、`GAP-014/015/016`・QA-01/03 の実機再測定、`GAP-018` の24時間 CPU / SQL 等の計測は今回も未完了。runbook / doctor の新設により GAP-018 の文書不在は解消したが、計測の受入ゲートは残る。これらの完了後に staging からの昇格を再判断する。
