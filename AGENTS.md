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
- **Outside the comfort band, rules act; only optional in-band moves use AI.** Never let an AI `hold` override an observed need. `OPTIMIZER_MODE` defaults to `"ai"`; `"rules"` uses the deterministic policy without AI.
- **Learning models cannot justify optional OFF.** Require a ready thermal projection whose full 60-minute path stays inside the band with uncertainty. Setpoint adjustments are always ±1 ℃.
- **Automatic control allows at most four total sends per rolling hour.** Optional moves require fewer than three sends, reserving one for comfort recovery; optional sleep moves are limited to one per hour.
- **Never show model free text to the user.** Decision reasons are rendered from candidate/`reasonCode` templates (`workers/climate/src/domain/decision-reason.ts`).
- **Ajv standalone CJS interop.** The generator wraps default imports (`typeof x === "function" ? x : x.default`). Without it, validators crash only inside the workerd bundle while Node tests pass. Keep the bundle test green.
- **IR is send-only.** The app shows the last accepted command as the AC state; do not claim the real state is known.
- **Exact home coordinates stay on the phone.** Only the user-approved, 2-decimal weather location is sent to the server.
- **Durable Object schema is v3.** Only the optimizer_state table was added. Rollback to v2 builds is supported (see `docs/runbook.md`). Use explicit column lists in every `INSERT`.
- **UI:** short labels, buttons named by what they do, no explanatory paragraphs, warnings only when the user must act. Icons come from Google Material Symbols Rounded (record the source in `android/THIRD_PARTY_ICONS.md`); do not draw icons.

## Secrets

Secrets never go into Git, chat, logs, screenshots or command arguments.

- Workers secrets: `node scripts/secrets.mjs <staging|production> <climate|gateway>` reads a JSON object from stdin.
- Local copies live outside the repo with mode 600. `android/app/google-services.json` and signing files are gitignored.
- Release signing reads `ROOM_CLIMATE_STORE_FILE`, `ROOM_CLIMATE_STORE_PASSWORD`, `ROOM_CLIMATE_KEY_ALIAS`, `ROOM_CLIMATE_KEY_PASSWORD`.
- If the Cloudflare token sees several accounts, set `CLOUDFLARE_ACCOUNT_ID`.

## Environments and devices

- `staging` uses `ACTUATION_MODE=fake` (no IR is sent); `production` is `live` and drives the real AC. Test on staging first; do not send real commands that change the AC while someone is using it unless asked.
- Python's default User-Agent gets a 403 from Cloudflare; send any UA when calling the API from scripts.
- On the phone, `adb` is at `~/Android/Sdk/platform-tools/adb`. The connection screen uses `FLAG_SECURE`, so screenshots of it are black; use `uiautomator dump` and never print token fields. A Japanese IME converts `adb input text`; switch IME temporarily and restore it afterwards.

## Before calling work done

Verify behaviour the way the user experiences it (on the device, against the deployed Worker), not only with unit tests. Report what was verified separately from what was not.
