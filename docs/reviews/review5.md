# Temp Manage Android リモコン化レビュー

対象: `git diff a93d6af..7c5b1d0ae6a411eaeea192a674302e4835a14864 -- android/`。実施日: 2026-12-15。

**finding は9件（blocker 0、high 1、medium 4、low 4）。** 新しい受理済み指示より古いキャッシュが優先され、ホームから停止できなくなる経路を high とした。

`android/docs/ux1-report.md`、対象差分、周辺実装、既存テストを確認した。実機操作と Compose の実行時検証は行っていない。以下の再現手順は、明記したローカル確認を除きコードから追った操作順。秘密値・`.env` は参照せず、デプロイと外部 API 呼び出しは行っていない。外部 API 禁止を優先し、Gemini を呼ぶ `agy-writer` による執筆も実施していない。

## Findings

### F1 — high: 古い受理済み状態を保持し続け、運転中でも主ボタンが「つける」になる

- **箇所:** `android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:249`。関連: 同ファイル `:88`、`:202`、`android/app/src/main/java/dev/roomclimate/ui/Remote.kt:63`、`:114`。
- **根拠・再現:** アプリが停止指示 A を受理済みとして保存した後、アプリの未観測中に自動操作または別端末から運転指示 B が受理され、続く停止指示 C が機器に拒否された場合。サーバーの status は最新の C と `failed_definite` を返すため、`refreshOrThrow()` は以前の A を保持する。履歴を取得して B が `events` に入っても、`lastAccepted()` は非 null の `accepted` を無条件で先に返し、B を参照しない。受理済みキャッシュには時刻も指示 ID もない。サーバーが最新指示だけを status に返すことは `workers/climate/src/home/service.ts:185` でも確認した。
- **影響:** 最後に受理された指示は運転なのに、ホームは「停止中」「暖房をつける」等となり、「止める」がなくなる。在宅許可が失効していれば開始ボタンも無効になるため、本来許可されている手動停止へ進めない。新しい成功指示を status で観測するまで、履歴更新や再起動でも古い表示が残り得る。
- **ローカル確認:** ビルド済み Android クラスに、古い受理済み OFF、最新の失敗した OFF、受理済み ON を含む履歴を与えた。`lastAccepted()` は OFF を返した。通信・実機送信は使用していない。
- **推奨修正:** 受理済み指示を時刻・ID 等とともに保存し、キャッシュと取得した履歴の新旧を比較する。最新指示が失敗等の場合は必要な履歴を取得し、最後に受理された指示を更新する。A→B→C をまたぐ未観測期間と再起動を回帰確認する。

### F2 — medium: 拒否文言を消すと、次に編集中の温度まで元に戻る

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/Remote.kt:67`。関連: 同ファイル `:106`、`android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:124`、`:127`。
- **根拠・再現:** 暖房22℃が受理済みで、温度変更が拒否された直後に「＋」を押す。画面内の温度は23℃になり、`adjust()` は23℃の送信を予約するが、同時に `rejection` を null にする。次の再構成では `remember(last,season,rejection)` のキーが変わり、温度は22℃に初期化される。1.5秒後に送られる値は予約済みの23℃なので、待機中の表示と送信対象が一致しない。
- **別の再現:** 停止中に開始指示が拒否された後、温度や暖冷房を選び直す。停止中の変更では `adjust()` が呼ばれず、拒否文言が残る。その文言が5秒後に消えると、選び直した温度・モードも初期化される。
- **推奨修正:** 拒否文言の有無を入力状態の初期化キーにしない。失敗した操作の入力を戻す処理は、その結果を受けた時点で一度だけ行い、次の編集と文言の消去を独立させる。拒否後すぐの再操作と、停止中に編集して5秒経過する場合を確認する。

### F3 — medium: 認証が失効しても、主画面では理由が出ず操作だけ無効になる

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/ClimateRoot.kt:116`。関連: `android/app/src/main/java/dev/roomclimate/ui/Remote.kt:30`、`android/app/src/main/java/dev/roomclimate/data/ClimateRepository.kt:19`、`:239`、`android/app/src/main/java/dev/roomclimate/ui/SettingsAndSetup.kt:239`。
- **根拠・再現:** 接続済みの状態から更新が HTTP 401 を返す。`authRequired=true` によって手動操作とおまかせスイッチは無効になるが、`warning()` は認証失効を扱わず、通常のエラー文言もホーム・記録・設定では表示されない。401 は接続失敗回数に加算されず、既存の `connected=true` も維持するため、設定の接続行は「接続済み」のままとなる。
- **ローカル確認:** 実クラスの `withFailure(ApiException(401,null),false)` と `warning()` で、`authRequired=true, connected=true, warning=null` を確認した。
- **推奨修正:** 認証失効をアクセス権限の喪失として明示し、接続画面を開ける帯を表示する。設定の接続状態にも反映する。一時的な通信失敗の警告条件を緩める必要はない。

### F4 — medium: 記録の詳細から送信結果が消え、結果不明と受理済みを区別できない

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/HomeAndHistory.kt:117`。関連: 同ファイル `:79`、`:100`、`:113`。
- **根拠・再現:** 同じ暖房23℃・手動の指示について、`api_accepted` と `outcome_unknown` の各記録を開く。詳細はどちらも温度・時刻・「手動」だけになり、`result` と `messageJa` を表示しない。今回の変更で結果の表示が `failed_definite` の「失敗」だけに限定された。一覧では結果不明の行に照会ボタンが出るが、詳細には結果不明の説明も照会ボタンもない。失敗時も詳細から確認できるのは「失敗」だけとなる。
- **影響:** 通信失敗後に利用者が記録を開いても、受理されたのか、結果を確認できないのかが分からない。英語の状態コードを隠す目的に対して、必要な結果の区別まで失われている。
- **推奨修正:** 詳細では受理済み・失敗・結果確認中等を日本語で表示し、結果不明には照会操作を置く。失敗理由も表示する。照会後は選択時の Command オブジェクトを固定せず、同じ指示 ID の最新結果を表示する。

### F5 — medium: 温湿度が一度も取得できない状態では、15分を超えても警告されない

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/Remote.kt:19`、`:31`。
- **根拠・再現:** サーバーへの接続は成功し続けるが `status.sensor=null` のままの場合、`staleMinutes()` は常に null を返す。初回接続からの経過時間や欠測の継続時間を保持していないため、15分後も1時間後も、表示は「—」だけとなる。時刻のある古い値については15分の閾値を実装しているが、要求の「15分以上の値なし」を満たせない。
- **ローカル確認:** sensor が null の status と1時間前の `updatedAt` を実クラスに与え、1時間後を `now` とした `warning()` が null を返すことを確認した。実際に1時間待機した試験ではない。
- **推奨修正:** 未取得・欠測が始まった時刻を管理し、15分継続したら診断へ進む帯を表示する。初回直後と単発の取得失敗では出さず、有効な値の取得で欠測の継続時間をリセットする。

### F6 — low: おまかせ操作の拒否メッセージには5秒の消去処理が適用されない

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/ClimateViewModel.kt:103`。関連: 同ファイル `:121`。
- **根拠・再現:** pause/resume が HTTP 拒否または通信失敗になると、`session()` は `rejection.value` に直接代入する。手動指示が使う `reject()` を通らないため、5秒経過しても赤いメッセージが残る。後の状態更新が成功しても、文言は自動では消えない。
- **推奨修正:** pause/resume にも共通の拒否表示・消去処理を使う。次の操作で消す処理とタイマーの取り消しも統一する。

### F7 — low: 送信中の主ボタンから操作名がなくなる

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/Remote.kt:117`。
- **根拠・再現:** 主ボタンを押すと、文字列が `CircularProgressIndicator` だけに置き換わる。ボタンにも進捗表示にも操作を示す `contentDescription` や `stateDescription` がなく、「停止指示を送信中」等を読み上げる情報が残らない。停止・開始の通常ラベルとステッパーの上下ラベルは存在する。
- **推奨修正:** 送信中も操作名を保持し、送信中であることを semantics に設定する。TalkBack で開始・停止の各操作中の読み上げを確認する。

### F8 — low: 新しい警告帯に liveRegion がなく、発生時の通知が保証されない

- **箇所:** `android/app/src/main/java/dev/roomclimate/ui/Remote.kt:40`。
- **根拠・再現:** 旧 `Banner` にあった `liveRegion=LiveRegionMode.Polite` が、新しい `WarningStrip` にはない。ホームを開いたまま温湿度が15分古くなる、または連続接続失敗の条件に達する場合、帯は追加されるが、現在のフォーカスを動かさずに警告を読み上げる指定がない。運転状態・拒否理由の領域には `liveRegion` が残っている。
- **推奨修正:** 警告帯に polite な liveRegion を設定し、同じ警告が継続する更新では不要な読み上げを繰り返さないことを確認する。

### F9 — low: 診断画面には内部識別子と英語の結果コードが残る（既存残存）

- **箇所:** `android/app/src/main/res/values/strings.xml:233`、`:243`、`:244`。関連: `android/app/src/main/java/dev/roomclimate/ui/DiagnosticsScreen.kt:56`、`:77`、`:79`。
- **根拠・再現:** 設定から診断を開くと、`mode / armed`、`lastCommandResult`、`outcome_unknown (24h)` 等が見出しとして表示される。値も `auto / true`、`api_accepted`、`stable` 等をそのまま表示する。これら自体は今回追加されたものではないが、新しい警告帯から通常の利用者を診断へ誘導するため、今回指定された文言確認では残存事項となる。
- **推奨修正:** 表示は「動作モード／自動操作」「最後の送信結果」等と日本語の値にする。サポートに必要な元のコードは、コピーする診断情報に保持する。

## 重点項目の確認結果

| 項目 | 確認結果 |
|---|---|
| 1℃刻み | `Remote.kt:69` で初期値を丸め、`:106` と `:150` で16–30℃・1℃刻み。通常のホーム操作で0.5℃を生成する経路は見つからなかった。`ux1-report.md:40` の「0.5℃」は修正前の記述であり、現行コードの仕様として採用していない。 |
| 主ボタン・暖冷房切替 | 受理済み状態を基準に開始／停止を選び、暖冷房切替は運転中だけ即送信する。切替時の温度は暖房22℃・冷房27℃。状態選択の問題は F1、拒否後の編集は F2。 |
| 温度変更の予約 | `adjust()` が前の予約を取り消し、受理済み温度と同じ値に戻したら予約しない。最後の操作から1500ms後に送信し、停止・暖冷房切替を含む `send()` は予約を取り消す。既存テストは遅延と予約取り消しの補助クラスを検証しており、Compose と ViewModel を組み合わせた操作試験ではない。 |
| 二重送信 | `send()` がコルーチン起動前に `sending=true` とし、送信中は主ボタン・温度・暖冷房を無効化。Repository の mutation Mutex も2件目を待ち行列に入れない。通信応答喪失時の再送は同じキー・同じ内容の既存処理。 |
| 拒否・通信失敗 | 手動指示の拒否は理由を表示し、受理済み状態を維持する。5秒消去は実装されているが F2、F6 が残る。通信失敗時は接続状態等で操作を無効化し、次の成功した status/settings 更新で復帰する。認証失効の説明は F3。 |
| おまかせ | auto かつ armed のときのみスイッチを表示し、オフは期限なし pause、オンは resume。スイッチ値はサーバーの確認済み `paused` に従う。monitor・shadow・未 armed ではモード設定へのリンクとなり、pause/resume を送らない。手動電源操作とは別の API を使用する。 |
| 警告条件 | 時刻のあるセンサー値は15分、接続失敗は2回以上、位置情報・通知は過去に利用可能だったものの喪失が条件。初回直後の未取得と1回の通信失敗では帯を出さない。長期未取得は F5、認証失効は F3、読み上げは F8。 |
| 記録・設定 | 記録のグラフ・期間・指標切替と履歴は同じ LazyColumn に統合され、履歴のフィルター・続き取得・結果照会は残る。送信結果の詳細は F4。設定の既存編集先と、就寝時の延長要求への入口は存在する。実画面のサイズ・スクロール・TalkBack 動作は未検証。 |

## 実行コマンドと終了ステータス

作業ディレクトリは、特記しない限り `/home/watabegg/android-templ`。

| コマンド | 終了ステータス・結果 |
|---|---|
| `git status --short`、`rtk proxy git status --porcelain=v1` | 各0。開始時と文書作成前は変更なし。 |
| `git diff --stat a93d6af..HEAD -- android/`、`git log --oneline -8`、`git rev-parse HEAD` | 各0。対象16ファイル、HEAD は上記 SHA。 |
| `rtk proxy git diff a93d6af..HEAD -- <対象の Android ファイル>` | 各0。自動圧縮された差分は `rtk proxy` で原文を再取得。 |
| `cd android && ./gradlew :app:testDebugUnitTest` | **0。BUILD SUCCESSFUL in 15s。49件成功、失敗・エラー・skip 各0。** |
| `python3 - <<'PY' … PY`（テスト XML 集計） | 0。`android/app/build/test-results/testDebugUnitTest/TEST-*.xml` の7ファイルを集計。 |
| `python3 - <<'PY' … PY`（一時 Java 確認コードとクラスパスの作成・更新） | 各0。`/tmp/temp-manage-review5` のみ使用。 |
| `javac @/tmp/temp-manage-review5/javac.args` | 各0。既存のビルド済み Debug クラスとローカル依存だけを使用。 |
| `java @/tmp/temp-manage-review5/java.args` | 各0。F1 のキャッシュ優先、F3 の401時の状態、最終実行では F5 の未取得警告なしを assert で確認。外部通信なし。 |
| `rtk proxy git diff --check` | 文書作成前・最終確認とも0。 |

ソースと資料の読み取りには `rg`、`rg --files`、`nl -ba`、`sed`、`cat` を使用した（通常0、一致なしの検索は1）。探索時の `rg … src …` は存在しない `src` を指定して2となり、実際の `workers/climate/src` に切り替えて確認した。`command -v kotlinc` は1で、独立した Kotlin コンパイラは使用していない。`command -v jshell` は0。確認用 Java コードは削除し、リポジトリ内の成果物は `docs/reviews/review5.md` のみ。
