# 進捗記録（Room Climate）

## 元の指示
- ユーザー依頼(2026-12-15): `room-climate-handoff-2026-12-15.zip` の実装。仕様は `docs/spec/CLIMATE_APP_PLAN.md`、レビュー記録 `docs/spec/DESIGN_REVIEW.md`、依頼文 `docs/spec/START_HERE.md`。
- 役割: Claude=オーケストレータ / Codex gpt-6.1-sol high=実装・修正・レビュー / fable 5.2=UIモック / Gemini=日本語コピー。
- 秘密値はチャット・Git に出さない。

## 環境 (P0 doctor 抜粋)
- 端末: Pixel 6a (bluejay) Android 17 / API 37, GMS 26.48.32, USB serial 2C211JEGR06407
- adb: ~/Android/Sdk/platform-tools/adb（PATH 外）
- cf 1.1.0 認証済み(CLOUDFLARE_API_TOKEN), wrangler, firebase CLI, gcloud あり
- Node 24.22.1, JDK 25, codex-cli 0.177.4 (gpt-6.1-sol 応答確認済み)

## 進捗
- [x] リポジトリ初期化、仕様コピー
- [x] P1 契約 (contracts/) — 検証 PASS, commit a74c322
- [~] Backend 実装中 / [x] Android 実装（commit 済み, unit 18件・build 再確認 exit 0）。AND-API-01 は v1 で契約追加なしと判断
- [x] UIモック(fable) / 日本語コピー(Gemini gemini-4-neon-high, docs/ui/copy-ja.md 300キー)
- [ ] Android strings.xml を copy-ja.md へ反映（Android レーン完了後）
- [ ] 外部接続(SwitchBot/OpenAI/FCM/Cloudflare deploy)
- [ ] 独立3レーンレビュー、実機QA

## 次のタスク
- 契約作成 → backend/android 並行

## UI モック判断（2026-12-15, オーケストレータ）
- fable 完了: docs/ui/mock.html(31フレーム), ui-spec.md, states.md。headless Chrome で描画確認済み、実機未確認。
- 就寝時間は仕様 §8.2 の初期値 00:00–08:00 を正とする（モックの 23:30–6:30 は表示例）。lease 期限は起床+60分。
- mode 名: monitor=観測のみ / shadow=模擬 / auto=自動。actuationArmed は診断のみ表示。
- reason_* は contracts の確定名に合わせる（Android 統合時の gap check 項目）。
- 「指示を変更」(手動ON/設定変更) は §10.4 に基づき在宅許可時のみ有効で残す。
- 朝の記録は空調操作でないため端末保存→後送を許可（ADR化）。
- 未作成フレーム（shadow ホーム、モード選択、export、ライセンス）は実装時に ui-spec に従う。

## UI 基準の変更（2026-12-15）
- ユーザーが fable 版の品質に不満 → 同じ依頼で Codex gpt-6.3-astra / xhigh に再作成させた（docs/ui-astra/, 27画面, 191キー）。
- オーケストレータが全画面を確認し、astra 版を UI の正本に採用。docs/ui/（fable 版）は比較用に残す。
- 日本語コピーは astra のキーで Gemini (gemini-4-neon-high) に再作成 → docs/ui-astra/copy-ja.md。
- 実装時の注意: 履歴画面の英字理由コード（within_band 等）は通常画面では日本語ラベルにし、生コードは診断へ（§15.3）。
- Android レーン完了後、画面を docs/ui-astra に合わせる追加タスクを Codex に出す。

## 署名鍵（2026-12-15）
- release keystore: ~/.config/room-climate/release.jks（PKCS12, alias roomclimate, chmod 600）。パスワード等は ~/.config/room-climate/signing.env（chmod 600, Git 外）。ビルド時は `set -a; . ~/.config/room-climate/signing.env; set +a` してから assembleRelease。
- Android UI を astra 版へ合わせる Codex タスク実行中（.orch/android-ui.md）。

## Cloudflare（2026-12-15）
- アカウント: 個人用 "<account email>'s Account"（CLOUDFLARE_ACCOUNT_ID=<CLOUDFLARE_ACCOUNT_ID> を deploy 時に指定。他アカウントは別プロジェクト用）。
- staging 配備済み: room-climate-staging（https://room-climate-staging.watabegg.workers.dev）, room-climate-gateway-staging（公開URL 404）。
- Secret ファイル: ~/.config/room-climate/{staging,production}-{climate,gateway}.secrets（600）。APP_TOKEN は {env}-app-token。OpenAI/FCM/SwitchBot は現在 UNSET プレースホルダー。
- smoke: 無認証/誤トークン 401、正トークン 200（初回のみ一時的に 503）。mode=shadow, actuationArmed=false。
- Cron tick: 確認済み（lastTickAt 更新）。センサー/気象は認証情報・座標未設定で未取得。
- production デプロイは auto mode で拒否 → BLOCKERS.md B1。
- UI: ユーザーが astra も不満 → Gemini 4 Carbon High に fable/astra 中間・説明削減版を依頼（docs/ui-carbon/）。Android UI レーンは astra 基準で走行中、carbon 採用なら再調整。

## production / FCM（2026-12-15）
- production 配備済み（ユーザーの再実行指示後）: https://room-climate-production.watabegg.workers.dev（無認証401, gateway 404, shadow/unarmed）。
- Firebase: room-climate-dc1a5c を新規作成。google-services.json は android/app/（gitignore）。FCM_PROJECT_ID を cloudflare.config.ts に設定し両環境へ再配備。
- 秘密ファイルは JSON 形式 ~/.config/room-climate/{env}-{climate,gateway}.secrets.json（cf deploy --secrets-file 用）。
- 既知の不具合: scripts/secrets.mjs（cf workers secrets bulk-edit --file /dev/stdin）が失敗する → backend 修正タスクで直す。
- UI 正本は Carbon 案（ユーザー決定）。指摘1〜4の修正と states.md 作成を Gemini 4 Carbon High に依頼中。

## SwitchBot 機器（2026-12-15 05:20 実機の SwitchBot アプリで確認）
- 温湿度計「温湿度計 49」、Hub「ハブミニ B3」(Hub Mini)、IR エアコン「エアコン」（表示: 暖房 24°C）。照明もあり（対象外）。
- 端末が通話中だったため、開発者オプション（Token/Secret）への操作は中断。通話が終わったら再開: 端末の UI ダンプをスクリプトで解析し、値を表示せず ~/.config/room-climate/*-gateway.secrets.json に直接書く方針。

## SwitchBot 接続（2026-12-15 05:25）
- ユーザー許可（通話中でも進めてよい）で SwitchBot アプリの開発者オプションを開き、UI ダンプをスクリプトで解析して Token(96)/Secret(32) を表示せず保存。ダンプは shred 済み。画面は戻した。
- PC から API 疎通: devices 一覧・Meter status とも statusCode 100（22℃/33%/電池100）。
- Gateway に METER/AC の機器 ID を設定し両環境へ再配備。
- 問題: production の Cron は動くが sensor が null のまま → Codex backend-fix レーン（.orch/backend-fix.md）で原因調査。
- Android は Carbon 版へ合わせる Codex レーン（.orch/android-carbon.md）を並行実行中。

## 実機導入・レビュー（2026-12-15 06:00）
- センサー取込の原因: Ajv standalone 生成コードの CJS default import が workerd バンドルで {default: fn} になり、全バリデータが TypeError。scripts/generate-contracts.mjs を修正、両環境で取込を確認（21.4℃/33%）。
- release APK を Pixel に導入、初回設定（接続・権限・通知テスト・就寝延長ON・観測のみ）を実施。自宅位置は未設定（B5）。記録: docs/qa/device-qa-2026-12-15.md（QA-01〜07）。
- IME: 作業中だけ Gboard に切替、Simeji に復元済み。
- 独立3レーンレビューを Codex gpt-6.1-sol high で実行中（.orch/review-{A,B,C}.md → docs/reviews/lane-*.md）。
- 次: レビュー＋QA 指摘の修正 → 再レビュー確認 → 再デプロイ・再導入 → traceability 作成。OpenAI キー（B3）は未。

## ユーザー指摘の追加（2026-12-15 06:10）
- 設定アイコンが不自然 → 標準的な設定アイコンへ。
- 自宅設定の緯度経度入力は不可 → 地図でピンを置く方式（Google Maps は課金が必要なので不可。キー不要の OSM 系を gap-check で選定）。
- アプリアイコンと名前が良くない → Gemini 4 Carbon High に名前6案・アイコン3案を作らせ（docs/brand/）、ユーザーが選ぶ。
- 設計書/UI モックとの差分を網羅確認（Codex gap レーン → docs/gap-check.md, docs/traceability.md）。
- 修正はリスト化の後 gpt-6.3-astra medium に実施させる（ユーザー提案）。
- OpenAI キー: PC Chrome 拡張が未接続のため、Codex のブラウザ操作で作成中（.orch/openai-key.md）。値は ~/.config/room-climate/openai-key に直接保存、非表示。
- レビュー Lane C 完了: high 2 / medium 5（docs/reviews/lane-C.md）。

## ユーザー決定（2026-12-15 06:40）
- アプリ名: Temp Manage（applicationId は dev.roomclimate のまま）。
- アイコン: 自作・生成しない。Google Material Symbols Rounded を取得して使用（ランチャーは thermostat を #0E6668 背景に）。docs/brand/ の生成アイコン案は不採用。
- 説明的 UI を全画面で削減、設定画面は標準設定アプリ型のリストに作り直す。
- 以降は任せる（ユーザー就寝）。修正 → 独立レビュー → 再デプロイ → 実機再導入・QA まで自走する。
- 修正レーン: gpt-6.3-astra medium（Backend: .orch/fix-backend.md、Android: .orch/fix-android.md）。

## 修正・再配備（2026-12-15 07:20）
- astra medium で Backend/Android 修正 → 独立再レビュー（R-01 high, R-02 medium）→ 修正 → 検証で解消。さらに実機で見つけた旧名・通知ノイズ・見出し重複を修正。
- staging/production に配備（v2 migration 適用、monitor・unarmed）。署名 APK を Pixel に上書き導入、実機 QA 第2回（docs/qa/device-qa-2026-12-15-r2.md）。qa/status.json 作成。
- 残り: BLOCKERS.md の B5（自宅ピンの本人確認・気象位置）、B6（IR・実地・一晩）、B8（本番 AI 判断未実行）、B9（24時間計測）。

## 本番運用の不具合（2026-12-15 14:10–14:30）
- 症状: アプリから操作不可、10時に AC を切ってから 17.4℃ まで放置、履歴の日本語が破綻。
- 原因: (1) AC_CAPABILITY_VERIFIED=false（Climate と Gateway の両方）で候補が hold のみ・手動指示も全拒否、(2) OpenAI 単価が 0 で OpenAI が一度も呼ばれず Workers AI（llama）が判断・日本語を生成、(3) 帯外でも AI が hold を選べる設計。
- 対応: config 修正（d03e996, a93d6af）を配備。14:25 にアプリからの暖房22℃が api_accepted、ユーザーが動作を確認。制御ロジック修正 a136853 はレビュー中（.orch/review4.md）、未配備。

## UX 作り直し（2026-12-15 14:40、ユーザー評価）
- 評価: 操作までが遠い、表示が分かりにくい、すぐ「未取得」の警告が出る、ボタンが何をするのか分からない。
- 方針: ホーム＝リモコン（室温、状態1行、主ボタン、温度ステッパー、おまかせスイッチ）。グラフ・履歴は「記録」タブへ統合（3タブ）。警告は行動が必要なときだけ1件。ボタン名は動作を表す動詞。
- 合格基準: 実機で、開いて2タップ以内に暖房が入る／おまかせで放置できる／今の状態が一目で分かる。
- 実装: .orch/ux1.md（astra medium、android/）。並行して fix5（review4 F1/F2、workers）。

## UX 作り直し版の導入（2026-12-15 14:42）
- 制御修正（a136853 + review4 F1/F2）を staging/production に配備。本番で OpenAI（gpt-6.1-sol）判断を確認。
- ux1（ホーム＝リモコン、3タブ）の署名 APK（SHA256 f5d5cb19…）を Pixel に導入。実データで「暖房 22℃ 運転中」「止める」「おまかせ ON」を表示。
- 未確認: ユーザー操作での新 UI の使い勝手、帯外での自動 ON/OFF の実発生、記録画面・設定画面の実機表示。

## 公開（2026-12-15 15:20）
- review5（UX 変更）の 9 件と AC 上限 32℃・1℃刻みを修正、staging/production 配備、APK（SHA256 60548e48…）を Pixel に導入。
- 公開前に履歴を書き換え: コミットのメールを GitHub noreply に、docs 中のメールと Cloudflare アカウント ID を置換。書き換え前の完全なバックアップは ~/backups/android-templ-pre-publish-202612151517.bundle。docs 中の古い commit hash は書き換え前のもの。
- 公開リポジトリ: https://github.com/watabegg/temp-manage（main）。秘密値（トークン・鍵・google-services.json・署名ファイル）は Git 管理外で、履歴のスキャンで検出なし。
