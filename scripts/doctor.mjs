#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("../", import.meta.url));
export async function configurations() {
  const climate = (await import("../workers/climate/cloudflare.config.ts"))
    .default;
  const gateway = (
    await import("../workers/switchbot-gateway/cloudflare.config.ts")
  ).default;
  const result = {};
  for (const mode of ["staging", "production"]) {
    const c = climate({ mode, isPreview: false }).worker,
      g = gateway({ mode, isPreview: false }).worker;
    assert.notEqual(c.name, g.name);
    assert.equal(c.env.GATEWAY.worker, g.name);
    assert.equal(c.env.HOME.worker, c.name);
    assert.equal(c.exports.Home.storage, "sqlite");
    assert.equal(g.workersDev, false);
    assert.equal(g.previewUrls, false);
    assert.equal(g.domains?.length ?? 0, 0);
    assert.equal(g.triggers?.length ?? 0, 0);
    assert.equal(
      c.env.ACTUATION_MODE.value,
      mode === "staging" ? "fake" : "live",
    );
    assert.equal(
      g.env.ACTUATION_MODE.value,
      mode === "staging" ? "fake" : "live",
    );
    assert.deepEqual(
      c.triggers,
      mode === "staging" ? [] : [{ type: "scheduled", schedule: "* * * * *" }],
    );
    result[mode] = {
      climate: c.name,
      gateway: g.name,
      homeNamespaceWorker: c.env.HOME.worker,
      actuation: c.env.ACTUATION_MODE.value,
      secrets: {
        climate: Object.keys(c.env).filter((k) => c.env[k].type === "secret"),
        gateway: Object.keys(g.env).filter((k) => g.env[k].type === "secret"),
      },
    };
  }
  assert.notEqual(result.staging.climate, result.production.climate);
  assert.notEqual(result.staging.gateway, result.production.gateway);
  return result;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cf = spawnSync("cf", ["--version"], { cwd: root, encoding: "utf8" });
  const report = {
    node: process.version,
    cf: cf.status === 0 ? cf.stdout.trim() : "UNAVAILABLE",
    configuration: await configurations(),
    externalApis: "NOT_RUN",
    deployment: "NOT_RUN",
    secrets: "NOT_READ_OR_SET",
  };
  console.log(JSON.stringify(report, null, 2));
  if (cf.status !== 0) process.exitCode = 1;
}
