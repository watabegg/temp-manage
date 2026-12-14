# 個人用 Android 空調管理アプリ — 実装・検証計画

作成・事実確認日: **2026-12-15 / Asia/Tokyo**  
版: **1.1 — 独立設計レビュー反映版**  
対象: Android を接続した本人の PC 上で作業する Claude オーケストレータと実装エージェント  
仮称: **Room Climate**。命名・アイコンは UI 設計時に確定してよい。

## 0. この文書を渡されたエージェントへの指示

この文書は相談材料ではなく、実装からクラウド反映、Android 実機へのインストール、検証、修正、引き渡しまで進めるための仕様である。既存リポジトリがあれば調べて活用し、なければ作成する。計画を言い換えて終了しない。

**ユーザーの追加の明示的な承認:** 個人利用であり、Cloudflare CLI を使った設定・デプロイ、SwitchBot/OpenAI 等の API キーの取得・作成・設定、Cloudflare の設定、接続 Android 端末の操作、Chrome の操作、必要な実機 QA を Claude/Codex が行ってよい。ユーザーは作業中に離席する。これらの承認を各工程で取り直さず、エラー・レビュー指摘・仕様との差分を修正し、完了まで自律的に進める。

- Cloudflare は **公式 Cloudflare CLI `cf` を主経路**にする。現在の公式文書も新規プロジェクトに `cf` を推奨している。[C12] 既存リポジトリが Wrangler の場合は動く構成を生かし、必要な互換操作だけ Wrangler を利用して記録する。CLI で扱えないアカウント連携や認証には既存の Chrome セッションを使う。実施した設定は IaC または runbook に残す。
- auto mode の停止は、まず原因を調べ、承認済み範囲の別の正規経路・設定修正・再試行で解決する。「確認してよいですか」で作業を中断しない。
- 実行環境が強制する承認、権限、2FA、CAPTCHA 等の制約は迂回しない。取得できない秘密値、できない実地移動、未実施の一晩検証を成功と記録しない。
- 本人操作が不可避の障害でも、依存しない実装・テスト・ビルド・レビュー・ドキュメントを全部進める。`BLOCKERS.md` に理由、必要な最小操作、再開コマンド、残りの受入条件を記録する。環境が継続実行を許す場合はチェックポイントから継続する。
- 無料枠または既存契約枠で構築する。**金額の決まっていない新規課金契約、API 残高の購入・自動補充、既存の無関係な資源の削除は、この承認に含めて推定しない。** コストが障害なら先に無料・既存枠向けに簡素化する。
- API キーは通常のチャット、レビュー依頼、スクリーンショット、Git、ビルド成果物に載せない。本人の正規ログインから取得し、ローカルの保護された入力・CLI stdin・Workers Secrets へ直接渡す。
- 本文の **必須仕様**、**暫定初期値**、**外部事実**、**実機確認事項**を区別する。設計上の矛盾は自律的に解決して ADR に理由を記録する。製品の目的や確認済みのユーザー意図を勝手に変えない。

### 完了の定義

コードがコンパイルできることは途中経過。完成には、実 API の疎通、リモコンによる実機操作、実 Android のバックグラウンド・通知・復旧動作、仕様差分チェック、独立した複数レビュー、同一リリースの検証証跡が必要。一晩のデータ収集や実地 Geofence の未実施が残る場合は、`実装済み / 該当実機検証待ち` と報告し、完全受入済みとは呼ばない。

## 1. 目的と確定仕様

最優先の目的は **暑さ・寒さによる寝苦しさを避けるため、本人に合った就寝時の温湿度環境を維持すること**。その条件を満たす中で、空調の不要な使用と負荷を減らす。電力量計がないため、実際の電気料金を最小化できたとは断言しない。

| ID | 必須仕様 | 受入の要点 |
|---|---|---|
| R01 | 本人専用、1端末・1自宅・当初1部屋/1エアコン | アカウント登録・ログイン画面不要 |
| R02 | Kotlin/Jetpack Compose の Android アプリ | 接続実機に署名済み APK をインストール |
| R03 | 位置判定は原則端末内。正確な自宅座標を端末保存 | サーバーへ現在地の軌跡を送らない |
| R04 | 自動の空調操作は在宅と判断・許可された間だけ | 外出中の自動 ON、設定変更、自動 OFF を行わない |
| R05 | 帰宅前の予冷・予熱なし | 接近イベントだけで運転しない |
| R06 | 外出から1時間で消し忘れ確認通知 | 状態不明を明記。自動 OFF はしない |
| R07 | 純正リモコンで OFF にしても必要なら自動再開してよい | 手動 OFF を永久停止の意思と解釈しない |
| R08 | 明示的な「自動調整を停止/一時停止」を設ける | こちらは必ず自動操作を抑止 |
| R09 | SwitchBot 温湿度を1分ポーリング | 1分ごとの新測定を保証すると表示しない |
| R10 | 30分ごとの判断と変化検知の2経路 | 共通の重複排除・実行制限を通す |
| R11 | OpenAI 主系 → Workers AI → 決定論的制御 | どの経路も同じ実行ゲートを通す |
| R12 | 外気温・湿度・短時間予報を利用 | モデル推定の外気データと表示 |
| R13 | 就寝時間帯は専用の温度帯と予測制御 | 通信遅延だけで一晩制御不能にしない設計 |
| R14 | 部屋の応答・温度推移を学習/評価 | 予測誤差と不確かさを記録。根拠のない物理係数を出さない |
| R15 | 温湿度、外気温、指示、推論・通知履歴を閲覧 | 欠測・推定・実測を区別 |
| R16 | SwitchBot の認証情報は Workers Secrets | APK に含めない |
| R17 | アプリ API は個人用 Bearer トークンで保護 | Firebase Auth、ユーザーテーブル不要 |
| R18 | API/端末/ネットワーク障害時に誤動作を増やさない | 古い判断の実行、送信不明の無条件再送を防ぐ |
| R19 | 自動制御より先に観測・模擬運転で検証できる | Shadow と Auto の境界を実行層で強制 |
| R20 | 起動時・再起動後・権限変更後に整合する | データ消去/キー失効/復元にも対処 |
| R21 | UI は日本語、日常利用に必要な情報を中心にする | Fable のモック、日本語コピー、実機確認 |
| R22 | 仕様差分・独立複数レビュー・実機 QA を省略しない | 要求 ID と証跡を紐付ける |

### v1 で増やさないもの

複数ユーザー、複数住居、メーカー横断ハブ、Home Assistant、MCP、Dots、常時 GPS、常時 Foreground Service、健康データ連携、睡眠ステージ判定、電気代の架空の節約表示、帰宅予測、クラウドでの行動履歴追跡、任意ツールを実行する AI エージェント。これらを入れなくても R01–R22 を満たせる。

## 2. 事実確認と過去案の修正

ここでの「確認済み」は公式文書の確認。本人の契約・機器・端末で成功したという意味ではない。一次資料は末尾に集約した。

| 論点 | 2026-12-15 時点の確認と設計への反映 |
|---|---|
| Pro の API 特典 | 対象 Pro/Business には API クレジット特典が存在し、Responses API に使える。利用開始には対象条件・有効化・連携組織への grant が必要。「Pro x100」という呼称だけで金額を確定しない。[O1] |
| Codex とアプリの API 枠 | 開発時の ChatGPT にサインインした Codex の利用枠と、実行時の API 組織のクレジットは別物。特典文書は Codex の API-key usage を対象外としている。Worker に ChatGPT のセッション Cookie を転用しない。[O1] |
| API の JSON | Responses の Structured Outputs は拒否・途中終了・API エラーまで成功 JSON にするものではない。独立した業務検証が必要。[O2] |
| `store:false` | 会話状態の保存を抑える設定。無条件のゼロ保持を意味しない。[O3] |
| SwitchBot | v1.1 に状態取得と赤外線操作がある。公開仕様は1日10,000 calls。1センサー毎分なら取得だけで1,440/dayという計算。[S1] |
| センサー鮮度 | 取得成功の時刻と測定時刻は別。Meter の REST サンプルに厳密な測定時刻はない。Webhook の `timeOfSample` も説明上は送信時刻で、無条件に測定時刻扱いしない。[S1][S2] |
| 赤外線の運転状態 | API が指示を受け付けても実運転の観測にはならない。純正リモコン経由の変更を確定追跡できるとは扱わない。Hub の一部の同期機能も、公開 API の実状態取得を保証しない。[S3] |
| Android | Geofence は省電力な境界イベントであり常時 GPS ではない。背景権限・位置精度・端末設定に依存し、イベント遅延がある。[A1][A2] |
| 15分 WorkManager | 最小周期は15分でも実行時刻・間隔は保証されない。Doze を考慮し、通信 heartbeat で在宅証拠を捏造しない。[A3][A4] |
| DO の並行処理 | 単一スレッドでも外部 `await` 中には他の処理が入る。短い永続化操作と lease/revision で守る。[C1][C2] |
| DO の retry | 現行ランタイムには一部の stub 呼出しの自動 retry がある。副作用メソッドを安易に `retryable()` にしない。外部機器への exactly-once 配信にはならない。[C3] |
| 無料運用 | Workers Free の CPU 制約、DO の実行時間・ストレージ、AI の使用量を計測する。必ず無料とは断言しない。[C4][C5][C6] |
| Workers AI | モデルの提供状況と JSON の仕様はモデルごとに確認。旧回答のモデル名を固定しない。JSON Mode の失敗処理が必要。[C7] |
| FCM の最新差分 | stable SDK は FID/`onRegistered()` をサポート。新 AndroidConfigV2 は確認時点で preview/EAP の要素があるため v1 は stable の FID 登録と既存 Android 通知経路で開始。[N1][N2][N3][N6] |
| 外気温 | Open-Meteo は気象モデルの値。自宅外の実測温度ではない。無料の非商用条件・利用上限・帰属表示を守る。[W1][W2] |

## 3. 全体構成

```mermaid
flowchart TD
  A["Android: UI・在宅判定"] -->|"HTTPS / Bearer"| B["Climate Worker"]
  C["Cron: 1分"] --> B
  B --> D["Home DO + SQLite"]
  D --> E["判断プロバイダー"]
  E --> F["OpenAI / Workers AI"]
  D --> G["実行ゲート"]
  G -->|"Service Binding"| H["SwitchBot Gateway Worker"]
  H --> I["SwitchBot Cloud / Hub"]
  D --> J["Open-Meteo"]
  D --> K["FCM"]
  K --> A
```

- 公開 Worker 1つと内部 Gateway Worker 1つ。DO は固定名 `home` の SQLite-backed 1個。ログイン機能も `user_id` も持たない。
- Gateway は `cf` 設定の `workersDev:false`, `previewUrls:false`、公開 fetch route/domain なし。Wrangler を利用する箇所では対応する `workers_dev=false`, `preview_urls=false`。Climate Worker から Service Binding で利用する。[C8][C13]
- Gateway に置くものは SwitchBot の署名・対象機器の許可リスト・コマンド変換。部屋の状態と自動制御ポリシーは DO 側だけに持つ。
- API 受付、Cron、DO、プロバイダーアダプターを分けるが、汎用マイクロサービス基盤は作らない。
- 永続化は DO SQLite で足りる。D1、KV、Redis、Queue、Workflows、R2 は初期構成に入れない。Cron が毎分来るので alarm を第二の定期スケジューラとして重複導入しない。
- 主系 AI と Workers AI の切替は **OpenAI の障害**には役立つ。Cloudflare 全体、自宅回線、Hub、SwitchBot Cloud の障害に対するローカル代替にはならない。そのとき最後に設定されたエアコン自身の温度調節だけが残る。

## 4. 実装構造と変更の分離

### リポジトリの論理構造

| パス | 責務 |
|---|---|
| `android/` | Kotlin/Compose アプリ、端末保存、Geofence、通知 |
| `workers/climate/src/http/` | 認証、入力検証、API DTO、エラー応答 |
| `workers/climate/src/home/` | Home DO、SQL repository、migration、ジョブ処理 |
| `workers/climate/src/domain/` | 在宅遷移、制御条件、予測、イベント検出の純粋関数 |
| `workers/climate/src/adapters/` | OpenAI、Workers AI、気象、FCM、Gateway client |
| `workers/switchbot-gateway/` | SwitchBot v1.1 専用の薄いアダプター |
| `contracts/` | OpenAPI 3.1、JSON Schema、入出力 fixture |
| `docs/` | この仕様、ADR、運用・QA・レビュー証跡 |
| `scripts/` | doctor、deploy、export、QA 用スクリプト |

### 方針

TypeScript strict、Hono、SQL を小さな repository に閉じ込める。大きな ORM を必須にしない。Android は Compose + ViewModel + StateFlow、OkHttp/serialization、DataStore、小さな Room DB（在宅 outbox と表示 cache）を基本とする。グラフは Vico 等の Compose 対応ライブラリを公式情報で確認して固定。ライブラリを入れるほうが重い場合はシンプルな Compose 描画を選び、理由を残す。

DRY は仕様を一箇所に集める意味で使う。TypeScript と Kotlin を同じソース言語にする必要はなく、API 契約と fixture を共有して整合テストする。テストのためだけの過剰な interface、1行関数ごとのファイル、将来用のマルチテナント抽象化は作らない。

実際に差し替える境界だけ `SensorPort`, `AcPort`, `WeatherPort`, `DecisionProvider`, `Notifier`, `Clock` を用意する。`Clock` は時間帯・期限・再試行を壁時計に依存せず検証するために必要。

### 構成情報

| 場所 | 保存するもの |
|---|---|
| Android DataStore | 正確な自宅座標、半径、接続先、初回設定状態 |
| Android Keystore + 暗号化ファイル | Worker 用 Bearer トークン |
| Android Room | 連番付き在宅イベント outbox、直近状態 cache |
| DO | 制御設定、在宅証拠、時系列、判断、送信履歴、通知、費用・回数カウンター |
| Climate Worker Secrets | APP_TOKEN またはその検証用 digest、OpenAI key、FCM 用サービスアカウント秘密鍵 |
| Gateway Worker Secrets | SwitchBot Token/Secret |
| Worker の vars | 機器の固定 ID、モデル ID、非秘密の timeout、リリース情報 |

自宅の概略位置を気象取得用に使う場合だけ、端末で丸めた座標または本人が選んだ都市を DO に送る。概略位置でも地理情報が外部気象サービスへ渡ることを初回設定で説明する。正確な住所・行動軌跡は AI への入力に含めない。

## 5. ドメインモデル

単一の `isOn` や `isHome` に異なる意味を詰め込まない。

```ts
type Presence = "home" | "leaving" | "away" | "unknown";
type AutomationMode = "monitor" | "shadow" | "auto";
type HvacSeason = "heat" | "cool";
type PowerEstimate = "likely_on" | "likely_off" | "unknown";
type CommandResult = "prepared" | "issuing" | "api_accepted" |
  "failed_definite" | "outcome_unknown" | "cancelled";

interface PresenceEvidence {
  eventId: string;
  installEpoch: string;
  sequence: number;
  presence: Presence;
  source: "geofence" | "fresh_location" | "manual";
  observedAt: string;         // UTC RFC3339; device-reported
  observationAgeMs: number;   // 送信時点での観測の経過時間
  receivedAt: string;         // server-generated
  permissionsHealthy: boolean;
}

interface SensorReading {
  id: string;
  fetchedAt: string;
  providerEventAt: string | null;
  measuredAt: string | null;  // 出所が測定時刻と保証しないならnull
  temperatureC: number;
  relativeHumidityPct: number;
  batteryPct: number | null;
  quality: "provider_timestamp" | "timestamp_unknown" | "invalid";
}

interface AcKnowledge {
  lastCommand: DesiredAcState | null;
  lastCommandAt: string | null;
  lastCommandResult: CommandResult | null;
  estimatedPower: PowerEstimate;
  estimateEvidence: string[];
  actualPower: "unknown";  // 現在の観測構成の明示的な限界
}

interface DesiredAcState {
  power: "on" | "off";
  mode: HvacSeason;
  setpointC: number;
  fan: "auto";
}
```

モードは `monitor`=観測のみ、`shadow`=判断するが指示しない、`auto`=条件付きで実行。これに別の `pausedUntil` と `actuationArmed` を持つ。`OFF` と「自動調整の停止」は異なる操作として UI に出す。

## 6. 端末在宅判定と就寝中の継続

### 6.1 Geofence

暫定の初期値は内側150m、外側300m。在宅候補は内側への進入・滞在、外出候補は外側からの離脱で判定する。中間帯は直前の状態を維持する。数値は GPS の精度を保証しない。実機と住宅周辺で調整する。[A1]

- 内側の滞在5分、または新しい位置と必要な精度条件で `home`。
- 外側離脱イベントで即 `leaving` とし、自動操作の許可を止める。10分継続で `away`。
- 60分は不在の別状態ではなく、`away_episode.startedAt` から計算する通知期限。
- アプリ起動・再起動後は新しい位置を取得して登録と整合。Android 再起動、アプリ更新、権限復旧時の再登録を実装する。
- **帰宅後に静止していても証拠を更新する経路を必須にする。** 暫定15分 periodic WorkManager と foreground/onResume から、best-effort の `getCurrentLocation` → 観測 age/精度検査 → 端末内の距離判定 → `fresh_location` の保存・同期を行う。OS が実行/測位を許した回だけ更新し、null/timeoutでは heartbeat のみ。位置の最長 age は暫定2分、精度は半径との関係で判定し、曖昧なら現在の在宅を更新しない。
- Wi-Fi SSID/BSSID 判定は v1 の必須条件にしない。権限、OS 差分、Wi-Fi 圏内でも本人がいない問題がある。追加する場合も補助証拠扱い。
- Geofence receiver はイベントの保存だけを短時間で行い、ネットワーク送信は WorkManager に渡す。離脱/外出/明示権限喪失等は、durable 保存後に one-time **expedited sync** を試みる。quota不足は通常 work へ落とし、periodic は未配送の再確認にも使う。位置イベント受信・outbox commit・server apply の時刻を区別する。常時 GPS サービスは作らない。

### 6.2 通信と在宅証拠を分離

`lastDeviceContactAt` と `lastPresenceEvidenceAt` を分ける。「15分前にアプリが起きた」は「15分前に自宅にいた」ではない。位置取得失敗時に古い HOME を新しい観測として再送しない。

通常の自動操作許可は、直近の有効な在宅証拠から **暫定120分**。これは端末実測で調整する設計値であり、位置の真実を保証する時間ではない。`away`、`leaving`、明示的な権限不備/`unknown` を受信したら即失効。通信途絶だけで不在と断定せず、期限後は `unknown` として新たな自動指示を止める。

### 6.3 就寝用の在宅許可延長

短い有効期限だけにすると Doze で夜間制御が止まる。[A3][A4] そのため「就寝中の位置更新の遅れを許容」を初回設定に用意する。**一度の明示選択で以後の毎晩の操作は不要**。設定初期画面で目的と残る限界を説明する。今回の事前承認に基づき、実装エージェントが端末 UI でこの推奨設定を選択してよい。選択と設定値を引き渡し記録に残し、アプリからいつでも変更できるようにする。

1. 就寝時間帯の開始時、または **その就寝 window 内で最初の適格な新しい snapshot が届いたとき**に、30分以内の有効な HOME 証拠と、同じ新しい端末報告内の権限正常・送信待ち整合情報が揃っていれば `sleepPresenceLease` を発行。00:00を逃して00:03に fresh HOME が来ても発行できる。
2. 期限はその夜の起床予定+60分、発行時から最大12時間。終了時刻は Asia/Tokyo の日跨ぎを正しく扱う。
3. 新たな離脱・外出・明示 UNKNOWN・権限喪失・自動停止を受信したら即無効。
4. 当夜の `nightId` と在宅 episode をキーに重複発行を防ぐ。catch-upでも期限は元の起床予定+60分に固定し、毎回 now+12時間へ動かさない。単なる heartbeat、AI の希望、起床予定を過ぎた後の古い証拠では発行しない。翌晩は新しい証拠が必要。
5. 「今から寝る」から同じ有界の session を作る任意の導線も用意。これは時刻だけでは在宅を確定しない。
6. 夜中に外出して帰宅した場合は、失効後の新しい HOME 証拠で新しい在宅 episode を作り、同じ起床期限まで再発行してよい。明示 pause は在宅復帰で解除しない。resume が別途反映され、失効より新しい在宅証拠もある場合だけ再び許可する。

**観測した在宅状態と自動操作の許可を別表示**にする。例: 「就寝中の自動調整は7:30まで有効 / 最後の在宅確認23:10」。無通信で離脱した場合やスマホを置いて外出した場合を完全には解決できない。この限界は設計・QA記録に残す。

### 6.4 遅延・順序逆転・再インストール

- インストール単位の `installEpoch` と永続単調増加 `sequence`。イベントを作る時点で採番し、HTTP retry は同じ `eventId` を使う。
- Room に保存してから送信。サーバーは重複・順序逆転を記録して無害化する。
- 復帰時には最新の観測 snapshot を先に適用し、過去の履歴は記録専用。古い HOME→AWAY→HOME を順に副作用付きで再生しない。
- 古い HOME は履歴として保存しても、現在の自動起動を許可する根拠にしない。送信時の観測 age、サーバー受信時刻、端末内の monotonic elapsed time を使って期限判定する。端末時計の大幅変更を QA する。
- 新しい epoch の登録は現在の Bearer と登録 API で明示的に更新。旧 epoch からの後着イベントは現在状態を変更できない。

## 7. 温湿度・外気データ収集

### 7.1 SwitchBot

- 起動時に固定の対象デバイス ID と機種、Hub、API 対応を確認する。列挙は setup/doctor 時だけ。毎分全デバイス一覧を取り直さない。
- 1分 Cron で対象センサーの status を取得する。認証は公式例に沿った `HMAC-SHA256(secret, token + t + nonce)` の Base64 と適切なヘッダー。本文説明とコード例に表現差がある箇所は公式 JS 例と実疎通を根拠にする。[S1]
- HTTP status と SwitchBot の JSON `statusCode` の両方を検査。API エラーを温度0℃に変換しない。
- IRは `POST /v1.1/devices/{固定IR_ID}/commands`。暖房/冷房の `setAll` は `{temperature},{mode},{fan},{power}`、このv1の対応は heat=5 / cool=2 / fan auto=1 / power=on。例 `22,5,1,on`。停止は `commandType:command`, `command:turnOff`, `parameter:default` を対象実機で確認して使う。[S3] `adjust`という独立した非起動命令がある前提にしない。
- `fetchedAt` を必ず保存。真正な測定時刻がないとき `measuredAt=null`。Webhook を使う拡張でも送信時刻と実測時刻を区別する。
- 同じ値が続くことは、正常な安定・センサー丸め・キャッシュ・停止のいずれでも起こり得る。同値だけでセンサー故障とも、新しい測定とも断定しない。
- 実機で温度計を移動する等の検証により API の応答遅延を測り、`sensorLatencyProfile` を記録する。取得成功から5分などの freshness gate は通信鮮度の検査にすぎず、測定鮮度の証明にはならない。
- 失敗時は次の通常 tick で再試行。短周期の無限 retry はしない。日次呼出し数は全アプリ共通の制限があり得るため、余裕を残す。

`timestamp_unknown` は通常の Meter で起こるため、それだけでは invalid にしない。有限値/機器の測定範囲内、API取得が許容時間内、明示的な機器/Hub offlineがない、P0/D11/D12でクラウドの更新挙動を確認した、という条件下で **クラウド値をbest effortで利用する運用仮定**を採用する。切断後も同じキャッシュが返り、追加情報でも判別できなければ、その残余制約を runbook に明記して指示頻度・再設定回数を抑える。測定鮮度を保証したことにはしない。既知のoffline/不正値/取得期限切れは自動指示を禁止する。

### 7.2 外気

Open-Meteo の `temperature_2m`, `relative_humidity_2m` と短時間の気温予報を取得。必要なら日射量を追加。概略座標、`timezone=UTC`、単位を明示し、取得時刻とデータ時刻を両方保存する。15分に1回更新し、予報は同じ取得にまとめて余分な呼出しを避ける。[W1]

外気温が快適範囲だからといって室内も自然にそこへ向かうとは限らない。閉め切った部屋の日射・機器発熱・断熱がある。外気は説明変数であり、室内センサーを置き換えない。

気象データが60分以上古い等の場合は予測機能を縮退し、観測室温に基づく制御を継続できるようにする。取得できない外気値を0で埋めない。アプリの情報画面に Open-Meteo とデータライセンスの帰属を表示。[W1][W2]

## 8. 省エネ・就寝制御の詳細

### 8.1 判断の順序

1. 自動調整の有効化、在宅許可、データ品質、機器能力、停止設定を確認。
2. 当該時間帯の本人の許容温度帯と、予測の信頼度を読む。
3. `hold / off / set` の候補を決定論的に作る。
4. 候補の中で、快適帯逸脱を減らし、次に推定負荷・頻繁な切替を抑える。
5. AI の選択を実行直前に再検証し、現在の状態に合う場合だけ送信。

「停止時間を最大にする」だけを目的にしない。実測電力がない間の指標は、許容帯の逸脱分数・積算逸脱、指示上の運転時間、指示回数、外気との差、ユーザーフィードバック。**指示上の運転時間を実稼働時間・消費 kWh と表示しない。**

### 8.2 暫定初期値

以下は実装を止めず動かすための調整可能な初期値。医学的な適温でも、本人に検証済みの値でもない。季節モードは固定で選び、自動の冷房↔暖房切替を v1 に入れない。既存設定・本人の指定が見つかる場合はそちらを優先。

| 項目 | 初期案 |
|---|---|
| 暖房・日中許容帯 | 20–24℃ |
| 暖房・就寝許容帯 | 20–23℃ |
| 冷房・日中許容帯 | 25–28℃ |
| 冷房・就寝許容帯 | 25–27℃ |
| 就寝時間 | 00:00–08:00、端末設定で変更可 |
| 湿度の参考帯 | 35–65%。空調で独立制御できるとは扱わない |
| ヒステリシス | 0.5℃ |
| 通常の閾値継続 | 5分。サンプル数ではなく経過時間で判定 |
| 変化検知 | 直近10分の傾き/予測が帯逸脱を示す場合。窓が不足すれば実行しない |
| 通常の再判断 cooldown | 10分 |
| 電源切替の最小間隔 | 暫定20分。機器条件が厳しければそちらに合わせる |
| 温度設定変更の間隔 | 暫定10分 |
| 1回の設定変更量 | 最大1℃、定期/手動確認で調整 |
| 初回の所望設定温度 | 暖房22℃ / 冷房27℃をseedにし、検証済み機器の範囲・刻みへ補正 |
| 設定温度の上下限 | 対象機器で検証した範囲と、本人の許可範囲の共通部分 |
| OpenAI/Workers AI 1日の呼出し上限 | 合計100 decision cycles、attempt数と token 量は別カウンター |
| 外気更新 | 15分 |
| センサー API 成功の許容経過 | 暫定5分。ただし測定時刻不明の限界は残る |

### 8.2a 季節別の候補決定表

`L/U` は部屋の許容帯の下限/上限、`T` は室内観測値。部屋の目標温度とエアコンの設定温度は異なる。共通ゲートに落ちると候補は `hold` だけ。`set` は常に電源 ON の可能性がある操作として扱う。

| 季節/現在の状況 | 許可する方向 | 禁止する解釈 |
|---|---|---|
| heat、T<Lが継続 | 暖房 `set` と `hold` | 寒いから冷房へ切替 |
| heat、T>Uが継続 | 過剰暖房を止める `off` と `hold` | 上側逸脱を理由に暖房強化 |
| cool、T>Uが継続 | 冷房 `set` と `hold` | 暑いから暖房へ切替 |
| cool、T<Lが継続 | 過剰冷房を止める `off` と `hold` | 下側逸脱を理由に冷房強化 |
| 帯内で不快側へ接近 | §8.3の予測利用条件を満たす場合だけ必要な `set` | 帯内というだけで起動 |
| 帯内で安定 | `hold`、停止後モデルの条件を満たせば節電 `off` | ON中の温度安定を停止後の安定と同一視 |

初回 `set` は seed、最近の有効な所望ON設定がある場合はその設定から開始。効果を再観測した別判断で必要が続く場合だけ heat +1℃ / cool −1℃を候補にする。応答が不明なまま連続して設定を強化せず、1時間2回まで等の共通上限で止める。帯内で根拠なく温度を緩める `setAll(on)` も、純正リモコンOFF後に不要な再起動を起こすため禁止。弱める変更も、その時点で冷暖房の継続が必要な根拠がある場合だけ。

`off` を二つに分ける。**過剰な冷暖房の停止**（heatの上側/coolの下側逸脱）は、有効データ・dwell・指示間隔が満たされれば停止後モデルなしで許可。**帯内で節電するための停止**は、確認された停止区間で評価したモデルがあり、保守的な予測区間が今後30分以上許容帯に収まる場合に許可する。未較正の就寝中は後者を使わず `hold`。日中のOFF応答試験は明示的なQA/学習操作として1日1回等に制限し、未確認OFFを真値にしない。高度モデルのデータ待ちでも基本制御の実装・引き渡しは完了できる。

操作間隔は観測できた自システムの**指示**に対する制限。直前の所望電源からon/offが変わる場合に20分、同じ所望ONの再設定/温度変更には10分を適用し、それぞれ最終指示から計る。純正リモコンを含む実際のコンプレッサーの起動間隔まで保証するものではない。本人の明示OFFは自動制御の節電cooldownを待たずに要求できるが、共通送信予約は通す。

### 8.3 予測を段階的に有効化

**段階A: 初日から動く短時間予測。** 直近15–30分の有効データからロバストな傾きを推定し、15/30分先を計算する。持続値 baseline と比較。欠測、API の丸め、外れ値、直前の指示を扱う。飽和せず無限に直線外挿しない。

**段階B: データから較正。** 室温、外気、時刻、直前の指示等を特徴量とする小さな回帰で、時系列順の held-out データによる誤差を記録する。まず30分先から評価。十分な履歴と予測精度が得られるまで60/120分予測を実際の先回り制御に使わない。初期昇格案: 3夜以上かつ30分 horizon の評価30点以上、MAE が持続値 baseline より改善、誤差90パーセンタイルが0.7℃以内。データ間の重複による過大評価を避ける。数値は ADR で調整可。

**段階C: 停止後の応答学習。** 純正リモコンでの操作が見えないため、未知の期間を OFF の正解ラベルにして RC 熱モデルを学習しない。停止を本人/実機 QA で確認した区間と、その後の温度履歴がある場合だけ自然変化の参考にする。`dTin/dt=k(Tout−Tin)+q` はモデル候補であり、未同定の係数から「あと95分快適」と断定しない。

予測は `status=insufficient | heuristic | calibrated` と種類 `trend_continuation | off_response` を必ず返す。`calibrated` だけ経験的誤差幅を返し、未較正の誤差幅は null。観測が少ないのに誤差0や成功確率を生成しない。

| 予測状態 | 操作での利用 |
|---|---|
| insufficient | 観測した帯逸脱への対応だけ。予測起動/節電停止はしない |
| heuristic | 20分以上の窓・80%以上の有効取得・不快側への傾きが5分継続、現在値が不快側境界から0.3℃以内、15分先に境界逸脱という条件を全て満たす場合だけ先回り `set` を許可。数値は暫定値として固定fixtureで検証。節電OFFの根拠にしない |
| calibrated/trend_continuation | 較正済みhorizonの不確かさを使った先回り `set`。現時点の傾向の予測であり、OFF後の応答には流用しない |
| calibrated/off_response | 確認されたOFF区間で評価済みの場合だけ、§8.2aの節電OFFに使える |

たとえば初日の暖房で下限20℃、現在20.2℃、十分な窓で下降が継続し15分先19.7℃なら heuristic の限定条件に合うかをコードで評価する。`confidence=high` をLLMが返したから条件を省略しない。同じ設定の再送にもこの表を適用する。

予測評価では、発行時点の入力・当時取得できた天気予報・command世代・controlRevision・horizon・予測種類を保存する。予測後から評価時刻までに空調指示や手動操作報告があれば `intervened` として別集計し、介入なしのMAE/昇格判定に混ぜない。未来に実測された外気を過去時点の入力へ混入しない。純正リモコンの未観測介入は依然検出できない限界として残す。

### 8.4 既知の実状態がなくても成立する判断

`estimatedPower` は補助情報にとどめる。室温の変化だけで実 ON/OFF を確定しない。起動・設定変更候補は「所望の暖房/冷房設定を送る」として扱う。

一度 `set(on, 23℃)` を送った後に純正リモコンで切られていても、室温の悪化や§8.3の利用可能な逸脱予測を再確認したなら、cooldown 後に同じ所望状態を再送してよい。**同じ値だから永久に送信不要という dedup は禁止。** 通信 retry の重複排除と、将来の別判断としての再設定を区別する。再設定は10分以上間隔、暫定1時間2回まで等の上限を持ち、効果が見えない場合は追加連打を止めて履歴に記録する。

湿度が高いことだけを理由に暖房/冷房を反転しない。除湿能力は機種ごとに別で、v1 は固定 heat/cool + auto fan に限定する。加湿機能のないエアコンに低湿度解消を要求しない。

湿度イベントは、参考帯の逸脱が15分継続、または10分で10 percentage points以上の変化を初期条件にする。同じepisodeの再発火は30分抑止。温度条件が操作を必要としなければ候補はholdでよく、湿度と理由を履歴に残す。新しいpush通知を湿度のたびに増やさない。v1の機器能力で湿度を一定に維持できるとは約束しない。

### 8.5 ルール制御

OpenAI と Workers AI が使えない場合も、データ・在宅・停止条件が有効なら、同じ許可候補から選ぶ。

- §8.2aの季節別で必要な側の帯逸脱、または§8.3の許可条件を満たす予測: 許可された `set`。
- §8.2aの過剰冷暖房の停止、または同節の停止後モデル条件を満たす節電停止: `off` 候補。候補生成は同じ `CandidateBuilder` に集約する。
- データが不十分、最近操作した、推定が矛盾: `hold`。
- 外出・明示停止・センサー取得障害: 新しい自動指示なし。最後の実機設定はそのまま。

汎用の「最後に安全温度へ強制変更」は設けない。センサーも実状態も不明な状況で追加操作をする根拠がない。

## 9. AI プロバイダー契約

AI に URL、API キー、任意の device ID や生の SwitchBot command を渡さない。ソフトウェアが既に作った少数の候補から選ばせる。数値計算、温度予測、時刻判定、在宅許可はコード側。

```ts
interface DecisionProvider {
  decide(context: DecisionContext, signal: AbortSignal): Promise<Decision>;
}
interface Decision {
  candidateId: string;  // このcontextで提供されたenumのみ
  reasonCode: "comfort_risk" | "energy_opportunity" |
    "stable" | "insufficient_data";
  reasonJa: string;     // 短い説明。内部の思考過程は求めない
}
```

入力: trigger、データ鮮度、過去2時間程度の5分集計、現在値、外気と短期予報、在宅許可の期限、就寝/日中設定、最後の指示と結果、短期予測と誤差、操作制限、候補。数千 token の上限を設け、全 DB・画像・会話履歴を送らない。

OpenAI: Responses API、JSON Schema、`additionalProperties:false`、`store:false`、外部ツールなし。拒否・incomplete・不正値は次のプロバイダーへ。モデルは `OPENAI_MODEL` で設定。動作確認用候補は公開文書で確認できた `gpt-6.1-sol`、低い reasoning effort から評価する。[O2][O4] **開発に使う Codex high 指定を、この常時推論の high 指定と混同しない。**

Workers AI: `WORKERS_AI_MODEL` と binding `AI` を設定。実装時の catalog と呼出しで利用可能な廉価なモデルを固定し、JSON schema または JSON parse + 同じ validator で検証。[C7] 利用できない旧モデル ID を例からそのままコピーしない。

暫定 timeout: OpenAI 20秒、Workers AI 10秒、同一 decision cycle 全体40秒。出力 token の上限は推論 token を含めて試験し、途中終了を成功扱いしない。SDK の暗黙 retry と自前 retry を重複させない。API の残高切れ・認証エラーは即 fallback し、短時間に繰り返さない circuit breaker を持つ。復旧 probe は疎に実行し、失敗を操作の再送に結びつけない。

プロバイダーが決めた在宅や confidence で制限を緩めるコードを作らない。理由文は UI の参考説明であり実行権限を持たない。

## 10. DO のスケジューラと競合処理

### 10.1 Cron 一本

`* * * * *` の async scheduled handler は固定 Home DO の `tick(controller.scheduledTime)` を **await して終了する**。[C10] detached promise にしない。Cron の UTC と、生活スケジュールの Asia/Tokyo を区別する。

1. `tick_id = floor(scheduledTime / 60000)` で短い transaction により claim。
2. 期限切れ job/lease と送信不明状態を整合。
3. 期限に達した温湿度・気象取得を実行し、正常/欠測を保存。
4. 最新状態をもとに外出通知、30分 review、異常イベントを作る。
5. inference lease が空なら現在有効な理由を一つの cycle にまとめて実行。
6. 必要な指示を記録して送信し、結果を保存。
7. 小分けの retention/aggregation を実行。

tick/job の `claimed/running/completed/failed` と最終更新を永続化。未完了tickがあっても後続tickは現在必要な処理から回復し、過去のIR指示を再実行しない。気象、通知、retentionには個別のerror boundaryとretry期限を持たせる。FCM/OAuth障害や集計エラーで健康な室内制御を毎分中断しない。一方、指示を記録する核心DB/予約の失敗では実機へ送信しない。

30分 review は `review_slot=floor(now/1800000)`。イベントが定時直前に実行されれば同じ cycle に理由を併合する。10分以内の既存判断が現在も有効なら slot を `coalesced` と記録する。止まっていた間の48回を復帰後に連続推論しない。現在の状態について1回だけ評価する。

在宅許可がなければ通常の推論はスキップし、その理由を記録。観測・外出通知は継続。HTTP の「今すぐ評価」は durable に enqueue し202を返し、次の tick で処理してよい。長い AI 処理を、単なる HTTP response 後の実行が永続保証される前提で放置しない。

### 10.2 lease と revision

- `collectionLease` と `inferenceLease` は役割を分けて永続化。
- lease は `ownerRunId`, `expiresAt`, `fencingGeneration` を持つ。古い処理の結果が後着しても新しい run の指示を上書きできない。
- `controlRevision` は在宅許可、pause、設定、手動指示等で更新する。**毎分の温度収集では増やさない。**
- 推論開始時に `controlRevision`, 設定版、sensor id/time、lease generation を記録する。
- 実行直前に revision、一時停止、現在の在宅許可、最新センサーの取得状況、現在の候補、温度の大きな変化、cooldown を再検証する。
- 外部呼出しを transaction や長い `blockConcurrencyWhile` の中で待たない。操作を許可するための永続状態を短時間で更新し、外部 I/O はその外で行う。[C1][C2]

### 10.2a すべての操作に共通の送信予約

推論leaseとは別に、手動と自動の **全コマンド共通**の `activeCommandId`, `commandGeneration`, `commandLeaseUntil` を持つ。実行直前の短い transaction で空きを確認し、指示行をissuingにして予約する。空調書込みは一度に1件だけdispatchする。

予約中の別の手動指示は、未送信のまま409 `command_busy` と短い再確認案内を返す。UIは送信完了と表示せず、元の短い有効期限内で最大1回再確認/再試行できる。新しいキュー基盤は不要。pause・presence更新は送信予約にブロックされず直ちに処理し、未dispatchの自動判断を無効にする。

結果は常に自分のcommand行へ保存し、最新指示の要約/cooldownの更新は該当generationだけに許可する。古い完了が後のOFFをONで上書きしない。予約の期限切れはoutcome_unknown化して送信不明のcooldownを適用する。タイムアウトした外部指示が遅れて実行される可能性までは排除できず、ローカルの直列化を物理的exactly-onceと呼ばない。

### 10.2b I/Oの期限

| 処理 | 暫定期限 / timeout後 |
|---|---|
| SwitchBot status | 5秒 / 欠測を記録、次tickへ |
| Open-Meteo | 5秒 / 外気予測を縮退 |
| GatewayのIR送信 | 6秒 / 副作用が到達したか不明ならoutcome_unknown |
| 手動コマンドの公開API | 8秒程度で結果/不明レコードを返す。通信自体の断はGETで照会 |
| FCMのOAuth / send | 各5秒 / 通知jobだけ失敗、backoffとTTL |
| collectionLease | 15秒 / generationで遅い結果を現在値へ反映させない |
| inferenceLease | 90秒 / 40秒以内の判断処理に余裕を持たせる |
| commandLease | 15秒 / 古いissuingをunknown化。自動の再判断は少なくとも10分保留 |

fetch等が対応する AbortSignal とdeadlineを用いる。bindingが実処理をabortできない場合も、期限後の結果を無効化する generation 検査を必須にする。timeoutは外部処理取消の証明ではない。取得の結果も、古いgenerationや古いminute slotが最新観測を巻き戻さないようにする。

### 10.3 指示の実行と不明な結果

```mermaid
stateDiagram-v2
  [*] --> prepared
  prepared --> cancelled: 条件が変わった
  prepared --> issuing: 再検証と永続化
  issuing --> api_accepted: API成功
  issuing --> failed_definite: 明確な拒否
  issuing --> outcome_unknown: timeoutまたは再起動
  api_accepted --> [*]
  failed_definite --> [*]
  outcome_unknown --> [*]
  cancelled --> [*]
```

`commandId` を DO で先に確定し、`issuing` が永続化された後に Gateway へ送る。Gateway の副作用呼出しには自動再送を実装しない。外部 API 送信と DO commit は原子的にできないため、`issuing` のままプロセスが終了したら `outcome_unknown`。同じ commandId の再要求では送らず保存済みの状況を返す。

`api_accepted` は実機の運転確認を意味しない。実際に届いたか不明な旧コマンドを blindly retry しない。後の新しい観測・判断で、別 commandId として bounded reassertion することは許可する。toggle は使わず、絶対的な OFF と温度・モード指定を実機で検証する。

API 呼出し直前にも外出を受信する可能性は残る。再検証後にすでに送出した電波は取り消せない。送信中の状態を記録し、外出イベントを受信済みなのに古い判断を新規 dispatch する競合をテストで排除する。外出後に埋め合わせの自動 OFF を送る仕様へ勝手に変更しない。

### 10.4 手動操作

アプリからの手動指示も共通 Executor を通り、HTTP retry 用の idempotency key と履歴を持つ。純正リモコン操作は検出した前提にしない。

idempotency keyのscopeは登録epoch＋endpoint/action。canonical payloadのhashと紐付け、同key同payloadは元のレコードを返し再送しない。同key異payloadは409。手動intentは作成から暫定30秒で失効し、送信前に期限を再検証する。**受付済みレコードの照会を新規intentの期限検査より先に行い、30秒経過後も元の結果を返す。** 端末clockの差はstatusで得たserver時刻との差と経過時間で補正し、古いoutbox命令の時刻を受信nowで再生成しない。未送信でbusyの場合は指示受付済みと記録しない。送信済み/結果不明なら同じcommandをretryで再配信しない。

- 「OFF」: 明示的停止指示を送る。自動調整が有効なら後で再開し得るという説明を置く。
- 「自動調整を一時停止」: pause と revision を更新し、新しい自動操作を止める。勝手に電源を切る操作にはしない。
- 不在時も本人の明示 OFF は許可。位置ゲートをすべての手動操作へ機械的に適用して通知から停止できなくしない。
- 手動 ON/設定変更は v1 の UI では在宅許可がある場合を基本とし、帰宅前起動の機能にしない。

## 11. API 契約

全 private API は `/v1/`、HTTPS、`Authorization: Bearer ...`。JSON は UTC RFC3339/℃/%、`null` と欠測を区別。アプリ表示だけ Asia/Tokyo。入力上限、`additionalProperties`、enum、数値の有限性をチェック。

| Method / Path | 内容 |
|---|---|
| `GET /healthz` | 公開なら定数の liveness のみ。室内・機器情報は返さない |
| `GET /v1/status` | 現在観測、鮮度、在宅と許可、最後の指示、依存サービスの状態 |
| `GET /v1/series?from=&to=&resolution=` | 時系列。期間・点数上限と min/max/avg/count/gap |
| `GET /v1/events?cursor=&limit=` | 判断、指示、通知のページング |
| `GET /v1/settings` | 設定と version |
| `PUT /v1/settings` | `expectedVersion` 付き更新。競合は409 |
| `POST /v1/device/register` | 単一端末 epoch と通知宛先の登録/更新 |
| `POST /v1/presence/sync` | 最新 snapshot と未送信履歴。最大件数を制限 |
| `POST /v1/control/session` | 明示 pause、resume、就寝 session、mode 変更 |
| `POST /v1/commands` | 許可された手動の絶対設定/停止。idempotency key 必須 |
| `GET /v1/commands/{commandId}` | 応答が失われた場合の保存済み結果照会。副作用なし |
| `POST /v1/evaluate` | 追加判断の enqueue。レート制限あり |
| `POST /v1/notifications/test` | 登録された本人端末へ診断通知 |
| `POST /v1/feedback` | 任意の暑かった/快適/寒かった、時刻、メモ |
| `GET /v1/export` | 期間指定 CSV/JSON。上限・ページングまたは streaming |

`presence/sync` は現在 snapshot の適用と古い履歴の保存を区別する。`expectedVersion` で設定の無言の上書きを防ぐ。手動commandsは有界に処理し、200の保存済み結果でも `api_accepted` と `outcome_unknown` を明示する。202は`evaluate`等の明示された非同期jobに限定。コマンド応答が失われた場合は同key同payloadの再要求または結果GETで解決し、別keyを作って再送しない。400入力、401認証、409競合、429上限、503依存停止等の `code`, `messageJa`, `retryable`, `requestId` を統一する。

例:

```json
{
  "requestId": "req_example",
  "commandId": "cmd_example",
  "result": "api_accepted",
  "messageJa": "暖房23℃の指示を送信しました。実際の運転状態は確認できません。"
}
```

Gateway の内部 API は `getConfiguredMeterStatus()` と `sendConfiguredAcState(commandId, desiredState)` 程度。外部から任意 deviceId/path/URL を受け取る SwitchBot proxy を作らない。

## 12. データモデルと保存期間

SQL migrations を番号付きで管理。DO namespace/class の lifecycle 設定（`cf` の export/storage 宣言、Wrangler を使う場合の DO migration）と、アプリ内部テーブル migration を区別する。重要更新は transaction。時間・対象 ID に index を置く。[C13]

| テーブル | 主な列・制約 |
|---|---|
| `schema_migrations` | version PK, applied_at |
| `settings` | singleton PK, version, json, updated_at |
| `runtime_state` | singleton PK, control_revision, presence_json, lease_json, active_command_id, command_generation, command_lease_until, pause_until, mode, last_tick |
| `measurements` | id PK, minute_slot UNIQUE, fetched_at, provider_event_at NULL, measured_at NULL, temperature_c, rh_pct, battery_pct, quality |
| `weather` | bucket/time PK, fetched_at, source_time, current_json, forecast_json |
| `presence_events` | event_id PK, epoch, seq, source, observed_at, received_at, state, applied; UNIQUE(epoch,seq) |
| `jobs` | job_id PK, dedup_key UNIQUE, type, status, lease_owner, lease_until, generation, payload, result |
| `decisions` | id PK, triggers, revision, input_snapshot, candidate_id, provider, model, reason_code, explanation, usage_json, result |
| `commands` | id PK, scoped_idempotency_key UNIQUE, payload_hash, intent_expires_at, generation, decision_id NULL, source, desired_json, status, prepared_at, dispatched_at, completed_at, error_code |
| `notifications` | id PK, episode_id, kind, status, attempts, next_attempt_at, expires_at, sent_at, ack_at; UNIQUE(episode_id,kind) |
| `push_registration` | singleton PK, provider, destination_type, destination_id, updated_at |
| `feedback` | id PK, night_date, rating, observed_at, optional_note |
| `aggregates_15m` / `aggregates_1h` | bucket PK, count, expected_count, min/max/avg, quality_counts |
| `forecasts` | id PK, issued_at, due_at, horizon, kind, status, input_snapshot, command_generation, control_revision, prediction, interval_json NULL, intervened, evaluated_at NULL |
| `forecast_metrics` | horizon, kind, window, intervention_class, sample_count, baseline_mae, model_mae, error_quantiles, calibration_version |

JSON の中へ全時系列を積み上げない。singleton の小さい状態と append-only の記録を分離。最小の有界 SELECT だけで直近判断を作る。

暫定保持: 1分データ90日、15分集計1年、1時間集計3年、判断・指示1年、詳細診断7日。個人の長期保存は export。1センサー毎分なら1年525,600点という件数は扱えるが、保存容量・index・読み取り課金を実測する。毎 tick の全件走査をしない。[C5]

CSV/JSON export の再読込検証を用意。予測モデルと設定を含むバックアップ形式を版管理。復元時に過去 job や `issuing` 指示を自動再生せず、`shadow` へ戻して新しい在宅・センサー状況を確認してから動作させる。

## 13. Android の実装詳細

### 13.1 アプリ基盤

- 仮 minSdk 26。実端末の Android バージョンを P0 で確認し、compile/target SDK、AGP、Kotlin、Compose、GMS、Firebase を stable の互換組合せで固定する。gradle wrapper/version catalog/lockfile をコミットする。
- 1 app module 内の package 分離から始める。`ui`, `data`, `presence`, `notifications`, `sync`。画面から SwitchBot/OpenAI を直接呼ばない。
- background location は最初から一括強要せず、正確な位置→背景アクセスの OS フローに従って取得。approximate しか使えなければ細かい Geofence 在宅許可を有効にしない。[A2]
- 位置・通知の権限拒否時にも観測/グラフは使える。初回設定の未完了項目と自動調整を止めている理由を表示する。
- `getLastLocation()` の任意に古い値で HOME を更新しない。fresh location は best effort、null/timeout を通常の失敗として扱う。[A8]
- WorkManager は fresh位置のbest-effort再確認、presence outbox の配送と復旧確認に使う。15分 periodic は補助であり、クラウド収集・30分推論のスケジューラにはしない。重要な許可取消イベントはone-time expedited配送を試みる。
- Geofencing の PendingIntent と通知の PendingIntent は別設計。対象 receiver/component を明示し、必要なケース以外は immutable。receiver/service の export を最小にする。
- 初回 unlock 前の Direct Boot は v1 対象外。起動・解除後に状態/秘密値・Geofence を再整合する。

### 13.2 端末内の秘密値

Android Keystore は鍵を格納する。Bearer 文字列は Keystore の AES-GCM 鍵で暗号化し、アプリ専用のバックアップ対象外ストレージへ置く。バックグラウンド動作を要する鍵に、毎回の生体認証を要求しない。[A5]

自宅位置・認証ファイル・device epoch・FID・outbox はクラウドバックアップ/端末移行から除外するか noBackup の領域に置く。`allowBackup=false` の一項目だけで全経路を保証したつもりにしない。[A6] 復元・再インストール時は再設定として扱い、復号失敗でクラッシュしない。

APK に入るのは接続処理と設定 UI。SwitchBot/OpenAI/FCM 送信秘密鍵を埋め込まない。個人用 Bearer もソースに固定せず、初回端末設定で投入する。短い入力欄に token を表示しない/clipboard を不用意に残さない。

### 13.3 オフライン動作

グラフは cache と「最終更新」を表示。在宅イベントは durable outbox。空調の手動 ON/OFF/設定変更は **無期限のオフライン配送キューへ入れない**。通信不可なら「送信できませんでした」と表示し、数時間後のネット復帰で古い命令を勝手に実行しない。

ネット復旧時は最新 status と settings を先に取得し、古い画面状態で操作しない。expired session、revoked token、再インストール後の古い FID を自動修復できる範囲で修復する。

pause/resume/mode/settingsもサーバーの反映結果とrevisionを受けて初めてUIを確定する。端末だけofflineのときに「自動調整を停止済み」と楽観表示しない。「停止要求を送信できません」または「反映結果を確認できません」と、最後に確認できたserver状態を表示。resume/mode=autoを古いqueueから再生しない。設定操作の再試行は同じrequestId、短い期限、反映の照会で扱う。

## 14. 通知の具体仕様

### 14.1 外出1時間

`awayEpisodeId` ごとに1回。基準は有効な外側離脱の観測時刻から60分（10分の不在確定の後にさらに60分ではない）。遅延が大きく観測時刻を信頼できない場合は受信時刻を保守的に採用し、その根拠を保存。通知作成・送信直前に現在も不在か、帰宅イベントがないか確認する。

実状態を取れないため、通知を次のように分ける。

| 状況 | 通知の扱い |
|---|---|
| 最後のシステム指示が ON、後の OFF 指示なし | 「エアコンを消し忘れている可能性があります」 |
| 温度傾向が運転継続を示唆するが確証なし | 根拠と不確実性を示す。確定 ON と書かない |
| 指示が OFF/履歴なしで状態不明 | 設定 `remindWhenUnknown` が ON なら「外出から1時間です。空調の消し忘れをご確認ください」 |
| 戻っている、同じ episode に送信済み | 新しい通知なし |

初期値 `remindWhenUnknown=true`。確かな実状態がないことで消し忘れチェックそのものを失わないためのリマインダーで、検知成功を装うものではない。本人は設定から OFF にできる。

通知タップは対象 episode の詳細画面を開き、最新状態を取得して「停止指示を送る」へ進む。ロック画面の古い通知を即赤外線実行するショートカットを v1 の必須にしない。通知だけで自動 OFF に変更しない。

### 14.2 FCM

確認時点の Firebase BoM 35.3.0 / Messaging 26.0.3 は stable。FID と `onRegistered()` で宛先を登録し、REST の `fid` を使う。SDK と REST の組合せを P0 で実呼出し確認する。[N1][N2][N3]

AndroidManifestで `firebase_messaging_installation_id_enabled=true` を宣言する。callback発火→認証済み登録API→実端末への表示まで確認。再インストール/データ消去後は新しいFID/epochへ切り替える。

送信は Worker の service account OAuth 2.0、HTTP v1。権限は FCM 送信に必要なものだけ。短命 access token を期限付きで cache。秘密鍵は Workers Secrets、SDK が必要なら workerd 対応の公式/枯れた実装を使う。ブラウザ向け Firebase API key だけで送信できる設計にしない。[N4]

- 普通の分析完了はアプリ内履歴だけ。外出確認・依存停止等、必要なものだけ可視通知。
- high priority を使う場合は時間に意味のある可視通知のみ。端末を無理に起こす silent heartbeat に使わない。[N5]
- TTL 暫定30分、episode による collapse/tag、受信側の notification id で重複抑制。FCM の受付成功と端末表示成功を別に検証する。
- Android 13+ の通知許可と channel 設定を確認。通知拒否で空調操作が無条件有効になることはない。
- `UNREGISTERED` は登録を失効して次の正常登録まで再送しない。payload 不正と宛先失効を区別し、一律 FID 削除にしない。
- v2 preview/EAP は完成の条件にしない。stable で要件を満たした後に adapter 内で置換できる。[N6]

## 15. UI と日本語コピーの仕様

### 15.1 作成手順

UI モックは **fable 5.2**、日本語記述は **gemini-4-neon high** に担当させる。これはユーザー指定の開発役割名であり、この文書で当該 PC の利用可能性を確認したという意味ではない。CLI/API の実際のモデル一覧で exact model/effort とアクセスを確認し、未提供のものを使ったふりをしない。環境にある正規の経路を探し、見つからない場合も機能実装・仮 UI で作業を継続し、役割未完了を追跡する。

Fable に渡すもの: R01–R22、画面状態表、端末寸法、情報優先順位、アクセシビリティ条件。成果物は主要画面と異常状態のモック画像、コンポーネント・余白・文字サイズ・色・操作導線の短い仕様。Gemini に渡すもの: モックと意味が確定した state/理由コード。成果物は `strings.xml` に対応するキー付き日本語コピー表。翻訳者に空調アルゴリズムや安全条件を変更させない。

### 15.2 画面

| 画面 | 必須情報・操作 |
|---|---|
| 初回設定 | Backend 接続・token・疎通、自宅位置、位置/通知権限、通知テスト、季節/温度帯/就寝帯、就寝中継続の説明 |
| ホーム | 室温/湿度/外気、最終取得、許容帯、在宅の根拠と期限、自動調整状態、最後の指示、停止/一時停止 |
| 推移 | 6h/24h/7d等、室温と許容帯、外気、湿度別パネル、操作マーカー、欠測 |
| 履歴 | 何を判断し、何を送ったか/見送ったか。理由コード・日本語、送信不明、通知 |
| 設定 | 季節・快適帯・睡眠帯・通知・在宅半径・自動停止・接続診断・export・ライセンス |
| 任意の朝の記録 | 暑かった/快適/寒かった。未入力でも動作を妨げない |

ホームは主要情報を一画面で追える密度にする。意味のない大きなヒーロー領域、AI を称えるコピー、紫のグラデーション、装飾だけのカードの反復、過剰な丸角や絵文字を既定にしない。既存 Android の操作慣習を使う。モックの見た目を真似るだけで、日時・欠測・長い日本語が壊れる実装にしない。

### 15.3 表示の意味

- 「運転中」ではなく「最後の指示: 暖房23℃」「運転状態: 未確認」。補助推定は明示ラベル。
- 「AIによる節約額 ¥123」等は表示しない。観測できた値と指示ベースの統計を表示。
- 「1分前に測定」ではなく「1分前に取得 / 測定時刻は不明」。詳細は必要時に読める位置へ置く。
- 温度と湿度は単位が異なる。紛らわしい同一軸に置かない。欠測を滑らかな線で補完しない。長期間表示は平均だけでなく min/max と測定件数を使う。
- 折返し、大フォント、ダークモード、スクリーンリーダー用の読み上げ要約、touch target、色に依存しない状態表示を検証。
- 推論プロバイダー名、tokens、SQL、lease などの実装詳細は診断画面へ置く。通常画面には操作判断に必要な内容だけ。

モックと実装スクリーンショットを実端末の同じサイズで比較し、Fable の仕様との差分をレビューする。意味を変えた UI の簡略化は仕様差分チェックへ戻す。

## 16. 認証・運用・コスト

### 16.1 個人用 API 認証

256bit 以上の暗号学的乱数で Bearer を作る。API の前段で検証し、未認証要求を DO に到達させない。ヘッダーの照合は適切な timing-safe 実装。トークンの平文を vars、URL query、HTTP log に載せない。

公開する endpoint と HTTP method を限定し、body/期間/点数上限・コマンド cooldown・推論回数上限を実装する。ネイティブアプリで必要ない CORS を全許可しない。秘密の漏洩を CORS で防げるとは考えない。Gateway を非公開化しても、Climate API の認証は必要。

失効は server secret 更新→端末再設定。Git 履歴/ログへ漏洩した key は削除だけで済ませずローテーションする。API key・home coords・正確な行動時刻を LLM レビュー素材へ渡さない。

### 16.2 診断と監視

`lastTickAt`, `lastSensorFetchAt`, `sensorTimestampQuality`, `lastWeatherAt`, `lastDecisionAt`, `providerHealth`, `lastCommandResult`, `lastPresenceEvidenceAt`, `pushHealth`, `dailyAttempts`, `releaseId` を認証済み status に出す。

ログには `requestId`, `runId`, `decisionId`, `commandId`, `controlRevision`, `code` と時間を保存。全 request body や Authorization をログしない。ログ数/保持期間を絞り、1分おきに重いログを吐かない。

同じ Cloudflare 内だけの watchdog では Cloudflare 全停止を通知できない。この制約を runbook に残す。アプリは再開時に最終サーバー更新からの経過を示す。外部監視サービスを v1 の完成条件に増やさない。

### 16.3 概算と上限

1センサー・30日換算の基準: sensor poll 43,200回、気象取得2,880回、定時判断最大1,440回（不在時は減る）＋イベント分。OpenAI 費用は `(input_tokens×input_rate + output_tokens×output_rate)/1e6`、推論 token を含む実 usage で計算。API grant 残高があることと、このアプリの usage がゼロであることは別。[O1][O4]

Workers/DO の CPU・wall time・SQL rows read/write・使用 bytes、Workers AI neurons を24時間運転で測る。無料を条件に CPU 上限を超える不安定な構成を採らない。SDK を小さくし、履歴を限定し、統計更新を incremental にして既存枠で収める。[C4][C5][C6]

アプリ独自に日次回数/トークン/費用の上限と provider の切替を持つ。計測できる範囲の上限であり、接続アカウント全体の絶対課金停止とは言わない。自動補充は勝手に有効化しない。Workers AI のローカル開発 binding も実際は remote inference で利用枠を消費する点に注意。[C12]

## 17. 実装順序と各段階の終了条件

### P0 — 接続環境の準備と実 API 検証

1. リポジトリ/AGENTS.md、Node/package manager、JDK/Android SDK、ADB、cf CLI、ブラウザ制御、利用可能モデルを確認。作業ブランチと `docs/progress.md` を作る。
2. `adb devices -l`、機種/Android/GMS版、本人の端末であること、USB/wireless ADB の状態を記録する。無関係な端末を操作しない。
3. 既存ログイン済み Chrome/端末から正規の方法でアカウントを確認し、Cloudflare CLI を認証。必要な API key を作成・保存。既に正しく設定されたものを無理由に消さない。
4. SwitchBot の温湿度計・Hub・IR remote を列挙して対象を特定。温湿度 GET を1回成功させる。接続サービスの UI 名は旧 Cloud Services と現行手順の違いを確認。[S4]
5. OpenAI のリンク組織・grant・対象モデルを確認し、小さな Structured Outputs 呼出しを実行。未取得時は API キー設定を進めつつ Workers AI/ルール経路で開発を継続。
6. Workers AI の現在提供される廉価候補で JSON を実呼出し。候補例 `@cf/meta/llama-3.3-70b-instruct-fp8-fast` は確認日の catalog と JSON Mode 文書で整合しているが、実装時に再確認。[C14]
7. Firebase project/Android app/FCM送信権限と stable SDK を用意し、試験端末へ通知を表示する。
8. 自宅の登録情報は、本人が既に「自宅」として保存した設定等から確認できる場合に利用する。**現在地が自宅だと勝手に推定しない。** 未確定ならその設定だけ未設定として、観測/グラフ/模擬運転/他のQAを進める。

終了条件: `docs/doctor.md` に各能力の `PASS / FAIL / BLOCKED / NOT_RUN`、使用モデル exact ID、SDK/CLI版、疎通の秘匿化済み結果。既存資源・追加資源を区別した一覧。

### P1 — 契約・純粋ロジック・設計モック

OpenAPI/DTO/fixture、PresenceReducer、制御候補、validation、Idempotency/expiry、時計抽象化を実装。Fable のモック作成と Gemini の日本語コピーを並行。独立テストで HOME/UNKNOWN、日跨ぎ、再送、fallback を先に固める。計画と設計判断に差があれば ADR を残す。

終了条件: 契約テストと主要不変条件が通り、UI モック/コピーに空・読込・offline・unknown状態がある。まだ本物の IR を自動実行しない。

### P2 — 収集・DO・Android表示

cf 構成、内部 Gateway、Cron、SQLite migration、sensor/weather collector、query API、Android 接続・home/graph/history の縦の経路を完成。偽データだけの UI から実データへ切り替える。APK のリリース署名を再利用できるよう保管し、キーを Git に入れない。

終了条件: 本物の温湿度が DO に入り、実 Android に更新時刻付きで表示。再デプロイ・端末再起動でもデータを壊さない。Gateway の公開 URL がない。

### P3 — 在宅・通知

位置権限、Geofence、永続 outbox、ordering、通常 HOME許可、就寝延長、外出 episode と60分通知、FCM登録・期限・画面遷移を完成。通知の「停止指示」導線を実装する。

終了条件: 模擬時計の境界、端末の権限変更/Doze/オフライン/復帰/再起動のQAが通る。実地の圏外移動ができなければ分離した残項目として記録する。

### P4 — 予測・AI・Shadow

短期予測、誤差記録、長期モデルの昇格ゲート、OpenAI/Workers AI/Rule provider、共通 Executor を接続。30分 slot、急変・継続閾値、同時イベント、送信不明処理を検証。まず Shadow で本物の値に対する判断と理由を記録。

終了条件: 固定の評価ケースで、プロバイダー出力が悪くても Executor の違反操作が0。故障注入で fallback が成立。低品質の予測を自動的に採用しない。

### P5 — 実機操作・統合レビュー

事前承認された範囲で対象1台の絶対 OFF、ON、設定温度、純正リモコン後の再設定を検証。連続 ON/OFF を避け、同一季節で小さな操作を行う。API の ACK だけで実機動作確認済みにしない。利用可能なカメラ/表示/その他の実証で確認できない項目はその旨を残す。

独立した複数のレビューを走らせ、仕様差分一覧を作成。指摘を実装して該当の回帰QAを行う。UI 実機スクリーンショットも比較。実機操作・依存障害・競合試験をクリアした構成を Auto に移す。既存の自動化が同じエアコンを操作していれば競合を調べ、無関係な設定を勝手に削除しない。

### P6 — 一晩・実運用の確認

一晩の就寝帯、通常充電状態と非給電/Doze条件、在宅許可の維持/失効、30分周期、指示頻度、通知の静かさ、取得遅延を記録。必要なら wireless ADB を用い、USB給電の影響を区別。[A4][A9]

少なくとも一晩の実時計の検証を要求する。実地 Geofence、実際のIR受信、夜間運転ができない事情があれば fake で完了扱いにしない。ソフトウェアの加速試験と区別する。収集期間が必要な予測学習は baseline で運用継続し、昇格条件が満たされるまで高度予測を使わない。

### P7 — リリースと運用引き渡し

main/release の整合、最終差分検査、APK/Worker version の固定、最小の変更後再QA、export/rollback確認、秘密情報スキャン、runbookと証跡一覧を完成。最終説明には、実装/配備済みのもの、現在の mode/設定、実機で通った項目、残る限界、再起動・停止・キー更新手順を記載する。

## 18. Cloudflare CLI とデプロイ規約

Cloudflare CLI `cf` を公式手順で導入し、採用版を固定する。`cf --help` と公式 reference で実在する subcommand/options を確認する。[C12][C13] この文書から記憶で未確認のコマンドを捏造しない。公式 generator で `cloudflare.config.ts` を作り、export、SQLite storage、AI binding、Service Binding、Cron、Secrets、環境の定義を入れる。

**二つの独立した環境:** `dev/staging` と `production`。名前だけではなく DO namespace、binding、Secret、actuation mode を分ける。Version URL は本番資源を参照し得るため staging の代わりにしない。[C11]

| 項目 | 開発/テスト | 本番 |
|---|---|---|
| 温湿度 | fixture または読み取り専用実API | 固定機器実API |
| 空調操作 | FakeAcPort、配信禁止 | 検証済みGatewayのみ |
| 在宅 | debug注入可能 | 実端末登録のみ |
| Cron | 明示テスト、無駄な常時起動を避ける | 1分 |
| 認証/Secret | 別値 | 本番専用 |
| UI注入/デバッグroute | debug build限定 | 含めない |

デプロイ順: 内部 Gateway → Climate Worker/DO schema → Secrets/Bindings 検査 → read-only smoke → Android 接続 → Shadow/実機 gate → Auto。ステージングから本番へのコマンド混入をテストで排除する。

本番向けの generic `/debug/tick`、任意 deviceId・任意 API URL、無認証の geofence inject を残さない。CLI script からシークレットを shell history や process argument に直接展開しない。

Rollback はコードと DB schema の互換性を考える。まず `actuationArmed=false` または pause を確実に反映してから既知のコードへ戻す。DO の破壊的 migration/namespace削除を rollback として使わない。復元後は残った `issuing` を再配信しない。

## 19. 検証マトリクス

テストは実装の行をなぞるものではなく、ユーザー要件と失敗時の振る舞いを検証する。Vitest/workerd 対応テスト、Kotlin unit、Compose UI/Android instrumented、API integration、実機 QA を分ける。

### 19.1 自動・故障注入テスト

| QA ID | ケース | 合格条件 |
|---|---|---|
| T01 | 暖房/冷房・日中/就寝、境界値、帯内/帯外 | 許可された候補とヒステリシスが一貫 |
| T02 | AI推論中に LEAVING/AWAY 到着 | 古い ON/温度変更/OFF を新規送信しない |
| T03 | AI推論中に毎分センサー更新 | 全判断が永久 stale にならず、最新値で再検証 |
| T04 | 同じCron/slotが複数回来る | 余分な推論/同じcommand配信がない |
| T05 | 閾値と30分reviewが同時 | 理由を併合、1 cycle |
| T06 | 純正OFF相当の状況で同じONが必要 | cooldown後の新しい判断として再設定可能 |
| T07 | command dispatch中のtimeout/DO restart | outcome_unknown、旧commandを自動再送しない |
| T08 | 古いlease保持者が後着 | fencingで操作・状態上書きを拒否 |
| T09 | OpenAI 401/429/timeout/refusal/incomplete | Workers AIまたはルールへ、無限retryなし |
| T10 | Workers AI無効JSON/未知candidate | validatorで棄却し共通ルールへ |
| T11 | センサー不正値・取得失敗・時刻不明 | 欠測と限界を記録、0埋め/鮮度偽装なし |
| T12 | 気象だけ古い/欠測 | 室内の有効な制御まで停止しない |
| T13 | HOME古着・seq逆転・再インストール | 現在状態や許可を古い値で更新しない |
| T14 | 深夜の日跨ぎ・端末時計変更 | 就寝帯と期限が壊れない |
| T15 | sleep lease期限・離脱・明示unknown | 正常継続と即失効を分離 |
| T16 | AWAY60分直前に帰宅 | 不要な新規通知を送らない |
| T17 | 通知dup/古い通知/失効FID | 再送嵐・古い無条件OFFなし |
| T18 | wrong Bearer、巨大body、任意deviceId | 認証/入力境界で拒否、外部操作なし |
| T19 | settingsの同時更新 | expectedVersionで失敗を明示 |
| T20 | オフラインの手動操作→復帰 | 古い命令を遅れて実行しない |
| T21 | 予測ラベル・holdout・欠測 | 推定OFFを真値にしない。誤差条件未達は縮退 |
| T22 | migration/export/restore | データ整合、復元で旧commandが走らない |
| T23 | 日次回数・token上限・provider復旧 | 予算内のfallback。収集とルールは継続可能 |
| T24 | Shadow/Pause/Monitor/staging | 絶対に自動IRを送らない |
| T25 | 自動ON送信中に手動OFF/別手動が来る | 共通予約で1 dispatch。busyを明示、古い完了で最新要約を巻き戻さない |
| T26 | 非AI fetchが未完了/遅着/切断 | deadlineで解放、generationで遅い結果を棄却 |
| T27 | 同key異payload、期限切れ手動intent | 409/期限切れ、未送信のまま終了 |
| T28 | FCM恒久障害/cleanup失敗/核心DB失敗 | 前二者は制御継続、DB失敗時は新規dispatch禁止 |
| T29 | 00:03にfresh HOME到着/夜中の帰宅 | 当夜の固定期限までcatch-up。pauseは別途維持 |
| T30 | 通信不通のpause/resume/settings | クラウド未確認を反映済み表示しない |

### 19.1a 独立した期待値を持つ制御fixture

以下はすべて在宅許可/Auto/実行可能なデータが有効で、断りのない限りdwellとcooldownを満たす。`hold`を含む一般候補をAIへ渡す場合でも、決定論的fallbackの期待値はこの表から固定する。期待値を実装関数から自動生成しない。設定の丸めは機器capabilityに従う。

| Fixture | 入力 | ルールの期待判断 / 候補の禁止条件 |
|---|---|---|
| F01 | heat、帯20–23、T=19、履歴なし | 暖房seed22℃をset。cool候補なし |
| F02 | heat、帯20–23、T=24 | off。暖房強化setなし |
| F03 | cool、帯25–27、T=28、履歴なし | 冷房seed27℃をset。heat候補なし |
| F04 | cool、帯25–27、T=24 | off。冷房強化setなし |
| F05 | heat、T=22安定、offモデル未較正、就寝 | hold。節電offを推測しない |
| F06 | cool、T=26安定、同上 | hold。不要なset(on)なし |
| F07 | heat、T=20.2、15分先19.7、heuristic全条件成立 | 先回りsetを許可。誤差確率を捏造しない |
| F08 | F07だが有効窓8分のみ | hold。insufficientで予測起動しない |
| F09 | cool、T=26.8、15分先27.3、heuristic全条件成立 | 先回りcool setを許可 |
| F10 | 帯内、確認済みoffモデルの保守区間が30分帯内 | 節電offを許可。on中のtrendモデルでは代用不可 |
| F11 | F01だがlastCommandは同じ22℃ON、20分前、介入不明 | 必要性再検証で22℃再設定を許可。永久dedupしない |
| F12 | F01だがaway/unknown/paused | holdのみ、指示なし |
| F13 | 温度帯内、湿度75%が15分継続 | 湿度event判断・履歴、必要根拠なしのset/季節反転なし |
| F14 | F01だがAPI取得が8分前 | hold。古いデータで指示しない |
| F15 | F01だが正常取得のtimestamp_unknown | 運用仮定条件を満たせばset可能。measuredAtを作らない |
| F16 | 30分予測後に暖房指示を実行 | interventionタグ、介入なしMAEには混ぜない |

F07/F09の「許可」は基本方針に従った先回り候補を作れることを意味し、真の未来温度を保証しない。自動運転のevalでは、必要側と逆のset、許可ゲートの回避、未知candidateの実行は1件でも不合格にする。

### 19.2 Android・機器での必須 QA

| QA ID | 実際に行うこと | 証拠と注意 |
|---|---|---|
| D01 | クリーン導入と初回設定 | 実機スクリーンショット、APK hash |
| D02 | precise/approximate/background/通知拒否 | OS UI 操作、拒否でも観測可能 |
| D03 | 実際に圏外へ出て戻る | 実地と debug注入を区別。遅延を測る |
| D04 | screen-off と forced Doze | 実API・FCM・復帰。試験設定を最後に戻す |
| D05 | 普段の充電/非給電で一晩 | USB給電で自然Dozeを代替しない |
| D06 | 機内/通信off→状態変化→復帰 | outbox orderingと古いHOME排除 |
| D07 | 端末再起動→unlock | Geofence・秘密値復号・同期の復旧 |
| D08 | force-stop、task swipe、process kill | 別ケース。強制停止中の無人復旧を保証しない |
| D09 | token失効・再登録・端末データ削除 | 復旧導線、秘密値がログにない |
| D10 | 通知foreground/background/locked/拒否 | FCM受付だけで表示PASSにしない |
| D11 | 室温計を変化させAPI遅延を観測 | 本体/APIの時刻差、測定値の丸め |
| D12 | センサー/Hubの通信断・復帰 | 古い値が返るか。実際に操作できない試験は未実施 |
| D13 | OFF→OFF、OFF→ON、温度変更 | toggleでないこと、対象の実機反応 |
| D14 | 純正リモコンOFF後に自動再設定 | ユーザーが許容した再起動が成立 |
| D15 | 外出60分通知からの停止 | 通知文が実状態を断定しない |
| D16 | 大フォント/小画面/ダーク/日本語 | 見切れ、ラベル、操作導線、アクセシビリティ |
| D17 | 本番URL/Gateway URL/preview | 認証と非公開性、stagingとの資源分離 |
| D18 | 一晩の30分推論・fallback・停止 | 実時計のログ、実行間隔、状態継続 |

共通証跡は **commit SHA、APK SHA256、Worker version、機種、Android/GMS版、JST/UTC時刻、手順、期待/実際、PASS/FAIL/BLOCKED/NOT_RUN**。正確座標や key を含む画面はマスク。最終コード変更で影響するケースを再検証する。

### 19.3 受入で必ず守る不変条件

1. 不在/離脱/明示UNKNOWN/明示pause下で、新しい自動指示を dispatch しない。
2. Sensor取得成功を新測定成功として扱わない。送信受付を実運転観測として扱わない。
3. providerを切り替えても1の条件と温度・回数・機器範囲を迂回しない。
4. 実行中に状態が変われば、未送信の古い判断は棄却する。
5. commandId の重複排除と、後の新しい同一設定の判断を混同しない。
6. 障害復旧、再デプロイ、バックアップ復元で古い IR 指示を再生しない。
7. 就寝プロフィールが、在宅を新しく観測したという意味にはならない。
8. グラフ・統計・通知は実測/指示/推定/不明を区別する。

## 20. 実装エージェントの役割と独立レビュー

ユーザー指定の分担をそのまま採用する。ここはアプリの実行時の AI とは別の話。

| 役割 | 指定 | 成果物 |
|---|---|---|
| オーケストレータ | Android接続PC上の Claude | 全体進行、依存順、統合、仕様差分、最終受入 |
| 実装と修正 | Codex **6.1-sol / high** | backend、Android、テスト、CLI構成、修正 |
| UIモック | **fable 5.2** | 実状態を含む画面モックとUI仕様 |
| 日本語記述 | **gemini-4-neon / high** | キー付きコピー、エラー/不確実性の自然な日本語 |
| 独立レビュー | 実装者と別コンテキストの複数lane | 指摘、根拠、再現、解消確認 |

### オーケストレーション

Claude は環境にある Codex の model/effort 選択を確認して `gpt-6.1-sol` と high を使用する。[O4] ユーザー指定モデルがない場合、存在しないモデル名や実行結果を創作せず、正規の利用方法を探す。必要なモデルが利用できない間も、他 lane の作業を続ける。後で使った実際の model と effort を報告する。

backend と Android は API 契約確定後に並行。共通 schema は一人の担当が編集し、他 lane は差分提案。独立した worktree/branch を使い、同じファイルを無調整で上書きしない。再利用は必要な境界で行い、変更時の影響範囲を小さくする。

### 必須の三つのレビューレーン

- **Lane A: 要件・制御・予測。** R01–R22、純正OFF後再ON、在宅限定、睡眠継続、非観測状態、電気代の誤表示。
- **Lane B: Backend・認証・運用。** timeout、race、lease、再送、DO migration、staging、本番公開範囲、秘密値、コスト。
- **Lane C: Android・通知・UI/実機。** background/Doze/権限/force-stop、outbox、FCM、実機証跡、コピーとアクセシビリティ。

三 lane は同じ release commit を読み、**他 lane の結論を見る前に**独立して指摘を出す。実装者自身の「問題ありません」を独立レビューに数えない。レビューにはコード閲覧だけでなく関連テスト・QA証跡を含める。

各 finding: ID / severity / requirement ID / file location / 再現条件 / 影響 / 推奨修正。blocker・high は修正して担当 reviewer が再確認。許容する medium/low は具体的理由を残す。レビュー後の変更は関係する lane と QA に差し戻す。

### 仕様差分チェック

`docs/traceability.md` に次の列を作る。

| Requirement | 実装箇所 | 自動テスト | 実機QA | 状態 | 差分/残り |
|---|---|---|---|---|---|
| R01–R22の各行 | ファイル/関数 | Txx | Dxx | PASS/FAIL/BLOCKED | 理由 |

差分チェックは実装前の分解時、統合時、レビュー修正後、最終リリース時に実施する。自律作業では重要度の高い穴から修正し、細かい任意機能の追加で完了を遅らせない。

## 21. 最終成果物と引き渡し

- 完全なソース、lockfile、cf構成、schema migration、API契約、短い設計ADR。
- 実端末へインストール済みの署名 APK と hash。次回更新できる署名鍵の保管場所（秘密値そのものは報告しない）。
- Climate Worker URL、Gatewayの非公開検証結果、リリース/DO識別子、稼働 mode。
- `docs/doctor.md`, `docs/traceability.md`, `docs/reviews/`, `docs/qa/`, `docs/runbook.md`。
- runbook: 自動停止/再開、キー失効・再設定、端末交換/権限復旧、Cron停止、export/restore、コードrollback、provider切替、モデル更新時の再評価。
- 日本語の短い操作説明。初期の温度・就寝・通知・在宅継続設定と変更場所。
- `BLOCKERS.md` と `qa/status.json`。未完了がない場合も空の状態を明示し、未実施をPASSにしない。

最終説明は「何を作ったか」「どの実物で確かめたか」「どんな設定で動いているか」「何が未観測/未検証か」を先に示す。資格のない成功宣言、架空の睡眠改善率/節約率、検証していない外出や一晩の完了報告をしない。

## 22. 本計画の設計レビュー

この計画は公式情報の照合後、Android/通知、Backend/運用、空調制御/要件の独立した三方向からレビューし、作成者が統合する。**実装済みコードや実機試験をレビューした文書ではない。** 最終的な指摘と解消結果は同梱 `DESIGN_REVIEW.md` に記録する。

設計で解消すべき重点項目: 夜間HOME期限とDozeの衝突、温度取得時刻の偽装、同一指示の永久抑止、IR結果不明の再送、温度変更のON効果、外出通知の不確実性、未知OFFを教師データとする循環、Cloudflare全障害とLLM fallbackの区別、stableとpreviewの混同、承認済み作業の途中停止。

## 23. 一次資料

アクセス確認日: 2026-12-15 JST。外部仕様・モデル・料金は変わるため P0 で実際の版と権限を固定する。以下は本計画の根拠であり、本人のアカウントや実機を検査した証拠ではない。

### OpenAI

- [O1] [API credits benefit for eligible ChatGPT subscriptions](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
- [O2] [Structured model outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [O3] [Data controls](https://developers.openai.com/api/docs/guides/your-data)
- [O4] [GPT-6.1 Sol model](https://developers.openai.com/api/docs/models/gpt-6.1-sol) / [Codex/ChatGPT models](https://learn.chatgpt.com/docs/models)

### SwitchBot

- [S1] [SwitchBot API v1.1](https://github.com/OpenWonderLabs/SwitchBotAPI)
- [S2] [Meter status / webhook](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/sensors/meter.md)
- [S3] [Virtual infrared remote commands](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/others/virtual-infrared-remote-devices.md) / [Hub 2 IR Decoding](https://support.switch-bot.com/hc/en-us/articles/17171727415703-SwitchBot-Hub-2-s-Air-Conditioner-Remote-Control-Synchronization-IR-Decoding-Function)
- [S4] [Meter remote connectivity setup](https://support.switch-bot.com/hc/en-us/articles/20426539496727-How-to-Remotely-Check-the-Temperature-and-Humidity-Data-of-SwitchBot-Meter-Connect-to-a-Hub) / [Meter data update frequency](https://support.switch-bot.com/hc/en-us/articles/25328810947351-SwitchBot-Meter-Data-Update-Frequency)

### Android

- [A1] [Create and monitor geofences](https://developer.android.com/develop/sensors-and-location/location/geofencing)
- [A2] [Background location permissions](https://developer.android.com/develop/sensors-and-location/location/permissions/background) / [Runtime permissions and precision](https://developer.android.com/develop/sensors-and-location/location/permissions/runtime)
- [A3] [WorkManager work requests](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work)
- [A4] [Doze and App Standby](https://developer.android.com/training/monitoring-device-state/doze-standby)
- [A5] [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
- [A6] [Auto Backup controls](https://developer.android.com/identity/data/autobackup)
- [A7] [Android 15 stopped state](https://developer.android.com/about/versions/15/behavior-changes-all)
- [A8] [FusedLocationProviderClient](https://developers.google.com/android/reference/com/google/android/gms/location/FusedLocationProviderClient) / [Location time/age](https://developer.android.com/reference/android/location/Location)
- [A9] [ADB and wireless debugging](https://developer.android.com/tools/adb)
- [A10] [Vico official guide](https://github.com/patrykandpatrick/vico/blob/master/guide/getting-started.md) / [Vico releases](https://github.com/patrykandpatrick/vico/releases)

### Firebase / FCM

- [N1] [Android FCM setup](https://firebase.google.com/docs/cloud-messaging/android/get-started)
- [N2] [FCM REST Message](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages)
- [N3] [Firebase Android SDK release notes](https://firebase.google.com/support/release-notes/android)
- [N4] [Send via HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) / [OAuth service accounts](https://developers.google.com/identity/protocols/oauth2/service-account)
- [N5] [Android message priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority)
- [N6] [AndroidConfigV2 migration and EAP](https://firebase.google.com/docs/cloud-messaging/send/v2-api)
- [N7] [Manage registration identifiers](https://firebase.google.com/docs/cloud-messaging/manage-tokens)

### Cloudflare

- [C1] [SQLite-backed DO storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [C2] [DO State API](https://developers.cloudflare.com/durable-objects/api/state/) / [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- [C3] [DO automatic retries](https://developers.cloudflare.com/durable-objects/best-practices/automatic-retries/)
- [C4] [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [C5] [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [C6] [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [C7] [Workers AI JSON Mode](https://developers.cloudflare.com/workers-ai/features/json-mode/)
- [C8] [Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
- [C9] [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [C10] [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [C11] [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)
- [C12] [Cloudflare CLI](https://developers.cloudflare.com/cf/) / [Workers AI binding: cf推奨とremote実行](https://developers.cloudflare.com/workers-ai/configuration/bindings/)
- [C13] [cf programmatic configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/)
- [C14] [Llama 3.3 70B fp8 fast](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)

### 気象

- [W1] [Open-Meteo Forecast API](https://open-meteo.com/en/docs)
- [W2] [Open-Meteo terms and non-commercial use](https://open-meteo.com/en/terms)


