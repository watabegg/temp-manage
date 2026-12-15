# AGENTS.md

Temp Manage: a personal Android app (one user, one phone, one home) that controls an IR air conditioner through SwitchBot, backed by Cloudflare Workers. Read `README.md` for the architecture and the decision flow. `docs/spec/CLIMATE_APP_PLAN.md` is the original spec; where it conflicts with the current code and this file, the code and this file win (the UI and several control rules were changed after real use).

Write user-facing text, commit messages and reports in Japanese.

## Layout

- `android/` — Kotlin + Jetpack Compose app (`dev.roomclimate`). Home is a remote control (`ui/Remote.kt`), tabs are ホーム / 記録 / 設定.
- `workers/climate/` — public Worker: HTTP API, Durable Object `Home` (SQLite), 1-minute Cron, decisions.
- `workers/switchbot-gateway/` — internal Worker that signs SwitchBot API v1.1 calls. Reached only through a Service Binding; no public URL.
- `contracts/` — OpenAPI 3.1 + JSON Schema + fixtures. `scripts/generate-contracts.mjs` generates `workers/climate/src/generated/`; never edit generated files by hand.
- `scripts/` — `doctor.mjs` (config check), `deploy.mjs`, `secrets.mjs`.
- `docs/runbook.md`, `docs/doctor.md`, `docs/adr/` — operations and decisions.

## Commands

Run from the repo root unless noted.

```sh
pnpm install
pnpm typecheck && pnpm test          # Workers (Vitest, includes a workerd bundle test)
pnpm generate && node contracts/validate.mjs
pnpm doctor                          # before any deploy
node scripts/deploy.mjs staging      # build only; add --apply to deploy (Gateway, then Climate)
cd android && ./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleRelease
```

If `assembleRelease` fails with unresolved references to functions that clearly exist, the incremental Kotlin cache is stale: delete `android/app/build/kotlin/compileReleaseKotlin` and `android/app/build/tmp/kotlin-classes/release` and rebuild.

Changing a contract means: edit `contracts/schemas`, run `pnpm generate`, update fixtures, run `node contracts/validate.mjs`, then update `android/.../data/ContractDtos.kt` to match.

## Rules that are easy to break

- **AC range is 16–32 ℃ in 1 ℃ steps.** The SwitchBot IR AC rejects half degrees. The limits live in four places that must agree: both `cloudflare.config.ts` files (`AC_MIN_C`, `AC_MAX_C`, `AC_STEP_C`), `contracts/schemas/desired-ac-state.json`, and `android/.../ui/Remote.kt` + `ContractDtos.kt`.
- **`AC_CAPABILITY_VERIFIED` must be `"true"` in both Workers.** If either is `"false"`, every manual and automatic command is rejected (the Gateway has its own copy as a second guard).
- **`SENSOR_LATENCY_VERIFIED` must be `"true"` in Climate.** If `"false"`, every automatic decision is a hold with 「センサー利用不可」 while manual commands still work, so the failure is easy to miss.
- **OpenAI is skipped when its price is unknown.** `OPENAI_INPUT_MICRO_USD_PER_MILLION` / `OPENAI_OUTPUT_MICRO_USD_PER_MILLION` set to `0` means decisions silently fall back to Workers AI. Check `diagnostics.dailyAttempts.openai` in `/v1/status` after changes.
- **帯外・帯切替・coast による OFF はルール、帯内の設定調整だけ AI。** `OPTIMIZER_MODE` の既定は `"ai"`。AI の hold で need/excess を抑えない。帯切替の `steady` は任意操作枠に含めず、手動操作後2時間と送信間隔15分を守る。
- **ON は定常設定 S* で継続し、OFF は例外。** S* は energyTarget + offset を丸め、快適帯と機器能力に収める。offset は推定外停止の区間を除き、24時間の同一設定 ON が60分以上続いた後の差（設定−室温）の中央値を毎時保存し、30分未満なら前回値、初回は暖房+1/冷房−1。`steady` は S* へ直接変更でき、`stronger` / `weaker` は±1℃。
- **省エネ OFF は coast で3時間持つ場合だけ。** 熱モデルの ready とは独立に、日射・人の発熱を含めない leak で5分刻みの外気予報と帯切替を確認する。判定は安全側に固定: leak は 0.003/分（実測 0.0042）を下回らせず、外気は予報と現在値の厳しいほうを使う。暖房は各時点の帯下限+0.5℃以上、冷房は帯上限−0.5℃以下が必要。就寝中も同じ条件で同じ夜に1回まで（excess OFF も同じ条件・回数）、日中の省エネ OFF は6時間に1回まで。回数は accepted/issuing/outcome_unknown を数える。自動 ON 後2時間は OFF 禁止、手動操作後2時間は省エネ OFF 禁止。自動 OFF 後は帯内の予測だけで再始動せず、60分は ON 禁止（下限−0.5℃未満の need は20分で可、冷房は対称）。
- **need/excess は5分確認して設定で回復する。** 暖房 need は S* 未満なら `steady`、S* 以上なら20分間隔かつ直近15分で+0.2℃未満のときだけ +1℃、上限は日中が帯上限+1℃、就寝帯が帯上限（布団の中では強い暖房が不快なため）。excess は S* 超なら `steady`、それ以下なら30分間隔で−1℃、帯下限の設定で30分以上たっても帯上限+0.5℃超の場合だけ日中 OFF。冷房は対称。
- 就寝中に帯外の設定が残っていれば、手動後2時間・送信後15分を守って `steady` に戻す。暖房 need で設定が S* 以上なら、直近約15分で0.5℃以上低下したときは送信後15分で一度だけ同じ ON を再送し、以後は通常の強化へ進む。上限で停滞したら60分間隔で同じ ON を再送し、`no_response` を維持する。冷房は対称。
- **自動送信は直近1時間に合計4回まで。** 任意操作は3回未満のときだけ選び、回復用に1回を残す。任意操作・AI 判断は60分に1回まで。手動操作後2時間は任意操作を控える（帯外の need/excess は続ける）。
- **Never show model free text to the user.** Decision reasons are rendered from candidate/`reasonCode` templates (`workers/climate/src/domain/decision-reason.ts`).
- **Ajv standalone CJS interop.** The generator wraps default imports (`typeof x === "function" ? x : x.default`). Without it, validators crash only inside the workerd bundle while Node tests pass. Keep the bundle test green.
- **IR is send-only.** The app shows the last accepted command as the AC state; do not claim the real state is known.
- **Exact home coordinates stay on the phone.** Only the user-approved, 2-decimal weather location is sent to the server.
- **coast は thermal_v1 JSON の任意フィールド。** アプリ OFF 後10分以降と、同じ ON 設定から離れる向きに45分で1.5℃以上単調に動いた区間から推定する。急変の始点前後5分は推定から外し、推定外停止は heat/cool の学習と offset からも除く。|室温−外気|≥3℃、0<leak≤0.02/分、合計60分以上が有効条件。無効・窓外・データ無しでは前回の coast を保持する。学習は runtime の hour スロットで1時間に1回。
- **Store runtime fences before external sends.** Ordinary tick deduplication uses the runtime minute slot; unchanged runtime saves write no rows. Daily metrics accumulate durably in runtime and flush every 15 minutes, on decisions/sends, and at JST midnight. Maintenance catches up missed bucket boundaries; retention runs every 6 hours. Forecast history is export-only.
- **Sensor failures tolerate two transient misses.** Block automation after three consecutive failures or when the last reading is older than 5 minutes. Sleep presence can use healthy HOME evidence within 4 hours before sleep start; away, permission loss, pending history and manual pause prevent regrant. Daytime permission remains 2 hours.
- **Durable Object schema is v4.** v3 added optimizer_state and v4 adds only the commands_state index. Rollback to v2 builds is supported (see `docs/runbook.md`). Use explicit column lists in every `INSERT`.
- **UI:** short labels, buttons named by what they do, no explanatory paragraphs, warnings only when the user must act. Icons come from Google Material Symbols Rounded (record the source in `android/THIRD_PARTY_ICONS.md`); do not draw icons.

## Secrets

Secrets never go into Git, chat, logs, screenshots or command arguments.

- Workers secrets: `node scripts/secrets.mjs <staging|production> <climate|gateway>` reads a JSON object from stdin.
- SwitchBot device IDs are secrets too (`SWITCHBOT_METER_ID`, `SWITCHBOT_AC_ID`); use made-up IDs in fixtures.
- Local copies live outside the repo with mode 600. `android/app/google-services.json` and signing files are gitignored.
- Release signing reads `ROOM_CLIMATE_STORE_FILE`, `ROOM_CLIMATE_STORE_PASSWORD`, `ROOM_CLIMATE_KEY_ALIAS`, `ROOM_CLIMATE_KEY_PASSWORD`.
- If the Cloudflare token sees several accounts, set `CLOUDFLARE_ACCOUNT_ID`.

## Environments and devices

- `staging` uses `ACTUATION_MODE=fake` with no Cron (no IR is sent); `production` is `live` with a 1-minute Cron and drives the real AC. Test on staging first; do not send real commands that change the AC while someone is using it unless asked.
- Python's default User-Agent gets a 403 from Cloudflare; send any UA when calling the API from scripts.
- On the phone, `adb` is at `~/Android/Sdk/platform-tools/adb`. The connection screen uses `FLAG_SECURE`, so screenshots of it are black; use `uiautomator dump` and never print token fields. A Japanese IME converts `adb input text`; switch IME temporarily and restore it afterwards.

## Before calling work done

Verify behaviour the way the user experiences it (on the device, against the deployed Worker), not only with unit tests. Report what was verified separately from what was not.
