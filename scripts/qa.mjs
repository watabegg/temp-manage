#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../", import.meta.url));
const commands = [
  ["pnpm", ["-r", "typecheck"]],
  ["pnpm", ["-r", "test"]],
  ["node", ["scripts/doctor.mjs"]],
];
for (const [command, args] of commands) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
