import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { build } from "vite";
async function bundle(entry: string) {
  const buildResult = await build({
    configFile: false,
    envDir: false,
    logLevel: "error",
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { external: ["cloudflare:workers"] },
    },
  });
  const output = Array.isArray(buildResult) ? buildResult[0] : buildResult;
  if (!("output" in output)) throw new Error("Expected Worker bundle");
  return output.output[0].code;
}
const gatewayScript = await bundle("../switchbot-gateway/src/index.ts");
const climateScript = await bundle("./src/index.ts");
export default defineConfig({
  envDir: false,
  plugins: [
    cloudflareTest({
      config: false,
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-12-08",
        compatibilityFlags: ["nodejs_compat"],
        durableObjects: { HOME: { className: "Home", useSQLite: true } },
        serviceBindings: {
          BUNDLED: "bundled",
          GATEWAY: "gateway",
          UNCONFIGURED_GATEWAY: "unconfigured-gateway",
        },
        workers: [
          {
            name: "bundled",
            modules: true,
            script: climateScript,
            compatibilityDate: "2026-12-08",
            bindings: {
              APP_TOKEN: "fixture-only-not-a-real-token",
              RELEASE_ID: "bundle-test",
            },
            durableObjects: { HOME: { className: "Home", useSQLite: true } },
            outboundService: () => {
              throw new Error("Unexpected outbound request");
            },
          },
          {
            name: "gateway",
            modules: true,
            script: gatewayScript,
            compatibilityDate: "2026-12-08",
            bindings: {
              SWITCHBOT_TOKEN: "fixture-token",
              SWITCHBOT_SECRET: "fixture-secret",
              SWITCHBOT_METER_ID: "meter-fixture",
            },
            outboundService: async (request) => {
              if (
                request.url !==
                  "https://api.switch-bot.com/v1.1/devices/meter-fixture/status" ||
                request.method !== "GET"
              )
                throw new Error("Unexpected Gateway outbound request");
              return Response.json({
                statusCode: 100,
                message: "success",
                body: {
                  deviceId: "meter-fixture",
                  deviceType: "Meter",
                  temperature: 22.3,
                  humidity: 45,
                  battery: 100,
                  version: "V2.9",
                },
              });
            },
          },
          {
            name: "unconfigured-gateway",
            modules: true,
            script: gatewayScript,
            compatibilityDate: "2026-12-08",
            bindings: {
              SWITCHBOT_TOKEN: "",
              SWITCHBOT_SECRET: "",
              SWITCHBOT_METER_ID: "meter-fixture",
            },
            outboundService: async () => {
              throw new Error("Unconfigured Gateway must not fetch");
            },
          },
        ],
        bindings: {
          APP_TOKEN: "fixture-only-not-a-real-token",
          OPTIMIZER_MODE: "ai",
          ACTUATION_MODE: "fake",
          RELEASE_ID: "test",
          AC_MIN_C: "16",
          AC_MAX_C: "32",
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
