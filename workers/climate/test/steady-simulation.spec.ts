import { expect, it, vi } from "vitest";
import { harness, markCurrentBand, reading, sync } from "./harness";
import {
  iso,
  MINUTE,
  type CommandRecord,
  type DesiredAcState,
} from "../src/domain/types";

import { trainThermalModel } from "../src/domain/thermal";
import { loadThermalModel } from "../src/home/thermal-store";
import type { Weather } from "../src/generated/contracts";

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
  outdoorC?: number;
  leak?: number;
  coastLeak?: number;
  offset?: number;
  forecastMinutes?: number;
  aiFailure?: boolean;
  quiet?: boolean;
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
      if (scenario.coastLeak !== undefined) {
        const model = trainThermalModel([], clock.now);
        model.coast = { leakPerMinute: scenario.coastLeak, usedMinutes: 120 };
        model.steadyOffsetsC = {
          heat: scenario.offset ?? 1,
          cool: -(scenario.offset ?? 1),
        };
        repo.put("optimizer_state", model.version, model.trainedAt, model);
        repo.mutate((r) => {
          r.lastThermalTrainingHour = Math.floor(clock.now / (60 * MINUTE));
        });
      }
      if (scenario.outdoorC !== undefined) {
        const forecast = (): Weather => ({
          sourceTime: iso(clock.now),
          fetchedAt: iso(clock.now),
          temperatureC: scenario.outdoorC!,
          relativeHumidityPct: 50,
          source: "open_meteo_model",
          forecast: Array.from(
            { length: (scenario.forecastMinutes ?? 360) / 60 },
            (_, i) => ({
              at: iso(clock.now + (i + 1) * 60 * MINUTE),
              temperatureC: scenario.outdoorC!,
            }),
          ),
        });
        const weather = forecast();
        repo.put("weather", "initial-weather", weather.fetchedAt, weather);
        repo.mutate((r) => {
          r.lastWeatherAt = weather.fetchedAt;
        });
        ports.weather.read = vi.fn(async () => forecast());
      }
      if (scenario.aiFailure)
        Object.assign(service.env, {
          AI: {
            run: vi.fn(async () => {
              throw new Error("fixture AI failure");
            }),
          },
        });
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
      markCurrentBand(repo, clock.now);
      const sends: Array<{ minute: number; desired: DesiredAcState }> = [];
      const temperatures: number[] = [];
      const hourlyCoast: Array<{ minute: number; leak: number | null }> = [];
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
        if (minute % 60 === 0)
          hourlyCoast.push({
            minute,
            leak: loadThermalModel(repo)?.coast?.leakPerMinute ?? null,
          });
        const cool = scenario.season === "cool";
        const outdoor =
          scenario.outdoorC ?? (scenario.solar ? 18 : cool ? 39 : 1);
        const equilibrium =
          desired.setpointC + (cool ? 1 : -1) * (scenario.offset ?? 0.8);
        const passive = (scenario.leak ?? 0.0042) * (outdoor - temperature);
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
      if (!scenario.quiet)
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
            coast: loadThermalModel(repo)?.coast,
            coastAt120: hourlyCoast.find((p) => p.minute === 120)?.leak,
          }),
        );
      const outsideMinutes = temperatures
        .slice(0, scenario.minutes)
        .filter((t, i) => {
          const localHour = new Date(
            scenario.start + i * MINUTE + 9 * 60 * MINUTE,
          ).getUTCHours();
          const band =
            settings.comfortBands[settings.season][
              localHour < 8 ? "sleep" : "day"
            ];
          return t < band.minC || t > band.maxC;
        }).length;
      const changes = sends.filter(
        (send, i) =>
          send.desired.power !==
          (i ? sends[i - 1]!.desired.power : scenario.initial.power),
      );
      // No repeated power cycle in less than two hours; ON itself is also protected for two hours.
      for (let i = 1; i < changes.length; i++) {
        expect(
          changes[i]!.minute - changes[i - 1]!.minute,
        ).toBeGreaterThanOrEqual(120);
        if (i >= 2)
          expect(
            changes[i]!.minute - changes[i - 2]!.minute,
          ).toBeGreaterThanOrEqual(120);
      }
      return {
        sends,
        temperatures,
        off,
        inversions,
        outsideMinutes,
        hourlyCoast,
        coast: loadThermalModel(repo)?.coast,
      };
    },
    {
      ACTUATION_MODE: "live",
      OPTIMIZER_MODE: scenario.aiFailure ? "ai" : "rules",
    },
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

it.each(Array.from({ length: 16 }, (_, i) => i - 5))(
  "learned coast never stops on a cold %s C night",
  async (outdoorC) => {
    const result = await simulate({
      start: startAt + 60 * MINUTE,
      minutes: 480,
      temperatureC: 21.8,
      initial: on(20),
      outdoorC,
      coastLeak: 0.0042,
    });
    expect(result.off).toBe(0);
    expect(result.inversions).toBe(0);
  },
);
it("17 C night stops exactly once, without repeated cycling", async () => {
  const result = await simulate({
    start: startAt + 60 * MINUTE,
    minutes: 480,
    temperatureC: 21.8,
    initial: on(20),
    outdoorC: 17,
    coastLeak: 0.0042,
  });
  expect(result.off).toBe(1);
  expect(result.inversions).toBeLessThanOrEqual(2);
});
it.each([0.0042, 0.0021])(
  "19 C daytime coast stays comfortable for three hours (estimated leak %s)",
  async (coastLeak) => {
    const result = await simulate({
      start: startAt + 600 * MINUTE,
      minutes: 1440,
      temperatureC: 23.8,
      initial: on(24),
      outdoorC: 19,
      coastLeak,
      leak: 0.0042,
    });
    expect(result.off).toBeGreaterThan(0);
    expect(result.off).toBeLessThanOrEqual(2);
    expect(result.inversions).toBeLessThanOrEqual(4);
    const stop = result.sends.find((s) => s.desired.power === "off")!.minute;
    for (const t of result.temperatures.slice(stop, stop + 181)) {
      expect(t).toBeGreaterThanOrEqual(20);
      expect(t).toBeLessThanOrEqual(24);
    }
    expect(result.coast?.leakPerMinute).toBeCloseTo(0.0042, 3);
    expect(result.hourlyCoast.find((p) => p.minute === 120)?.leak).toBeCloseTo(
      0.0042,
      3,
    );
  },
);
it.each([{ forecastMinutes: 120, coastLeak: 0.0042 }, { coastLeak: 0 }])(
  "missing forecast or invalid coast does not enable OFF: %s",
  async (patch) => {
    const result = await simulate({
      start: startAt + 60 * MINUTE,
      minutes: 240,
      temperatureC: 21.8,
      initial: on(20),
      outdoorC: 17,
      ...patch,
    });
    expect(result.off).toBe(0);
  },
);
it("AI failure cannot veto the coast OFF rule or cold-night recovery", async () => {
  const warm = await simulate({
    start: startAt + 60 * MINUTE,
    minutes: 480,
    temperatureC: 21.8,
    initial: on(20),
    outdoorC: 17,
    coastLeak: 0.0042,
    aiFailure: true,
  });
  expect(warm.off).toBe(1);
  const cold = await simulate({
    start: startAt + 60 * MINUTE,
    minutes: 240,
    temperatureC: 17.1,
    initial: { ...on(20), power: "off" },
    outdoorC: 1,
    coastLeak: 0.0042,
    aiFailure: true,
  });
  expect(cold.off).toBe(0);
  expect(cold.inversions).toBe(1);
});
it("24-hour outdoor/leak/offset sweep has no power cycles shorter than two hours", async () => {
  for (const outdoorC of [-5, 0, 5, 10, 15, 18, 22]) {
    for (const leak of [0.002, 0.004, 0.006]) {
      for (const offset of [-2, 0, 2]) {
        const result = await simulate({
          start: startAt + 60 * MINUTE,
          minutes: 1440,
          temperatureC: 21.8,
          initial: on(20),
          outdoorC,
          leak,
          coastLeak: leak,
          offset,
          quiet: true,
        });
        console.info(
          "coast sweep",
          JSON.stringify({
            outdoorC,
            leak,
            offset,
            sends: result.sends.length,
            inversions: result.inversions,
            outsideMinutes: result.outsideMinutes,
            off: result.off,
          }),
        );
      }
    }
  }
}, 180_000);

it("learns the two 12/16 measured traces through tick, including the presumed-ON stop", () =>
  harness(async (service, ports, clock, repo) => {
    const base = Date.parse("2026-12-15T17:00:00Z"); // 12/16 02:00 JST
    clock.now = base + 240 * MINUTE;
    sync(service, "home", 2, clock.now);
    const insert = (
      minute: number,
      power: "on" | "off",
      generation: number,
    ) => {
      const at = iso(base + minute * MINUTE);
      const command: CommandRecord = {
        requestId: `trace-${generation}`,
        commandId: `trace-${generation}`,
        source: "manual",
        result: "api_accepted",
        messageJa: "受付",
        desiredState: { ...on(24), power },
        decisionId: null,
        intentExpiresAt: null,
        preparedAt: at,
        dispatchedAt: at,
        completedAt: at,
        errorCode: null,
        controlRevision: 1,
        commandGeneration: generation,
      };
      repo.insertCommand(command.commandId, "fixture", command);
      return command;
    };
    insert(-180, "on", 1);
    insert(140, "off", 2);
    const latest = insert(203, "on", 3);
    repo.mutate((r) => {
      r.lastCommand = latest;
      r.commandGeneration = 3;
    });
    const traces = [
      [
        [5, 23.5],
        [39, 19.9],
        [60, 18.5],
        [91, 17.1],
      ],
      [
        [140, 22.7],
        [147, 22.2],
        [156, 21.3],
        [180, 19.7],
        [203, 18.3],
      ],
    ];
    for (const trace of traces) {
      for (let i = 0; i < trace.length - 1; i++) {
        const [a, ta] = trace[i]!,
          [b, tb] = trace[i + 1]!;
        for (let minute = a!; minute < b!; minute++) {
          const at = base + minute * MINUTE;
          repo.sensor(
            at / MINUTE,
            reading(ta! + ((tb! - ta!) * (minute - a!)) / (b! - a!), at),
          );
        }
      }
    }
    for (let minute = 0; minute <= 240; minute += 30) {
      const at = iso(base + minute * MINUTE);
      repo.put("weather", `trace-weather-${minute}`, at, {
        fetchedAt: at,
        sourceTime: at,
        temperatureC: 1.5,
        relativeHumidityPct: 50,
        source: "open_meteo_model",
        forecast: [],
      });
    }
    ports.sensor.read = vi.fn(async () => reading(20, clock.now));
    await service.tick(clock.now);
    const model = loadThermalModel(repo)!;
    expect(model.status).toBe("learning");
    expect(model.coast?.leakPerMinute).toBeGreaterThanOrEqual(0.003);
    expect(model.coast?.leakPerMinute).toBeLessThanOrEqual(0.005);
    expect(model.metrics.sampleHours.heat).toBe(0);
    expect(model.steadyOffsetsC?.heat).toBe(1);
    console.info("measured coast", JSON.stringify(model.coast));
    const api = service.optimizer("measured");
    expect(api.coast?.leakPerMinute).toBe(model.coast?.leakPerMinute);
    // Old data leaving the 14-day window must not erase a valid estimate.
    clock.now += 15 * 1440 * MINUTE;
    await service.tick(clock.now);
    expect(loadThermalModel(repo)?.coast).toEqual(model.coast);
  }));

it("trains once per runtime hour despite seconds of Cron jitter", () =>
  harness(async (service, _ports, clock) => {
    clock.now = Date.parse("2026-12-16T11:00:44Z");
    await service.tick(clock.now);
    expect(service.optimizer("first").model.trainedAt).toBe(iso(clock.now));
    clock.now = Date.parse("2026-12-16T11:59:59Z");
    await service.tick(clock.now);
    expect(service.optimizer("same-hour").model.trainedAt).toBe(
      "2026-12-16T11:00:44.000Z",
    );
    clock.now = Date.parse("2026-12-16T12:00:39Z");
    await service.tick(clock.now);
    expect(service.optimizer("next-hour").model.trainedAt).toBe(iso(clock.now));
  }));
