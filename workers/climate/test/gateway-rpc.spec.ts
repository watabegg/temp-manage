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

it("Climate records gateway_unconfigured from a separate Gateway Worker RPC in GET /v1/events", () =>
  harness(async (service, ports, clock) => {
    const bindings = env as Env & { UNCONFIGURED_GATEWAY: Env["GATEWAY"] };
    ports.sensor = sensorPort({ GATEWAY: bindings.UNCONFIGURED_GATEWAY });
    await service.tick(clock.now);
    const response = await createHomeApp(service).fetch(
      new Request("https://home/v1/events"),
    );
    const events = (await response.json()) as { items: unknown[] };
    expect(events.items).toContainEqual({
      type: "notification",
      data: expect.objectContaining({
        messageJa: "sensor_fetch_failed: gateway_unconfigured",
      }),
    });
    expect(V.EventsResponse(events)).toBe(true);
  }));
