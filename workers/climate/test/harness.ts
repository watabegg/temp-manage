import { canonical } from "../src/adapters/io";
import { sleepWindow } from "../src/domain/time";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import type { Home } from "../src/home/home";
import type { Env } from "../src/adapters/ports";
import { HomeService, type Ports } from "../src/home/service";
import { Repository } from "../src/home/repository";
import { iso, MINUTE } from "../src/domain/types";
import type {
  PresenceObservation,
  SensorReading,
} from "../src/generated/contracts";
export const BASE = Date.parse("2026-12-14T15:03:00Z");
export function reading(t = 19, now = BASE): SensorReading {
  return {
    id: crypto.randomUUID(),
    fetchedAt: iso(now),
    measuredAt: null,
    providerEventAt: null,
    temperatureC: t,
    relativeHumidityPct: 45,
    batteryPct: null,
    quality: "timestamp_unknown",
  };
}
export function observation(
  state: PresenceObservation["presence"] = "home",
  seq = 1,
  now = BASE,
  age = 0,
): PresenceObservation {
  return {
    eventId: "event_" + seq,
    installEpoch: "epoch_test",
    sequence: seq,
    presence: state,
    source: "fresh_location",
    observedAt: iso(now - age),
    observationAgeMs: age,
    permissionsHealthy: true,
  };
}
export function sync(
  service: HomeService,
  state: PresenceObservation["presence"] = "home",
  seq = 1,
  now = BASE,
  age = 0,
) {
  return service.sync(
    {
      installEpoch: "epoch_test",
      snapshot: {
        observation: observation(state, seq, now, age),
        permissionsHealthy: true,
        pendingHistoryCount: 0,
      },
      history: [],
    },
    "sync_request",
  );
}
export async function harness<T>(
  fn: (
    s: HomeService,
    p: Ports,
    c: { now: number },
    repo: Repository,
  ) => Promise<T> | T,
  overrides: Partial<Env> = {},
): Promise<T> {
  const namespace = (env as Env).HOME;
  return runInDurableObject(
    namespace.getByName(crypto.randomUUID()),
    async (_home: Home, state) => {
      const c = { now: BASE },
        clock = { now: () => c.now },
        repo = new Repository(state.storage, clock);
      const ports: Ports = {
        clock,
        sensor: { read: vi.fn(async () => reading(19, c.now)) },
        ac: { send: vi.fn(async () => "api_accepted" as const) },
        weather: {
          read: vi.fn(async () => {
            throw new Error("weather_unavailable");
          }),
        },
        notifier: { send: vi.fn(async () => "accepted" as const) },
      };
      const service = new HomeService(
        repo,
        { ...env, ...overrides } as Env,
        ports,
      );
      service.register(
        {
          installEpoch: "epoch_test",
          notificationDestination: { type: "fid", id: "fid_test" },
        },
        "register",
      );
      c.now++;
      sync(service, "home", 1, c.now);
      repo.mutate((r) => {
        r.control.mode = "auto";
        r.control.actuationArmed = true;
        r.events.temperatureSince = c.now - 6 * 60000;
        r.events.temperatureSide = "low";
      });
      return fn(service, ports, c, repo);
    },
  );
}

// Optional decisions assume that the current band has already been applied.
export function markCurrentBand(repo: Repository, now: number) {
  const settings = repo.settings().values;
  const sleep = sleepWindow(now, settings).active;
  const season = settings.season;
  const band = settings.comfortBands[season][sleep ? "sleep" : "day"];
  repo.mutate((r) => {
    r.lastOptimizerBand = canonical({ season, sleep, band });
  });
}

// A real, optional predictive choice for tests that need an in-flight AI request.
export function predictiveChoice(
  p: Ports,
  c: { now: number },
  repo: Repository,
) {
  markCurrentBand(repo, c.now);
  for (let minutes = 25; minutes >= 1; minutes--) {
    const at = c.now - minutes * MINUTE;
    repo.sensor(Math.floor(at / MINUTE), reading(20.2 + minutes * 0.03, at));
  }
  p.sensor.read = vi.fn(async () => reading(20.2, c.now));
  repo.mutate((r) => {
    r.events.temperatureSince = null;
    r.events.temperatureSide = null;
  });
}
