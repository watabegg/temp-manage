import type { SensorReading, SettingsValues } from "./types";
import { MINUTE } from "./types";
import { sleepWindow } from "./time";
export type EventState = {
  temperatureSince: number | null;
  temperatureSide: "low" | "high" | null;
  humiditySince: number | null;
  lastHumidityEvent: number;
  lastTemperatureEvent: number;
  lastTrendEvent: number;
};
export const emptyEvents = (): EventState => ({
  temperatureSince: null,
  temperatureSide: null,
  humiditySince: null,
  lastHumidityEvent: 0,
  lastTemperatureEvent: 0,
  lastTrendEvent: 0,
});
export function detectEvents(
  state: EventState,
  sensor: SensorReading | null,
  rows: SensorReading[],
  now: number,
  settings: SettingsValues,
): { triggers: string[]; dwellMinutes: number } {
  const triggers: string[] = [];
  if (
    !sensor ||
    sensor.quality === "invalid" ||
    now - Date.parse(sensor.fetchedAt) > 2 * MINUTE
  ) {
    state.temperatureSince = null;
    state.temperatureSide = null;
    return { triggers, dwellMinutes: 0 };
  }
  const band =
      settings.comfortBands[settings.season][
        sleepWindow(now, settings).active ? "sleep" : "day"
      ],
    t = sensor.temperatureC;
  const side = t < band.minC ? "low" : t > band.maxC ? "high" : null;
  if (side && side !== state.temperatureSide) {
    state.temperatureSince = now;
    state.temperatureSide = side;
  }
  if (
    !side &&
    ((state.temperatureSide === "low" && t >= band.minC + 0.5) ||
      (state.temperatureSide === "high" && t <= band.maxC - 0.5))
  ) {
    state.temperatureSince = null;
    state.temperatureSide = null;
  }
  const dwell =
    state.temperatureSince === null
      ? 0
      : (now - state.temperatureSince) / MINUTE;
  if (side && dwell >= 5 && now - state.lastTemperatureEvent >= 10 * MINUTE) {
    triggers.push("temperature_dwell");
    state.lastTemperatureEvent = now;
  }
  const rh = sensor.relativeHumidityPct;
  if (rh < 35 || rh > 65) state.humiditySince ??= now;
  else state.humiditySince = null;
  const old = rows.find(
    (r) =>
      now - Date.parse(r.fetchedAt) >= 10 * MINUTE &&
      now - Date.parse(r.fetchedAt) <= 11 * MINUTE,
  );
  if (
    ((state.humiditySince !== null &&
      now - state.humiditySince >= 15 * MINUTE) ||
      (old && Math.abs(rh - old.relativeHumidityPct) >= 10)) &&
    now - state.lastHumidityEvent >= 30 * MINUTE
  ) {
    triggers.push("humidity");
    state.lastHumidityEvent = now;
  }
  return { triggers, dwellMinutes: side ? dwell : 0 };
}
