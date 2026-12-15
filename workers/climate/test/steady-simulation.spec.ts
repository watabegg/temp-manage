import { expect, it, vi } from "vitest";
import { harness, reading, sync } from "./harness";
import {
  iso,
  MINUTE,
  type CommandRecord,
  type DesiredAcState,
} from "../src/domain/types";

const startAt = Date.parse("2026-12-16T14:00:00Z"); // 23:00 JST

type Scenario = {
  start: number;
  minutes: number;
  temperatureC: number;
  initial: DesiredAcState;
  manualAge?: number;
  season?: "heat" | "cool";
  solar?: boolean;
  weak?: boolean;
  remoteOffAt?: number;
};
async function simulate(scenario: Scenario) {
  return harness(
    async (service, ports, clock, repo) => {
      clock.now = scenario.start;
      const settings = repo.settings().values;
      settings.season = scenario.season ?? "heat";
      settings.comfortBands.heat = {
        day: { minC: 20, maxC: 24 },
        sleep: { minC: 18, maxC: 22 },
      };
      settings.comfortBands.cool = {
        day: { minC: 24, maxC: 28 },
        sleep: { minC: 26, maxC: 30 },
      };
      settings.sleep.allowPresenceExtension = true;
      repo.updateSettings(settings, 2);
      sync(service, "home", 2, clock.now);
      let sequence = 2;
      let temperature = scenario.temperatureC;
      let desired = scenario.initial;
      let actualOn = desired.power === "on";
      const at = iso(clock.now - (scenario.manualAge ?? 180) * MINUTE);
      const initial: CommandRecord = {
        requestId: "initial",
        commandId: "initial",
        source: "manual",
        result: "api_accepted",
        messageJa: "受付",
        desiredState: desired,
        decisionId: null,
        intentExpiresAt: null,
        preparedAt: at,
        dispatchedAt: at,
        completedAt: at,
        errorCode: null,
        controlRevision: 1,
        commandGeneration: 1,
      };
      repo.insertCommand("initial", "initial", initial);
      repo.mutate((runtime) => {
        runtime.lastCommand = initial;
        runtime.commandGeneration = 1;
        runtime.events.temperatureSide = null;
        runtime.events.temperatureSince = null;
      });
      const sends: Array<{ minute: number; desired: DesiredAcState }> = [];
      const temperatures: number[] = [];
      ports.sensor.read = vi.fn(async () =>
        reading(Math.round(temperature * 5) / 5, clock.now),
      );
      ports.ac.send = vi.fn(async (_id, next) => {
        desired = next;
        actualOn = desired.power === "on";
        sends.push({
          minute: (clock.now - scenario.start) / MINUTE,
          desired: next,
        });
        return "api_accepted" as const;
      });
      for (let minute = 0; minute <= scenario.minutes; minute++) {
        clock.now = scenario.start + minute * MINUTE;
        if (minute && minute % 30 === 0)
          sync(service, "home", ++sequence, clock.now);
        if (minute === scenario.remoteOffAt) actualOn = false;
        await service.tick(clock.now);
        temperatures.push(temperature);
        const cool = scenario.season === "cool";
        const outdoor = scenario.solar ? 18 : cool ? 39 : 1;
        const equilibrium = desired.setpointC + (cool ? 0.8 : -0.8);
        const passive = 0.0042 * (outdoor - temperature);
        // Solar adds passive heat gain; weak heating adds leakage with a 0.015 C/min drive cap.
        const rate = !actualOn
          ? passive
          : cool
            ? Math.max(-0.15, (equilibrium - temperature) / 25)
            : scenario.solar
              ? Math.max(0, (equilibrium - temperature) / 25) + passive
              : scenario.weak
                ? Math.min(
                    0.015,
                    Math.max(0, (equilibrium - temperature) / 25),
                  ) + passive
                : Math.min(0.15, (equilibrium - temperature) / 25);
        temperature += rate + (scenario.solar ? 0.06 : 0);
      }
      const off = sends.filter((send) => send.desired.power === "off").length;
      let previous = scenario.initial.power;
      let inversions = 0;
      for (const send of sends) {
        if (send.desired.power !== previous) inversions++;
        previous = send.desired.power;
      }
      console.info(
        "steady simulation",
        JSON.stringify({
          case: scenario.solar
            ? "solar"
            : scenario.weak
              ? "weak"
              : scenario.season === "cool"
                ? "cool"
                : scenario.manualAge === 0
                  ? "manual"
                  : scenario.initial.power === "off"
                    ? "recovery"
                    : "night",
          sends: sends.map((send) => [
            send.minute,
            send.desired.power,
            send.desired.setpointC,
          ]),
          off,
          inversions,
          minC: Math.min(...temperatures),
          maxC: Math.max(...temperatures),
        }),
      );
      return { sends, temperatures, off, inversions };
    },
    { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
  );
}
const on = (
  setpointC: number,
  mode: "heat" | "cool" = "heat",
): DesiredAcState => ({ power: "on", mode, setpointC, fan: "auto" });

it("HomeService.tick: 23:00–08:00 holds power across the midnight band change", async () => {
  const result = await simulate({
    start: startAt,
    minutes: 540,
    temperatureC: 23.3,
    initial: on(24),
  });
  expect(result.off).toBe(0);
  expect(result.inversions).toBe(0);
  expect(result.sends.length).toBeLessThanOrEqual(3);
  expect(
    result.sends.some(
      (send) => send.minute >= 60 && send.desired.setpointC === 20,
    ),
  ).toBe(true);
  for (const t of result.temperatures.slice(150, 540)) {
    expect(t).toBeGreaterThanOrEqual(18);
    expect(t).toBeLessThanOrEqual(22);
  }
});

it("HomeService.tick: 03:30 OFF/17.1 C recovers with one ON and no overshoot by 07:00", async () => {
  const result = await simulate({
    start: startAt + 270 * MINUTE,
    minutes: 210,
    temperatureC: 17.1,
    initial: { ...on(25), power: "off" },
  });
  expect(result.off).toBe(0);
  expect(result.inversions).toBe(1);
  expect(
    result.sends.filter((send) => send.desired.power === "on"),
  ).toHaveLength(1);
  expect(result.sends[0]!.desired.setpointC).toBe(20);
  expect(result.sends.length).toBeLessThanOrEqual(3);
  expect(Math.max(...result.temperatures)).toBeLessThanOrEqual(22);
  expect(result.temperatures.at(-1)).toBeGreaterThanOrEqual(18);
});

it("sleep manual 25 C ON returns to steady after the manual quiet period", async () => {
  const result = await simulate({
    start: startAt + 270 * MINUTE,
    minutes: 210,
    temperatureC: 21,
    initial: on(25),
    manualAge: 0,
  });
  expect(result.off).toBe(0);
  expect(result.inversions).toBe(0);
  expect(result.sends[0]).toEqual({ minute: 120, desired: on(20) });
  expect(result.temperatures.at(-1)).toBeLessThanOrEqual(22);
});

it("daytime solar gain eventually stops heating and does not restart within two hours", async () => {
  const result = await simulate({
    start: startAt + 660 * MINUTE,
    minutes: 300,
    temperatureC: 24.6,
    initial: on(22),
    solar: true,
  });
  expect(result.off).toBe(1);
  const stoppedAt = result.sends.find(
    (send) => send.desired.power === "off",
  )!.minute;
  expect(stoppedAt).toBeLessThanOrEqual(180);
  expect(
    result.sends.filter(
      (send) => send.minute > stoppedAt && send.minute <= stoppedAt + 120,
    ),
  ).toEqual([]);
});

it("cooling mirrors the sleep band change without a power reversal", async () => {
  const result = await simulate({
    start: startAt,
    minutes: 540,
    temperatureC: 24.7,
    initial: on(24, "cool"),
    season: "cool",
  });
  expect(result.off).toBe(0);
  expect(result.inversions).toBe(0);
  expect(result.sends.length).toBeLessThanOrEqual(3);
  for (const t of result.temperatures.slice(150, 540)) {
    expect(t).toBeGreaterThanOrEqual(26);
    expect(t).toBeLessThanOrEqual(30);
  }
});

it("weak heating at night retries once before strengthening and hourly at the bound", async () => {
  const result = await simulate({
    start: startAt + 270 * MINUTE,
    minutes: 210,
    temperatureC: 17.1,
    initial: { ...on(25), power: "off" },
    weak: true,
  });
  expect(result.off).toBe(0);
  expect(result.sends.map((s) => [s.minute, s.desired.setpointC])).toEqual([
    [5, 20],
    [20, 20],
    [40, 21],
    [60, 22],
    [120, 22],
    [180, 22],
  ]);
});

it("recovers from an unobserved remote OFF at the sleep ceiling", async () => {
  const result = await simulate({
    start: startAt + 90 * MINUTE,
    minutes: 180,
    temperatureC: 21.2,
    initial: on(22),
    manualAge: 0,
    remoteOffAt: 10,
  });
  expect(Math.min(...result.temperatures)).toBeLessThan(18);
  expect(result.sends[0]?.desired).toEqual(on(22));
  expect(result.temperatures.at(-1)).toBeGreaterThanOrEqual(18);
  expect(result.temperatures.at(-1)).toBeLessThanOrEqual(22);
  expect(result.off).toBe(0);
});
