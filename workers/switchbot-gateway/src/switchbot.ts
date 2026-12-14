import type {
  DesiredAcState,
  SensorReading,
} from "../../climate/src/domain/types";
import { boundedJson, object, number } from "../../climate/src/adapters/io";
export async function signature(
  token: string,
  secret: string,
  t: string,
  nonce: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.sign(
          "HMAC",
          key,
          new TextEncoder().encode(token + t + nonce),
        ),
      ),
    ),
  );
}
export function command(desired: DesiredAcState): {
  command: string;
  commandType: "command";
  parameter: string;
} {
  return desired.power === "off"
    ? { command: "turnOff", commandType: "command", parameter: "default" }
    : {
        command: "setAll",
        commandType: "command",
        parameter: `${desired.setpointC},${desired.mode === "heat" ? 5 : 2},1,on`,
      };
}
export async function switchbotRequest(
  token: string,
  secret: string,
  deviceId: string,
  body: ReturnType<typeof command> | null,
  signal: AbortSignal,
): Promise<unknown> {
  if (
    !/^[A-Za-z0-9_-]{1,128}$/.test(deviceId) ||
    deviceId === "UNCONFIGURED" ||
    !token ||
    !secret
  )
    throw new Error("gateway_unconfigured");
  const t = String(Date.now()),
    nonce = crypto.randomUUID(),
    sign = await signature(token, secret, t, nonce);
  const response = await fetch(
    `https://api.switch-bot.com/v1.1/devices/${deviceId}/${body ? "commands" : "status"}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: token,
        sign,
        t,
        nonce,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal,
    },
  );
  // A definite HTTP/JSON rejection is distinguishable from an interrupted transport.
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status >= 500 || response.status === 408)
      throw new Error("gateway_outcome_unknown");
    throw new GatewayRejection();
  }
  const json = object(await boundedJson(response));
  if (json.statusCode !== 100) {
    if (body && ![151, 152, 160, 161, 171].includes(Number(json.statusCode)))
      throw new Error("gateway_outcome_unknown");
    throw new GatewayRejection();
  }
  return json.body;
}
export class GatewayRejection extends Error {
  constructor() {
    super("gateway_rejected");
  }
}
export function sensorReading(body: unknown, now: number): SensorReading {
  const x = object(body);
  if (x.online === false || x.offline === true)
    throw new Error("sensor_offline");
  return {
    id: crypto.randomUUID(),
    fetchedAt: new Date(now).toISOString(),
    providerEventAt: null,
    measuredAt: null,
    temperatureC: number(x.temperature, -50, 60),
    relativeHumidityPct: number(x.humidity, 0, 100),
    batteryPct: x.battery === undefined ? null : number(x.battery, 0, 100),
    quality: "timestamp_unknown",
  };
}
