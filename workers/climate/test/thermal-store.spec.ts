import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import type { Env } from "../src/adapters/ports";
import type { Home } from "../src/home/home";
import { Repository } from "../src/home/repository";
import {
  loadThermalModel,
  loadThermalSamples,
  updateThermalModel,
} from "../src/home/thermal-store";
import type {
  CommandRecord,
  SensorReading,
  Weather,
} from "../src/generated/contracts";

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-15T00:00:00Z");
const iso = (at: number) => new Date(at).toISOString();

function withRepo(fn: (repo: Repository) => void) {
  const namespace = (env as Env).HOME;
  return runInDurableObject(
    namespace.getByName(crypto.randomUUID()),
    (_home: Home, state) => {
      fn(new Repository(state.storage, { now: () => NOW }));
    },
  );
}

function addReadings(repo: Repository, from: number, minutes: number) {
  for (let m = 0; m < minutes; m++) {
    const at = from + m * MINUTE;
    const sensor: SensorReading = {
      id: `sensor_${at}`,
      fetchedAt: iso(at),
      providerEventAt: null,
      measuredAt: null,
      temperatureC: 20 + m * 0.01,
      relativeHumidityPct: 45,
      batteryPct: null,
      quality: "timestamp_unknown",
    };
    repo.sensor(at / MINUTE, sensor);
  }
}

function addWeather(repo: Repository, at: number, temperatureC: number) {
  const value: Weather = {
    fetchedAt: iso(at),
    sourceTime: iso(at),
    temperatureC,
    relativeHumidityPct: 45,
    source: "open_meteo_model",
    forecast: [{ at: iso(at + 60 * MINUTE), temperatureC: 99 }],
  };
  repo.put("weather", `weather_${at}`, iso(at), value);
}

function addCommand(
  repo: Repository,
  at: number,
  power: "on" | "off" = "off",
  result: CommandRecord["result"] = "api_accepted",
) {
  const c: CommandRecord = {
    requestId: `request_${at}`,
    commandId: `command_${at}`,
    result,
    messageJa: "受付",
    source: "manual",
    desiredState: { power, mode: "heat", setpointC: 24, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(at),
    dispatchedAt: iso(at),
    completedAt: iso(at),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: at,
  };
  repo.insertCommand(`scope_${at}`, "fixture_hash", c);
}

it("loads 14 days of full grids, seeded by an accepted command older than the window", async () => {
  await withRepo((repo) => {
    const from = NOW - 14 * DAY;
    addCommand(repo, from - DAY);
    addReadings(repo, from - 5 * MINUTE, 15);
    addReadings(repo, NOW - 10 * MINUTE, 13); // Last, incomplete/current grid must not be used.
    addWeather(repo, from - 30 * MINUTE, 8);
    addWeather(repo, NOW - 30 * MINUTE, 12);
    const samples = loadThermalSamples(repo, NOW + 3 * MINUTE);
    expect(samples.map((s) => s.at)).toEqual([
      from,
      from + 5 * MINUTE,
      NOW - 10 * MINUTE,
      NOW - 5 * MINUTE,
    ]);
    expect(samples[0]).toMatchObject({
      power: "off",
      mode: null,
      setpointC: null,
      outdoorC: 8,
    });
    expect(samples.at(-1)!.outdoorC).toBe(12);
    expect(samples.every((s) => s.at >= from && s.at < NOW)).toBe(true);
  });
});

it("uses persisted command results, ignores failures and excludes uncertain delivery", async () => {
  await withRepo((repo) => {
    addCommand(repo, NOW - 120 * MINUTE);
    addReadings(repo, NOW - 60 * MINUTE, 60);
    addWeather(repo, NOW - 30 * MINUTE, 10);
    addCommand(repo, NOW - 55 * MINUTE, "on", "failed_definite");
    addCommand(repo, NOW - 40 * MINUTE, "on", "outcome_unknown");
    const samples = loadThermalSamples(repo, NOW);
    expect(samples.find((s) => s.at === NOW - 55 * MINUTE)?.power).toBe("off");
    expect(
      samples.some(
        (s) => s.at >= NOW - 40 * MINUTE && s.at < NOW - 10 * MINUTE,
      ),
    ).toBe(false);
    expect(samples.at(-1)!.power).toBe("off");
  });
});

it("stores a learning model without a second elapsed-hour fence", async () => {
  await withRepo((repo) => {
    expect(loadThermalModel(repo)).toBeNull();
    const initial = updateThermalModel(repo, NOW);
    expect(initial.status).toBe("learning");
    expect(loadThermalModel(repo)).toEqual(initial);
    expect(
      repo.storage.sql
        .exec<{ id: string; at: string }>("SELECT id,at FROM optimizer_state")
        .toArray(),
    ).toEqual([{ id: "thermal_v1", at: iso(NOW) }]);
    expect(updateThermalModel(repo, NOW + 59 * MINUTE).trainedAt).toBe(
      iso(NOW + 59 * MINUTE),
    );
    expect(updateThermalModel(repo, NOW + 60 * MINUTE).trainedAt).toBe(
      iso(NOW + 60 * MINUTE),
    );
    expect(
      repo.storage.sql.exec("SELECT id FROM optimizer_state").toArray(),
    ).toHaveLength(1);
  });
});

it("does not reuse invalid JSON or another model version", async () => {
  await withRepo((repo) => {
    repo.storage.sql.exec(
      "INSERT OR REPLACE INTO optimizer_state(id,at,data_json) VALUES(?,?,?)",
      "thermal_v1",
      iso(NOW),
      "{invalid",
    );
    expect(loadThermalModel(repo)).toBeNull();
    repo.storage.sql.exec(
      "INSERT OR REPLACE INTO optimizer_state(id,at,data_json) VALUES(?,?,?)",
      "thermal_v1",
      iso(NOW),
      JSON.stringify({ version: "thermal_v0", trainedAt: iso(NOW) }),
    );
    expect(loadThermalModel(repo)).toBeNull();
  });
});

it("learns steady offset hourly without weather, preserves it on insufficient observations and reads existing model rows", async () => {
  await withRepo((repo) => {
    addCommand(repo, NOW - 200 * MINUTE, "on");
    for (let m = 0; m < 40; m++)
      repo.sensor(NOW / MINUTE - 40 + m, {
        id: `steady_${m}`,
        fetchedAt: iso(NOW - (40 - m) * MINUTE),
        measuredAt: null,
        providerEventAt: null,
        temperatureC: m < 21 ? 22.6 : 23,
        relativeHumidityPct: 45,
        batteryPct: null,
        quality: "timestamp_unknown",
      });
    const learned = updateThermalModel(repo, NOW);
    expect(learned.status).toBe("learning");
    expect(learned.steadyOffsetsC?.heat).toBeCloseTo(1.4);
    expect(learned.steadyOffsetsC?.cool).toBe(-1);
    expect(updateThermalModel(repo, NOW + 59 * MINUTE).steadyOffsetsC).toEqual(
      learned.steadyOffsetsC,
    );
    // After the observation window expires, the previous median is retained.
    const retained = updateThermalModel(repo, NOW + 25 * 60 * MINUTE);
    expect(retained.steadyOffsetsC).toEqual(learned.steadyOffsetsC);
    delete retained.steadyOffsetsC;
    repo.storage.sql.exec(
      "UPDATE optimizer_state SET data_json=? WHERE id=?",
      JSON.stringify(retained),
      retained.version,
    );
    expect(loadThermalModel(repo)?.steadyOffsetsC).toBeUndefined();
    expect(
      updateThermalModel(repo, NOW + 26 * 60 * MINUTE).steadyOffsetsC,
    ).toEqual({ heat: 1, cool: -1 });
  });
});
