import { describe, it, expect } from "vitest";
import {
  buildOptimizerContext,
  MAX_OPTIMIZER_CONTEXT_CHARS,
  type OptimizerContextInput,
} from "../src/domain/decision-context";
import { DEFAULT_SETTINGS, MINUTE, iso } from "../src/domain/types";
import type { CommandRecord } from "../src/generated/contracts";

const now = Date.parse("2026-12-15T14:30:00Z"); // 23:30 JST
const input = (
  overrides: Partial<OptimizerContextInput> = {},
): OptimizerContextInput => ({
  now,
  settings: structuredClone(DEFAULT_SETTINGS),
  sensor: { temperatureC: 22, relativeHumidityPct: 45 },
  history: [],
  slopeCPerMinute: -0.02,
  weather: null,
  lastCommand: null,
  commandsLastHour: 1,
  model: null,
  candidates: [
    { id: "hold", action: "hold", desired: null, projection: null },
    {
      id: "weaker",
      action: "set",
      basis: "energy",
      desired: { power: "on", mode: "heat", setpointC: 21, fan: "auto" },
      projection: {
        minC: 22,
        maxC: 22,
        t15C: 22,
        t30C: 21.9,
        t60C: 21.5,
        uncertaintyC: 0.3,
        minutesToBandExit: null,
        relativeEnergy: 0.7,
      },
    },
  ],
  ...overrides,
});
function command(power: "on" | "off" = "on"): CommandRecord {
  return {
    requestId: "request",
    commandId: "command",
    result: "api_accepted",
    messageJa: "受付済み",
    source: "automatic",
    desiredState: { power, mode: "heat", setpointC: 22, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(now - 21 * MINUTE),
    dispatchedAt: iso(now - 20 * MINUTE),
    completedAt: iso(now - 20 * MINUTE),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: 1,
  };
}
describe("optimizer context", () => {
  it("uses JST and computes the next band across a date boundary", () => {
    const c = buildOptimizerContext(input());
    expect(c.now).toBe("2026-12-15T23:30:00.000+09:00");
    expect(c.band).toEqual({ minC: 20, maxC: 24 });
    expect(c.nextBand).toEqual({ band: { minC: 20, maxC: 23 }, inMinutes: 30 });
    expect(c.sleep).toEqual({ active: false, remainingMinutes: null });
  });
  it.each([
    ["2026-12-15T15:00:00Z", true, 480],
    ["2026-12-15T22:59:30Z", true, 0.5],
    ["2026-12-15T23:00:00Z", false, 960],
  ])(
    "handles exact and fractional sleep transitions at %s",
    (at, active, minutes) => {
      const c = buildOptimizerContext(input({ now: Date.parse(at) }));
      expect(c.sleep.active).toBe(active);
      expect(c.sleep.remainingMinutes).toBe(active ? minutes : null);
      expect(c.nextBand?.inMinutes).toBe(minutes);
      expect(c.budget.quiet).toBe(active);
    },
  );
  it("handles overnight and daytime sleep schedules", () => {
    const i = input();
    i.settings.sleep = { ...i.settings.sleep, start: "23:00", end: "07:00" };
    let c = buildOptimizerContext(i);
    expect(c.sleep).toEqual({ active: true, remainingMinutes: 450 });
    expect(c.nextBand?.inMinutes).toBe(450);
    i.settings.sleep = { ...i.settings.sleep, start: "13:00", end: "14:00" };
    i.now = Date.parse("2026-12-15T03:30:00Z");
    c = buildOptimizerContext(i);
    expect(c.nextBand?.inMinutes).toBe(30);
    expect(c.sleep.active).toBe(false);
    i.now += 60 * MINUTE;
    c = buildOptimizerContext(i);
    expect(c.sleep).toEqual({ active: true, remainingMinutes: 30 });
  });
  it("reports no next band when the band never changes", () => {
    const i = input();
    i.settings.comfortBands.heat.sleep = {
      ...i.settings.comfortBands.heat.day,
    };
    expect(buildOptimizerContext(i).nextBand).toBeNull();
    i.settings.sleep.end = i.settings.sleep.start;
    i.settings.comfortBands.heat.sleep.maxC = 23;
    expect(buildOptimizerContext(i).nextBand).toBeNull();
  });
  it("averages the last hour into twelve five-minute samples and removes invalid points", () => {
    const i = input({
      history: [
        ...Array.from({ length: 180 }, (_, index) => ({
          at: iso(now - index * MINUTE),
          temperatureC: index,
        })).reverse(),
        { at: iso(now + MINUTE), temperatureC: 1000 },
        { at: "invalid", temperatureC: 1000 },
        { at: iso(now), temperatureC: NaN },
      ],
    });
    const c = buildOptimizerContext(i);
    expect(c.room.history).toHaveLength(12);
    expect(c.room.history[0]).toEqual({
      at: "2026-12-15T22:35:00.000+09:00",
      temperatureC: 57,
    });
    expect(c.room.history[11]).toEqual({
      at: "2026-12-15T23:30:00.000+09:00",
      temperatureC: 2,
    });
  });
  it("sends only one forecast per hour for the next six hours", () => {
    const i = input({
      weather: {
        fetchedAt: iso(now),
        sourceTime: iso(now),
        temperatureC: 5,
        relativeHumidityPct: 60,
        source: "open_meteo_model",
        forecast: Array.from({ length: 200 }, (_, index) => ({
          at: iso(now + (index - 2) * 30 * MINUTE),
          temperatureC: index,
        })).reverse(),
      },
    });
    const c = buildOptimizerContext(i);
    expect(c.outdoor.temperatureC).toBe(5);
    expect(c.outdoor.forecast).toHaveLength(6);
    expect(c.outdoor.forecast[0]).toEqual({
      at: "2026-12-16T00:00:00.000+09:00",
      temperatureC: 3,
    });
    expect(c.outdoor.forecast[5]?.at).toBe("2026-12-16T05:00:00.000+09:00");
  });
  it("represents accepted commands as estimates and respects explicit uncertainty", () => {
    const i = input({ lastCommand: command() });
    expect(buildOptimizerContext(i).ac).toEqual({
      power: "on",
      mode: "heat",
      setpointC: 22,
      minutesSinceCommand: 20,
      confidence: "likely",
    });
    i.acConfidence = "uncertain";
    expect(buildOptimizerContext(i).ac.confidence).toBe("uncertain");
    i.lastCommand = command("off");
    expect(buildOptimizerContext(i).ac).toMatchObject({
      power: "off",
      mode: null,
      setpointC: null,
    });
    i.lastCommand.result = "outcome_unknown";
    expect(buildOptimizerContext(i).ac).toMatchObject({
      power: "unknown",
      confidence: "uncertain",
    });
    i.lastCommand.dispatchedAt = iso(now + MINUTE);
    expect(buildOptimizerContext(i).ac.minutesSinceCommand).toBeNull();
  });
  it("keeps the fourth hourly send for comfort needs", () => {
    expect(
      buildOptimizerContext(input()).budget.remainingOptionalCommands,
    ).toBe(2);
    expect(
      buildOptimizerContext(input({ commandsLastHour: 3 })).budget
        .remainingOptionalCommands,
    ).toBe(0);
    expect(
      buildOptimizerContext(input({ commandsLastHour: 5 })).budget
        .remainingOptionalCommands,
    ).toBe(0);
  });
  it("uses null for missing measurements and learning for an absent model", () => {
    const c = buildOptimizerContext(
      input({ sensor: null, slopeCPerMinute: NaN }),
    );
    expect(c.room.temperatureC).toBeNull();
    expect(c.room.relativeHumidityPct).toBeNull();
    expect(c.room.slopeCPerMinute).toBeNull();
    expect(c.ac.power).toBe("unknown");
    expect(c.ac.minutesSinceCommand).toBeNull();
    expect(c.model).toEqual({
      status: "learning",
      mae30C: null,
      p90At60C: null,
    });
  });
  it("copies only prompt facts and stays below 16000 characters for dense input", () => {
    const i = input({
      lastCommand: command(),
      history: Array.from({ length: 10000 }, (_, index) => ({
        at: iso(now - index * MINUTE),
        temperatureC: 22,
      })),
    });
    Object.assign(i.settings, { privateMarker: "not-for-the-prompt" });
    Object.assign(i.candidates[1]!.projection!, {
      privateMarker: "not-for-the-prompt",
    });
    const original = structuredClone(i);
    const c = buildOptimizerContext(i);
    expect(JSON.stringify(c).length).toBeLessThanOrEqual(
      MAX_OPTIMIZER_CONTEXT_CHARS,
    );
    expect(JSON.stringify(c)).not.toContain("not-for-the-prompt");
    expect(c).not.toHaveProperty("settings");
    expect(c).not.toHaveProperty("lastCommand");
    expect(c.candidates[1]).toMatchObject({
      id: "weaker",
      setpointC: 21,
      basis: "energy",
      projection: { relativeEnergy: 0.7 },
    });
    expect(i).toEqual(original);
  });
  it("rejects an oversized complete snapshot without dropping candidates", () => {
    const i = input();
    i.candidates = Array.from({ length: 500 }, () => ({ ...i.candidates[1]! }));
    expect(() => buildOptimizerContext(i)).toThrow(
      "optimizer_context_too_large",
    );
  });
});

it.each(["heat", "cool"] as const)(
  "provides steady temperatures even when all projections are null (%s)",
  (season) => {
    const i = input({
      lastCommand: command(),
      steadyOffsetC: season === "heat" ? 1.5 : -1.5,
    });
    i.settings.season = season;
    i.lastCommand!.desiredState.mode = season;
    i.candidates = i.candidates.map((candidate) => ({
      ...candidate,
      ...(candidate.desired
        ? { desired: { ...candidate.desired, mode: season } }
        : {}),
      projection: null,
    }));
    const context = buildOptimizerContext(i);
    expect(context.candidates[0]?.expectedSteadyC).toBe(
      season === "heat" ? 20.5 : 23.5,
    );
    expect(context.candidates[1]?.expectedSteadyC).toBe(
      season === "heat" ? 19.5 : 22.5,
    );
    expect(context.targetC).toBe(season === "heat" ? 21 : 27);
    expect(
      context.candidates.every((candidate) => candidate.projection === null),
    ).toBe(true);
  },
);
