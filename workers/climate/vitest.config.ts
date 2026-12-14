import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  plugins: [
    cloudflareTest({
      config: false,
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-12-08",
        compatibilityFlags: ["nodejs_compat"],
        durableObjects: { HOME: { className: "Home", useSQLite: true } },
        bindings: {
          APP_TOKEN: "fixture-only-not-a-real-token",
          ACTUATION_MODE: "fake",
          RELEASE_ID: "test",
          AC_MIN_C: "16",
          AC_MAX_C: "30",
          AC_STEP_C: "1",
          AC_CAPABILITY_VERIFIED: "true",
          SENSOR_LATENCY_VERIFIED: "true",
          DAILY_TOKEN_LIMIT: "100000",
          DAILY_COST_LIMIT_MICRO_USD: "1000000",
          OPENAI_INPUT_MICRO_USD_PER_MILLION: "1000000",
          OPENAI_OUTPUT_MICRO_USD_PER_MILLION: "1000000",
          OPENAI_MODEL: "gpt-6.1-sol",
          WORKERS_AI_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          OPENAI_API_KEY: "",
          WEATHER_LATITUDE: "",
          WEATHER_LONGITUDE: "",
          FCM_PROJECT_ID: "test-project",
          FCM_CLIENT_EMAIL: "",
          FCM_PRIVATE_KEY: "",
        },
      },
    }),
  ],
  test: { testTimeout: 15000, setupFiles: ["./test/setup.ts"] },
});
