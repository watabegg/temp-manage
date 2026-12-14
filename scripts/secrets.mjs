#!/usr/bin/env node
// Operator tool: JSON on stdin only, never secrets in argv, vars, dotenv, logs or temporary files.
import { spawn } from "node:child_process";
import { configurations } from "./doctor.mjs";
const [mode, workerKind] = process.argv.slice(2);
if (
  !["staging", "production"].includes(mode) ||
  !["climate", "gateway"].includes(workerKind)
)
  throw new Error(
    "Usage: node scripts/secrets.mjs staging|production climate|gateway < protected.json",
  );
const config = (await configurations())[mode];
let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input) > 65536)
    throw new Error("Secret payload too large");
}
let values;
try {
  values = JSON.parse(input);
} catch {
  throw new Error("Invalid JSON secret payload");
}
const allowed = config.secrets[workerKind];
if (
  !values ||
  Array.isArray(values) ||
  typeof values !== "object" ||
  Object.entries(values).some(
    ([k, v]) => !allowed.includes(k) || typeof v !== "string" || !v,
  )
)
  throw new Error("Invalid secret names or values");
if (!Object.keys(values).length) throw new Error("No secrets provided");
const secrets = Object.fromEntries(
  Object.entries(values).map(([k, text]) => [k, { type: "secret_text", text }]),
);
const child = spawn(
  "cf",
  [
    "workers",
    "secrets",
    "bulk-edit",
    "--worker",
    config[workerKind],
    "--file",
    "/dev/stdin",
  ],
  { stdio: ["pipe", "ignore", "pipe"] },
);
// The CLI's stderr is suppressed because errors may contain echoed request material.
child.stderr.resume();
child.stdin.end(JSON.stringify({ secrets }));
child.on("error", () => {
  console.error("Secret upload failed");
  process.exitCode = 1;
});
child.on("exit", (code) => {
  if (code !== 0) {
    console.error(
      "Secret upload failed; verify authentication, worker name and secret format.",
    );
    process.exitCode = code ?? 1;
  } else console.log("Secrets updated.");
});
