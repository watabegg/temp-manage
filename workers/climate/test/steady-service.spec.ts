import { expect, it, vi } from "vitest";
import { harness, reading, sync } from "./harness";
import { iso, MINUTE, type CommandRecord } from "../src/domain/types";
import type { Repository } from "../src/home/repository";

function seed(
  repo: Repository,
  now: number,
  age: number,
  source: CommandRecord["source"] = "automatic",
  mode: "heat" | "cool" = "heat",
  setpointC = 24,
) {
  const at = iso(now - age * MINUTE);
  const command: CommandRecord = {
    commandId: "initial",
    requestId: "initial",
    result: "api_accepted",
    source,
    messageJa: "受付",
    desiredState: { power: "on", mode, setpointC, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: at,
    dispatchedAt: at,
    completedAt: at,
    errorCode: null,
    controlRevision: 1,
    commandGeneration: 1,
  };
  repo.insertCommand("initial", "initial", command);
  repo.mutate((runtime) => {
    runtime.lastCommand = command;
    runtime.commandGeneration = 1;
  });
}

it.each([
  ["automatic", 10, 5],
  ["manual", 90, 30],
] as const)(
  "keeps sleep band steady pending across the %s gate until minute %s/%s",
  (source, age, dueMinute) =>
    harness(
      async (service, ports, clock, repo) => {
        clock.now = Date.parse("2026-12-16T14:59:00Z");
        const settings = repo.settings().values;
        settings.comfortBands.heat.sleep = { minC: 18, maxC: 22 };
        repo.updateSettings(settings, 2);
        sync(service, "home", 2, clock.now);
        seed(repo, clock.now, age, source);
        ports.sensor.read = vi.fn(async () => reading(21.6, clock.now));
        const run = vi.fn();
        Object.assign(service.env, { AI: { run } });
        for (let minute = 0; minute <= dueMinute; minute++) {
          await service.tick(clock.now);
          expect(ports.ac.send).toHaveBeenCalledTimes(
            minute < dueMinute ? 0 : 1,
          );
          clock.now += MINUTE;
        }
        expect(ports.ac.send).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ power: "on", setpointC: 20 }),
          expect.any(AbortSignal),
        );
        expect(run).not.toHaveBeenCalled();
        const decision = service
          .events({ limit: 100 }, "events")
          .items.find(
            (event) => event.type === "decision" && event.data.action === "set",
          );
        expect(decision?.data).toMatchObject({
          provider: "rules",
          reasonJa: "設定温度を20℃に整えます。",
        });
      },
      { ACTUATION_MODE: "live" },
    ),
);

it.each([
  ["heat", 18.8, 19, false],
  ["heat", 18.81, 19, true],
  ["cool", 29.2, 29, false],
  ["cool", 29.19, 29, true],
] as const)(
  "strengthens %s only below +0.2 C oriented recovery in fifteen minutes (%s→%s, %s)",
  (season, first, latest, stronger) =>
    harness(
      async (service, ports, clock, repo) => {
        const values = structuredClone(repo.settings().values);
        // Leave room to strengthen: at night the setpoint never leaves the band.
        values.comfortBands.cool.sleep.minC = 24;
        repo.updateSettings({ ...values, season }, 2);
        seed(
          repo,
          clock.now,
          90,
          "automatic",
          season,
          season === "heat" ? 22 : 25,
        );
        for (let minute = 15; minute > 0; minute--) {
          const at = clock.now - minute * MINUTE;
          repo.sensor(
            Math.floor(at / MINUTE),
            reading(first + ((latest - first) * (15 - minute)) / 15, at),
          );
        }
        repo.mutate((runtime) => {
          runtime.events.temperatureSide = season === "heat" ? "low" : "high";
          runtime.events.temperatureSince = clock.now - 6 * MINUTE;
        });
        ports.sensor.read = vi.fn(async () => reading(latest, clock.now));
        await service.tick(clock.now);
        expect(ports.ac.send).toHaveBeenCalledTimes(stronger ? 1 : 0);
        if (stronger)
          expect(ports.ac.send).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ setpointC: season === "heat" ? 23 : 24 }),
            expect.any(AbortSignal),
          );
      },
      { ACTUATION_MODE: "live" },
    ),
);

it.each([
  [100, 0],
  [3000, 0],
  [100, 1],
  [3000, 2],
])(
  "strengthens despite %i ms latency and %i missing minutes",
  (delay, misses) =>
    harness(
      async (s, p, c, repo) => {
        seed(repo, c.now, 20, "automatic", "heat", 22);
        for (let m = 1; m <= 15; m++) {
          if (m >= 7 && m < 7 + misses) continue;
          const at = c.now - m * MINUTE;
          repo.sensor(
            Math.floor(at / MINUTE),
            reading(19, at - delay - (m % 2) * 80),
          );
        }
        p.sensor.read = vi.fn(async () => reading(19, c.now - delay));
        await s.tick(c.now);
        expect(p.ac.send).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ setpointC: 23 }),
          expect.any(AbortSignal),
        );
      },
      { ACTUATION_MODE: "live" },
    ),
);

it("applies steady on the first tick of an old runtime even inside the sleep band", () =>
  harness(
    async (s, p, c, repo) => {
      seed(repo, c.now, 180, "automatic", "heat", 23);
      expect(repo.runtime().lastOptimizerBand).toBeUndefined();
      p.sensor.read = vi.fn(async () => reading(21, c.now));
      await s.tick(c.now);
      expect(p.ac.send).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ setpointC: 22 }),
        expect.any(AbortSignal),
      );
    },
    { ACTUATION_MODE: "live" },
  ));

it.each(["heat", "cool"] as const)(
  "reasserts %s once at minute 15 on rapid loss, then strengthens at 35",
  (season) =>
    harness(
      async (s, p, c, repo) => {
        const settings = repo.settings().values;
        settings.season = season;
        settings.comfortBands.cool.sleep = { minC: 24, maxC: 27 };
        repo.updateSettings(settings, 2);
        const initial = season === "heat" ? 22 : 25,
          sign = season === "heat" ? 1 : -1;
        seed(repo, c.now, 0, "automatic", season, initial);
        const start = c.now;
        const sends: number[][] = [];
        p.sensor.read = vi.fn(async () =>
          reading(
            (season === "heat" ? 19 : 28) -
              (sign * (c.now - start)) / (30 * MINUTE),
            c.now,
          ),
        );
        p.ac.send = vi.fn(async (_, desired) => {
          sends.push([(c.now - start) / MINUTE, desired.setpointC]);
          return "api_accepted" as const;
        });
        for (let m = 0; m <= 35; m++) {
          c.now = start + m * MINUTE;
          await s.tick(c.now);
        }
        expect(sends).toEqual([
          [15, initial],
          [35, initial + sign],
        ]);
      },
      { ACTUATION_MODE: "live" },
    ),
);
