import { expect, it } from "vitest";
import {
  estimateCoast,
  unobservedOffIntervals,
  projectCoast,
  trainThermalModel,
  learnSteadyOffsets,
} from "../src/domain/thermal";
import type { ThermalSample } from "../src/domain/optimizer-types";
import type { Weather, CommandRecord } from "../src/generated/contracts";
import { DEFAULT_SETTINGS, MINUTE, iso } from "../src/domain/types";
import { reading } from "./harness";

const now = Date.parse("2026-12-16T16:00:00Z"); // 01:00 JST
const coast = { leakPerMinute: 0.0042, usedMinutes: 120 };
const weather = (outdoorC: number, at = now): Weather => ({
  fetchedAt: iso(at),
  sourceTime: iso(at),
  temperatureC: outdoorC,
  relativeHumidityPct: 50,
  source: "open_meteo_model",
  forecast: [60, 120, 180, 240].map((m) => ({
    at: iso(at + m * MINUTE),
    temperatureC: outdoorC,
  })),
});
function samples(
  mode: "heat" | "cool" = "heat",
  power: "on" | "off" = "on",
  leak = 0.0042,
): ThermalSample[] {
  return Array.from({ length: 25 }, (_, i) => ({
    at: now + i * 5 * MINUTE,
    indoorC:
      mode === "heat"
        ? 1 + 22.5 * Math.exp(-leak * i * 5)
        : 39 - 22.5 * Math.exp(-leak * i * 5),
    outdoorC: mode === "heat" ? 1 : 39,
    power,
    mode: power === "on" ? mode : null,
    setpointC: power === "on" ? (mode === "heat" ? 24 : 16) : null,
    minutesSinceCommand: 180 + i * 5,
  }));
}
it.each(["heat", "cool"] as const)(
  "detects hidden %s OFF, fits coast and excludes active fit and offset contamination",
  (mode) => {
    const points = samples(mode);
    expect(unobservedOffIntervals(points)).toHaveLength(1);
    expect(estimateCoast(points)?.leakPerMinute).toBeCloseTo(0.0042, 5);
    expect(estimateCoast(points)?.usedMinutes).toBe(115);
    expect(trainThermalModel(points, now).metrics.sampleHours[mode]).toBe(0);
    const command = {
      result: "api_accepted",
      dispatchedAt: iso(now - 180 * MINUTE),
      preparedAt: iso(now - 180 * MINUTE),
      commandGeneration: 1,
      desiredState: { power: "on", mode, setpointC: mode === "heat" ? 24 : 16 },
    } as CommandRecord;
    const sensors = Array.from({ length: 121 }, (_, i) =>
      reading(
        mode === "heat"
          ? 1 + 22.5 * Math.exp(-0.0042 * i)
          : 39 - 22.5 * Math.exp(-0.0042 * i),
        now + i * MINUTE + (i % 2 ? 400 : 0),
      ),
    );
    expect(
      learnSteadyOffsets(sensors, [command], now + 120 * MINUTE, {
        heat: 0.4,
        cool: -0.4,
      }),
    ).toEqual({ heat: 0.4, cool: -0.4 });
  },
);
it("ignores changes of setting, reversals, insufficient duration, small outdoor distance and invalid leak", () => {
  expect(estimateCoast(samples().slice(0, 12))).toBeNull();
  expect(estimateCoast(samples("heat", "off", 0.03))).toBeNull();
  const near = samples("heat", "off").map((s) => ({
    ...s,
    indoorC: s.outdoorC + 2,
  }));
  expect(estimateCoast(near)).toBeNull();
  const changed = samples().map((s, i) => ({
    ...s,
    setpointC: i < 8 ? 24 : i < 16 ? 25 : 26,
  }));
  expect(unobservedOffIntervals(changed)).toEqual([]);
  const oscillating = samples().map((s, i) => ({
    ...s,
    indoorC: 23 - (i % 3),
  }));
  expect(unobservedOffIntervals(oscillating)).toEqual([]);
});
it("uses a duration-weighted median of interval fits rather than five-minute rates", () => {
  const first = samples("heat", "off");
  const outlier = samples("heat", "off", 0.015)
    .slice(0, 5)
    .map((s) => ({ ...s, at: s.at + 180 * MINUTE }));
  expect(estimateCoast([...first, ...outlier])?.leakPerMinute).toBeCloseTo(
    0.0042,
    5,
  );
});
it("requires all three hours of forecast and a valid independent coast estimate", () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.comfortBands.heat.sleep = { minC: 18, maxC: 22 };
  const good = weather(17);
  expect(projectCoast(coast, 21.8, good, settings, now).safeForOff).toBe(true);
  for (const invalid of [
    undefined,
    { ...coast, leakPerMinute: 0 },
    { ...coast, leakPerMinute: NaN },
    { ...coast, leakPerMinute: 0.021 },
    { ...coast, usedMinutes: 59 },
  ])
    expect(projectCoast(invalid, 21.8, good, settings, now).safeForOff).toBe(
      false,
    );
  expect(
    projectCoast(
      coast,
      21.8,
      { ...good, forecast: good.forecast.slice(0, 2) },
      settings,
      now,
    ).safeForOff,
  ).toBe(false);
  expect(projectCoast(coast, 21.8, null, settings, now).safeForOff).toBe(false);
});
it("checks the exact band transition, including the last minute before it", () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.comfortBands.heat = {
    day: { minC: 20, maxC: 24 },
    sleep: { minC: 18, maxC: 22 },
  };
  const at = Date.parse("2026-12-16T21:02:00Z"); // 06:02, wake at 08:00
  settings.sleep.end = "08:00";
  const result = projectCoast(coast, 21.8, weather(17, at), settings, at);
  expect(result.safeForOff).toBe(false);
  expect(result.minutesToBandExit).toBe(118);
});
it("ignores the excess side of each band and mirrors cooling", () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  expect(projectCoast(coast, 30, weather(20), settings, now).safeForOff).toBe(
    true,
  );
  settings.season = "cool";
  settings.comfortBands.cool.sleep = { minC: 26, maxC: 30 };
  expect(projectCoast(coast, 20, weather(17), settings, now).safeForOff).toBe(
    true,
  );
  expect(projectCoast(coast, 28, weather(40), settings, now).safeForOff).toBe(
    false,
  );
});

it("keeps running on cold nights even when the estimate or the forecast is too kind", () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.comfortBands.heat.sleep = { minC: 18, maxC: 22 };
  const safe = (leakPerMinute: number, indoorC: number, w: Weather) =>
    projectCoast({ ...coast, leakPerMinute }, indoorC, w, settings, now)
      .safeForOff;
  // 9 C now, 17 C forecast.
  expect(safe(0.0042, 21.8, { ...weather(17), temperatureC: 9 })).toBe(false);
  // Learned from weak heating or noise.
  for (const outdoorC of [-5, 1, 5, 10])
    for (const leak of [0.0001, 0.0008, 0.002])
      expect(safe(leak, 23.8, weather(outdoorC))).toBe(false);
  expect(safe(0.0042, 21.8, weather(17))).toBe(true);
});
