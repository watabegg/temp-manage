import { bindings, defineConfig, exports, triggers } from "cf/config";
export default defineConfig(({ mode }) => {
  const stage = mode !== "production",
    name = stage ? "room-climate-staging" : "room-climate-production";
  return {
    worker: {
      name,
      entrypoint: "./src/index.ts",
      compatibilityDate: "2026-12-08",
      workersDev: true,
      previewUrls: false,
      exports: { Home: exports.durableObject({ storage: "sqlite" }) },
      triggers: stage ? [] : [triggers.scheduled({ schedule: "* * * * *" })],
      observability: { enabled: true, traces: { enabled: true } },
      env: {
        HOME: bindings.durableObject({ worker: name, exportName: "Home" }),
        GATEWAY: bindings.worker({
          worker: stage
            ? "room-climate-gateway-staging"
            : "room-climate-gateway-production",
        }),
        AI: bindings.ai(),
        APP_TOKEN: bindings.secret(),
        OPENAI_API_KEY: bindings.secret(),
        FCM_CLIENT_EMAIL: bindings.secret(),
        FCM_PRIVATE_KEY: bindings.secret(),
        FCM_PROJECT_ID: bindings.text<string>("room-climate-dc1a5c"),
        OPENAI_MODEL: bindings.text<string>("gpt-6.1-sol"),
        WORKERS_AI_MODEL: bindings.text<string>(
          "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        ),
        OPTIMIZER_MODE: bindings.text<string>("ai"),
        ACTUATION_MODE: bindings.text<string>(stage ? "fake" : "live"),
        RELEASE_ID: bindings.text<string>("development"),
        WEATHER_LATITUDE: bindings.text<string>(""),
        WEATHER_LONGITUDE: bindings.text<string>(""),
        SENSOR_LATENCY_VERIFIED: bindings.text<string>("true"),
        AC_MIN_C: bindings.text<string>("16"),
        AC_MAX_C: bindings.text<string>("32"),
        AC_STEP_C: bindings.text<string>("1"),
        AC_CAPABILITY_VERIFIED: bindings.text<string>("true"),
        DAILY_TOKEN_LIMIT: bindings.text<string>("400000"),
        DAILY_COST_LIMIT_MICRO_USD: bindings.text<string>("2000000"),
        OPENAI_INPUT_MICRO_USD_PER_MILLION: bindings.text<string>("2000000"),
        OPENAI_OUTPUT_MICRO_USD_PER_MILLION: bindings.text<string>("10000000"),
      },
    },
  };
});
