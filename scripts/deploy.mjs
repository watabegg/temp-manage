#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { configurations } from "./doctor.mjs";
const [mode, ...flags] = process.argv.slice(2);
if (
  !["staging", "production"].includes(mode) ||
  flags.some((f) => f !== "--apply")
)
  throw new Error(
    "Usage: node scripts/deploy.mjs staging|production [--apply]",
  );
await configurations();
const apply = flags.includes("--apply");
function run(args, cwd) {
  const result = spawnSync("cf", args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// No deploy occurs by default. Apply deploys the internal Gateway before the public Worker.
for (const dir of ["switchbot-gateway", "climate"]) {
  const cwd = fileURLToPath(
    new URL("../workers/" + dir + "/", import.meta.url),
  );
  run(["build", "--mode", mode], cwd);
  if (apply) run(["deploy", "--prebuilt", "--mode", mode], cwd);
}
