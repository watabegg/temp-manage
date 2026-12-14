import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

// The fake cf reads --file exactly as cf 1.1.0 does. Fixtures stay in memory.
const fakeCf = `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args.slice(0,3).join(' ') !== 'workers secrets bulk-edit') process.exit(2);
const body = JSON.parse(readFileSync(args[args.indexOf('--file')+1], 'utf8'));
const names = Object.keys(body.secrets);
if (names.length !== 1) process.exit(3);
const s = body.secrets[names[0]];
if (s.name !== names[0] || s.type !== 'secret_text' || typeof s.text !== 'string') process.exit(4);
if (args.some(a => a.includes(s.text))) process.exit(5);
console.log('CLI may echo request: ' + s.text);
console.error('CLI may echo request: ' + s.text);
if (process.env.FAKE_CF_FAIL === '1') process.exit(7);
`;

async function run(mode, kind, values, fail = false) {
  const dir = await mkdtemp(join(tmpdir(), "climate-secrets-test-"));
  try {
    await writeFile(join(dir, "cf"), fakeCf, { mode: 0o700 });
    const child = spawn(process.execPath, ["scripts/secrets.mjs", mode, kind], {
      cwd: new URL("../", import.meta.url),
      env: {
        ...process.env,
        PATH: dir + ":" + process.env.PATH,
        FAKE_CF_FAIL: fail ? "1" : "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (b) => {
      stdout += b;
    });
    child.stderr.on("data", (b) => {
      stderr += b;
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(values));
    const code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    return { code, stdout, stderr };
  } finally {
    await rm(dir, { recursive: true });
  }
}

for (const mode of ["staging", "production"]) {
  for (const [kind, name] of [
    ["climate", "APP_TOKEN"],
    ["gateway", "SWITCHBOT_TOKEN"],
  ]) {
    test(`${mode} ${kind}: cf --file reads an anonymous pipe and a complete secret object`, async () => {
      const value = "fixture-" + crypto.randomUUID();
      const result = await run(mode, kind, { [name]: value });
      assert.equal(result.code, 0);
      assert.equal(result.stdout, "Secrets updated.\n");
      assert.equal(result.stderr, "");
      assert.ok(!JSON.stringify(result).includes(value));
    });
  }
}
test("cf failure preserves exit status and suppresses echoed request material", async () => {
  const value = "fixture-" + crypto.randomUUID();
  const result = await run(
    "production",
    "gateway",
    { SWITCHBOT_SECRET: value },
    true,
  );
  assert.equal(result.code, 7);
  assert.match(result.stderr, /Secret upload failed/);
  assert.ok(!JSON.stringify(result).includes(value));
});
