import { describe, it, expect, vi, afterEach } from "vitest";
import { exports } from "cloudflare:workers";
import { sensorPort } from "../../climate/src/adapters/ports";
import {
  signature,
  command,
  sensorReading,
  switchbotRequest,
  GatewayRejection,
} from "../src/switchbot";
afterEach(() => vi.restoreAllMocks());
const on = {
  power: "on" as const,
  mode: "heat" as const,
  setpointC: 22,
  fan: "auto" as const,
};
describe("SwitchBot gateway boundary", () => {
  it("Climate sensorPort accepts a real Meter response through Gateway RPC", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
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
      }),
    );
    const reading = await sensorPort({ GATEWAY: exports.default }).read(
      new AbortController().signal,
    );
    expect(reading).toMatchObject({
      temperatureC: 22.3,
      relativeHumidityPct: 45,
      batteryPct: 100,
      quality: "timestamp_unknown",
    });
  });
  it.each([
    [
      { statusCode: 190, body: { text: "private response" } },
      "gateway_rejected",
    ],
    [
      { statusCode: 100, body: { temperature: 100, humidity: 45 } },
      "invalid_sensor",
    ],
  ])("Gateway RPC returns only a safe failure reason", async (body, reason) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(body),
    );
    expect(await exports.default.getConfiguredMeterStatus()).toEqual({
      ok: false,
      reason,
    });
    await expect(
      sensorPort({ GATEWAY: exports.default }).read(
        new AbortController().signal,
      ),
    ).rejects.toThrow(reason);
  });
  it("T11 fixed independent HMAC vector", async () => {
    expect(
      await signature(
        "test-token",
        "test-secret",
        "1700000000000",
        "fixed-nonce",
      ),
    ).toBe("PT+65CgDgeaPQkE0dGVH+8cEY0nnQqHAYUDPZZbXVJQ=");
  });
  it("absolute setAll and turnOff mapping", () => {
    expect(command(on)).toEqual({
      command: "setAll",
      commandType: "command",
      parameter: "22,5,1,on",
    });
    expect(command({ ...on, mode: "cool", setpointC: 27 })).toEqual({
      command: "setAll",
      commandType: "command",
      parameter: "27,2,1,on",
    });
    expect(command({ ...on, power: "off" })).toEqual({
      command: "turnOff",
      commandType: "command",
      parameter: "default",
    });
  });
  it("T11 HTTP status and provider statusCode must both succeed", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    spy.mockResolvedValueOnce(
      new Response('{"statusCode":100,"body":{}}', { status: 503 }),
    );
    await expect(
      switchbotRequest(
        "token",
        "secret",
        "fixed",
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow("gateway_outcome_unknown");
    spy.mockResolvedValueOnce(
      Response.json({ statusCode: 190, body: { temperature: 0, humidity: 0 } }),
    );
    await expect(
      switchbotRequest(
        "token",
        "secret",
        "fixed",
        null,
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(GatewayRejection);
  });
  it("T11 no forged measurement timestamp, invalid values/offline are rejected", () => {
    expect(sensorReading({ temperature: 22, humidity: 45 }, 0)).toMatchObject({
      fetchedAt: "1970-01-01T00:00:00.000Z",
      measuredAt: null,
      providerEventAt: null,
      quality: "timestamp_unknown",
      batteryPct: null,
    });
    for (const value of [
      { temperature: NaN, humidity: 45 },
      { temperature: 100, humidity: 45 },
      { temperature: 22, humidity: 101 },
      { temperature: 22, humidity: 45, online: false },
    ])
      expect(() => sensorReading(value, 0)).toThrow();
  });
  it("T18 T24 staging gateway refuses ON and OFF before network access", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await exports.default.sendConfiguredAcState("cmd_test", on)).toBe(
      "failed_definite",
    );
    expect(
      await exports.default.sendConfiguredAcState("cmd_test_off", {
        ...on,
        power: "off",
      }),
    ).toBe("failed_definite");
    expect(spy).not.toHaveBeenCalled();
  });
  it("T18 configured meter endpoint cannot receive caller-supplied deviceId or URL", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        statusCode: 100,
        body: { temperature: 22, humidity: 45 },
      }),
    );
    await exports.default.getConfiguredMeterStatus();
    expect(String(spy.mock.calls[0]![0])).toBe(
      "https://api.switch-bot.com/v1.1/devices/meter-fixed/status",
    );
  });
  it("T18 public fetch is always 404", async () => {
    expect((await exports.default.fetch("https://example.test/")).status).toBe(
      404,
    );
  });
});

it("unexpected sensor errors log only the component and allowlisted reason", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("private upstream failure"))
    .mockImplementationOnce(async () => Response.json({ statusCode: 190 }));
  await exports.default.getConfiguredMeterStatus();
  await exports.default.getConfiguredMeterStatus();
  expect(log.mock.calls).toEqual([
    ["sensor_unexpected", { component: "gateway", reason: "rpc_error" }],
  ]);
});
