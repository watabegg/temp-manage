import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  envDir: false,
  plugins: [
    cloudflareTest({
      config: false,
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-12-08",
        compatibilityFlags: ["nodejs_compat"],
        bindings: {
          SWITCHBOT_TOKEN: "fake-token",
          SWITCHBOT_SECRET: "fake-secret",
          SWITCHBOT_METER_ID: "meter-fixed",
          SWITCHBOT_AC_ID: "ac-fixed",
          ACTUATION_MODE: "fake",
          AC_MIN_C: "16",
          AC_MAX_C: "32",
          AC_STEP_C: "1",
          AC_CAPABILITY_VERIFIED: "true",
        },
      },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
});
