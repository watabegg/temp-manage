import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { sensorPort, type Env } from "../src/adapters/ports";
import * as V from "../src/generated/validators";
import { harness } from "./harness";
import { createHomeApp } from "../src/http/router";

it("Cron Home collects a real Meter response over Climate to Gateway Service Binding RPC", async () => {
  const home = (env as Env).HOME.getByName(crypto.randomUUID());
  await home.tick(Date.now());
  const response = await home.fetch("https://home/v1/status");
  const status = (await response.json()) as {
    sensor: unknown;
    diagnostics: { lastSensorFetchAt: string | null };
  };
  expect(status.sensor).toMatchObject({
    temperatureC: 22.3,
    relativeHumidityPct: 45,
    batteryPct: 100,
    quality: "timestamp_unknown",
    measuredAt: null,
  });
  expect(status.diagnostics.lastSensorFetchAt).not.toBeNull();
  expect(V.Status(status)).toBe(true);
});

it("Climate records gateway_unconfigured from a separate Gateway Worker RPC only in diagnostics", () =>
  harness(async (service, ports, clock, repo) => {
    const bindings = env as Env & { UNCONFIGURED_GATEWAY: Env["GATEWAY"] };
    ports.sensor = sensorPort({ GATEWAY: bindings.UNCONFIGURED_GATEWAY });
    await service.tick(clock.now);
    const response = await createHomeApp(service).fetch(
      new Request("https://home/v1/events"),
    );
    const events = (await response.json()) as { items: unknown[] };
    expect(
      repo.jobs("diagnostic").map((job) => JSON.parse(job.data_json)),
    ).toContainEqual(
      expect.objectContaining({ reason: "gateway_unconfigured" }),
    );
    expect(events.items).not.toContainEqual(
      expect.objectContaining({ type: "notification" }),
    );
    expect(V.EventsResponse(events)).toBe(true);
  }));

it("Vite Climate bundle runs Ajv CJS string and date validators in workerd without nodejs_compat", async () => {
  const { BUNDLED } = env as Env & { BUNDLED: Fetcher };
  const post = async (path: string, body: unknown) =>
    (
      await BUNDLED.fetch("https://home/v1/" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer fixture-only-not-a-real-token",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      })
    ).status;
  expect(
    await post("device/register", {
      installEpoch: "bundle",
      notificationDestination: null,
    }),
  ).toBe(200);
  const pause = {
    requestId: "bundle_pause",
    action: "pause",
    pausedUntil: null,
    clientCreatedAt: new Date().toISOString(),
  };
  expect(await post("control/session", pause)).toBe(200);
  expect(
    await post("control/session", { ...pause, clientCreatedAt: "bad" }),
  ).toBe(400);
  expect(
    await post("device/register", {
      installEpoch: "x".repeat(129),
      notificationDestination: null,
    }),
  ).toBe(400);
});
