import { bindings, defineConfig } from "cf/config";
export default defineConfig(({ mode }) => {
  const stage = mode !== "production";
  return {
    worker: {
      name: stage
        ? "room-climate-gateway-staging"
        : "room-climate-gateway-production",
      entrypoint: "./src/index.ts",
      compatibilityDate: "2026-12-08",
      workersDev: false,
      previewUrls: false,
      observability: { enabled: true, traces: { enabled: true } },
      env: {
        SWITCHBOT_TOKEN: bindings.secret(),
        SWITCHBOT_SECRET: bindings.secret(),
        SWITCHBOT_METER_ID: bindings.secret(),
        SWITCHBOT_AC_ID: bindings.secret(),
        ACTUATION_MODE: bindings.text<string>(stage ? "fake" : "live"),
        AC_MIN_C: bindings.text<string>("16"),
        AC_MAX_C: bindings.text<string>("32"),
        AC_STEP_C: bindings.text<string>("1"),
        AC_CAPABILITY_VERIFIED: bindings.text<string>("true"),
      },
    },
  };
});
