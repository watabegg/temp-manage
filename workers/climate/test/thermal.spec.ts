import { describe, expect, it } from "vitest";
import {
  createOutdoorAt,
  createProjector,
  fit,
  prepareSamples,
  simulate,
  trainThermalModel,
  validate,
  type ThermalProjectionState,
} from "../src/domain/thermal";
import type {
  ThermalModel,
  ThermalParams,
  ThermalSample,
} from "../src/domain/optimizer-types";
import type {
  CommandRecord,
  DesiredAcState,
  SensorReading,
  Weather,
} from "../src/generated/contracts";

const MINUTE = 60_000;
const BASE = Date.parse("2026-12-01T00:00:00Z");
const iso = (at: number) => new Date(at).toISOString();
const known: ThermalParams = {
  leakPerMinute: 0.0018,
  gainCPerMinute: 0.003,
  heat: { kPerMinute: 0.018, offsetC: 1.2 },
  cool: { kPerMinute: 0.024, offsetC: -0.6 },
};
const instruction = (
  power: "on" | "off",
  setpointC = 24,
  mode: "heat" | "cool" = "heat",
): DesiredAcState => ({ power, setpointC, mode, fan: "auto" });
const command = (
  at: number,
  desiredState: DesiredAcState,
  result: CommandRecord["result"] = "api_accepted",
): CommandRecord => ({
  requestId: `request_${at}`,
  commandId: `command_${at}`,
  result,
  messageJa: "受付",
  source: "manual",
  desiredState,
  decisionId: null,
  intentExpiresAt: null,
  preparedAt: iso(at),
  dispatchedAt: iso(at),
  completedAt: iso(at),
  errorCode: null,
  controlRevision: 1,
  commandGeneration: 1,
});
const reading = (at: number, temperatureC: number): SensorReading => ({
  id: `sensor_${at}`,
  fetchedAt: iso(at),
  measuredAt: null,
  providerEventAt: null,
  temperatureC,
  relativeHumidityPct: 45,
  batteryPct: null,
  quality: "timestamp_unknown",
});
const weather = (at: number, temperatureC: number): Weather => ({
  fetchedAt: iso(at),
  sourceTime: iso(at),
  temperatureC,
  relativeHumidityPct: 45,
  source: "open_meteo_model",
  forecast: [{ at: iso(at + 60 * MINUTE), temperatureC: 99 }],
});

// Independent physical recurrence, with process and measurement noise from a fixed seed.
function synthetic(count = 4032): ThermalSample[] {
  let seed = 123456,
    temperature = 22,
    lastCommand = -30;
  let previous = "";
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
  return Array.from({ length: count }, (_, i): ThermalSample => {
    const phase = i % 288;
    const mode = phase < 96 ? null : phase < 192 ? "heat" : "cool";
    const setpointC =
      mode === null
        ? null
        : (mode === "heat" ? 23 : 22) + (Math.floor(i / 24) % 3);
    const key = `${mode}:${setpointC}`;
    if (key !== previous) {
      lastCommand = i * 5;
      previous = key;
    }
    const outdoorC =
      18 +
      10 * Math.sin((i * 2 * Math.PI) / 288) +
      3 * Math.sin(i * 0.035) +
      (mode === "cool" ? 15 : 0);
    const sample: ThermalSample = {
      at: BASE + i * 5 * MINUTE,
      indoorC: temperature + random() * 0.016,
      outdoorC,
      power: mode === null ? "off" : "on",
      mode,
      setpointC,
      minutesSinceCommand: i * 5 - lastCommand,
    };
    const passive = 0.0018 * (outdoorC - temperature) + 0.003;
    const drive =
      mode === null
        ? 0
        : mode === "heat"
          ? Math.max(0, 0.018 * (setpointC! + 1.2 - temperature))
          : Math.min(0, 0.024 * (setpointC! - 0.6 - temperature));
    temperature += 5 * (passive + drive) + random() * 0.002;
    return sample;
  });
}

const holdout = {
  holdoutWindows: 50,
  mae30C: 0.1,
  mae60C: 0.15,
  p90At60C: 0.25,
  baselineMae60C: 0.5,
};
const readyModel = (): ThermalModel => ({
  version: "thermal_v1",
  trainedAt: iso(BASE),
  status: "ready",
  readyModes: ["heat", "cool"],
  params: known,
  metrics: {
    sampleHours: { off: 12, heat: 12, cool: 12 },
    ...holdout,
    holdoutWindows: 150,
    byState: { off: holdout, heat: holdout, cool: holdout },
  },
});
const state = (
  overrides: Partial<ThermalProjectionState> = {},
): ThermalProjectionState => ({
  indoorC: 22,
  outdoorAt: () => 10,
  band: { minC: 20, maxC: 26 },
  ...overrides,
});

describe("thermal sample preparation", () => {
  it("averages complete grids, interpolates observations and estimates accepted manual instructions", () => {
    const samples = prepareSamples(
      Array.from({ length: 120 }, (_, m) =>
        reading(BASE + m * MINUTE, 20 + m / 10),
      ),
      [weather(BASE, 10), weather(BASE + 120 * MINUTE, 22)],
      [
        command(BASE - 60 * MINUTE, instruction("off")),
        command(BASE + 20 * MINUTE, instruction("on")),
      ],
    );
    expect(samples[0]).toMatchObject({
      at: BASE,
      indoorC: 20.2,
      outdoorC: 10,
      power: "off",
      mode: null,
    });
    expect(samples.find((s) => s.at === BASE + 20 * MINUTE)).toBeUndefined();
    expect(samples.find((s) => s.at === BASE + 25 * MINUTE)).toBeUndefined();
    expect(samples.find((s) => s.at === BASE + 30 * MINUTE)).toMatchObject({
      outdoorC: 13,
      power: "on",
      mode: "heat",
      setpointC: 24,
      minutesSinceCommand: 10,
    });
  });

  it("ignores definite failures and excludes unknown delivery, invalid and incomplete grids", () => {
    const rows = Array.from({ length: 120 }, (_, m) =>
      reading(BASE + m * MINUTE, 22),
    );
    rows[94]!.quality = "invalid";
    rows.splice(103, 1);
    const samples = prepareSamples(
      rows,
      [weather(BASE + 60 * MINUTE, 10)],
      [
        command(BASE - 60 * MINUTE, instruction("off")),
        command(BASE + 40 * MINUTE, instruction("on"), "failed_definite"),
        command(BASE + 50 * MINUTE, instruction("on"), "outcome_unknown"),
      ],
    );
    expect(samples.find((s) => s.at === BASE + 40 * MINUTE)?.power).toBe("off");
    expect(
      samples.some(
        (s) => s.at >= BASE + 50 * MINUTE && s.at < BASE + 80 * MINUTE,
      ),
    ).toBe(false);
    expect(samples.find((s) => s.at === BASE + 80 * MINUTE)?.power).toBe("off");
    expect(samples.find((s) => s.at === BASE + 90 * MINUTE)).toBeUndefined();
    expect(samples.find((s) => s.at === BASE + 100 * MINUTE)).toBeUndefined();
    expect(prepareSamples(rows, [weather(BASE, 10)], [])).toEqual([]);
    expect(
      prepareSamples(
        rows,
        [weather(BASE - 91 * MINUTE, 10)],
        [command(BASE - 60 * MINUTE, instruction("off"))],
      ),
    ).toEqual([]);
  });

  it("does not allow a command inside a grid to leak into its average", () => {
    const samples = prepareSamples(
      Array.from({ length: 20 }, (_, m) => reading(BASE + m * MINUTE, 22)),
      [weather(BASE, 10)],
      [
        command(BASE - 60 * MINUTE, instruction("off")),
        command(BASE + 7 * MINUTE, instruction("on")),
      ],
    );
    expect(samples.map((s) => (s.at - BASE) / MINUTE)).toEqual([0, 15]);
  });
});

describe("thermal fitting and chronological holdout", () => {
  it("recovers known parameters with noise in a bounded 4032-sample fit", () => {
    const samples = synthetic();
    const started = performance.now();
    const params = fit(samples);
    const elapsed = performance.now() - started;
    console.info(`thermal fit (4032 samples): ${elapsed.toFixed(2)} ms`);
    expect(params.leakPerMinute).toBeCloseTo(0.0018, 4);
    expect(params.gainCPerMinute).toBeCloseTo(0.003, 3);
    for (const mode of ["heat", "cool"] as const) {
      expect(
        Math.abs(params[mode]!.kPerMinute / known[mode]!.kPerMinute - 1),
      ).toBeLessThan(0.1);
      expect(
        Math.abs(params[mode]!.offsetC - known[mode]!.offsetC),
      ).toBeLessThan(0.15);
    }
    // This is intentionally broad for CI; the observed timing is reported separately.
    expect(elapsed).toBeLessThan(500);
  });

  it("promotes only modes with enough data and a better holdout than persistence", () => {
    const samples = synthetic();
    const model = trainThermalModel(samples, BASE + 14 * 86400000);
    expect(model.status).toBe("ready");
    expect(model.readyModes).toEqual(["heat", "cool"]);
    expect(model.metrics.holdoutWindows).toBeGreaterThanOrEqual(12);
    expect(model.metrics.mae30C).toBeLessThan(0.5);
    expect(model.metrics.p90At60C).toBeLessThan(1);
    expect(model.metrics.mae60C!).toBeLessThan(model.metrics.baselineMae60C!);
    const usable = samples.filter((s) => s.minutesSinceCommand > 5);
    expect(model.params).toEqual(
      fit(usable.slice(0, Math.floor(usable.length * 0.75))),
    );
    const noCool = trainThermalModel(
      samples.filter((s) => s.mode !== "cool"),
      BASE,
    );
    expect(noCool.status).toBe("ready");
    expect(noCool.readyModes).toEqual(["heat"]);
  });

  it("stays learning with insufficient data, missing passive data or poor passive validation", () => {
    expect(trainThermalModel([], BASE).status).toBe("learning");
    expect(trainThermalModel(synthetic(40), BASE).status).toBe("learning");
    const samples = synthetic();
    expect(
      trainThermalModel(
        samples.filter((s) => s.power === "on"),
        BASE,
      ).status,
    ).toBe("learning");
    const brokenPassive = { ...known, gainCPerMinute: 0.5 };
    expect(validate(brokenPassive, samples).passiveReady).toBe(false);
    const corrupted = samples.map((s, i) => ({
      ...s,
      indoorC: s.indoorC + (i > 3100 ? (i % 2) * 8 : 0),
    }));
    expect(trainThermalModel(corrupted, BASE).status).toBe("learning");
  });

  it("enforces the four-hour OFF and six-hour ON thresholds independently", () => {
    const samples = synthetic();
    let off = 0;
    const sparseOff = samples.filter((s) => s.power !== "off" || ++off <= 40);
    const withoutPassiveHours = trainThermalModel(sparseOff, BASE);
    expect(withoutPassiveHours.metrics.sampleHours.off).toBeLessThan(4);
    expect(withoutPassiveHours.status).toBe("learning");
    let heat = 0;
    const sparseHeat = samples.filter((s) => s.mode !== "heat" || ++heat <= 60);
    const withoutHeatingHours = trainThermalModel(sparseHeat, BASE);
    expect(withoutHeatingHours.metrics.sampleHours.heat).toBeLessThan(6);
    expect(withoutHeatingHours.readyModes).not.toContain("heat");
    expect(withoutHeatingHours.readyModes).toContain("cool");
    const poorCooling = validate(
      { ...known, cool: { kPerMinute: 0.024, offsetC: -8 } },
      samples,
    );
    expect(poorCooling.passiveReady).toBe(true);
    expect(poorCooling.readyModes).toEqual(["heat"]);
  });

  it("does not validate across missing grid cells or repeated instructions", () => {
    const fragmented = synthetic(200).filter((_, i) => i % 10 !== 0);
    expect(validate(known, fragmented).metrics.holdoutWindows).toBe(0);
    const repeated = synthetic(200).map((s) => ({
      ...s,
      minutesSinceCommand: 30,
    }));
    expect(validate(known, repeated).metrics.holdoutWindows).toBe(0);
  });
});

describe("thermal simulation and projector", () => {
  it.each(["heat", "cool"] as const)(
    "never drives against the %s mode",
    (mode) => {
      const params = { ...known, leakPerMinute: 0, gainCPerMinute: 0 };
      const wrongSide = mode === "heat" ? 16 : 32;
      const result = simulate(
        params,
        state(),
        instruction("on", wrongSide, mode),
      );
      expect(result!.points.at(-1)!.temperatureC).toBe(22);
      expect(result!.driveIntegral).toBe(0);
    },
  );

  it.each(["heat", "cool"] as const)(
    "orders weaker < keep < stronger energy for %s; off is zero",
    (mode) => {
      const projector = createProjector(
        readyModel(),
        state(
          mode === "heat"
            ? {}
            : {
                indoorC: 28,
                outdoorAt: () => 33,
                band: { minC: 24, maxC: 30 },
              },
        ),
      );
      const setpoint = mode === "heat" ? 24 : 26;
      const sign = mode === "heat" ? 1 : -1;
      const keep = instruction("on", setpoint, mode);
      const hold = projector.project(null, keep)!;
      const weaker = projector.project(
        instruction("on", setpoint - sign, mode),
        keep,
      )!;
      const stronger = projector.project(
        instruction("on", setpoint + sign, mode),
        keep,
      )!;
      expect(weaker.relativeEnergy).toBeLessThan(hold.relativeEnergy);
      expect(hold.relativeEnergy).toBe(1);
      expect(stronger.relativeEnergy).toBeGreaterThan(1);
      expect(
        projector.project(instruction("off", setpoint, mode), keep)!
          .relativeEnergy,
      ).toBe(0);
      expect(hold.uncertaintyC).toBe(0.25);
    },
  );

  it("handles a zero-energy baseline without infinities", () => {
    const projector = createProjector(readyModel(), state());
    expect(
      projector.project(instruction("on"), instruction("off"))!.relativeEnergy,
    ).toBe(3);
    expect(
      projector.project(instruction("off"), instruction("off"))!.relativeEnergy,
    ).toBe(0);
    const idle = createProjector(readyModel(), state({ indoorC: 30 }));
    expect(
      idle.project(instruction("on", 16), instruction("off"))!.relativeEnergy,
    ).toBe(1);
  });

  it("returns null for learning, unavailable modes and missing outdoor data", () => {
    expect(
      createProjector(null, state()).project(instruction("on"), null),
    ).toBeNull();
    const model = readyModel();
    model.status = "learning";
    expect(
      createProjector(model, state()).project(null, instruction("off")),
    ).toBeNull();
    model.status = "ready";
    model.readyModes = ["heat"];
    expect(
      createProjector(model, state()).project(
        instruction("on", 26, "cool"),
        null,
      ),
    ).toBeNull();
    expect(
      createProjector(model, state({ outdoorAt: null })).project(
        instruction("on"),
        null,
      ),
    ).toBeNull();
    expect(
      createProjector(model, state({ outdoorAt: () => NaN })).project(
        instruction("on"),
        null,
      ),
    ).toBeNull();
  });

  it("looks beyond 60 minutes for band exit and stops at 120", () => {
    const model = readyModel();
    model.params = { ...known, leakPerMinute: 0, gainCPerMinute: -0.01 };
    const projector = createProjector(
      model,
      state({ band: { minC: 21.1, maxC: 25 } }),
    );
    const projection = projector.project(
      instruction("off"),
      instruction("off"),
    )!;
    expect(projection.minC).toBeCloseTo(21.4);
    expect(projection.maxC).toBeCloseTo(22);
    expect(projection.t15C).toBeCloseTo(21.85);
    expect(projection.t30C).toBeCloseTo(21.7);
    expect(projection.t60C).toBeCloseTo(21.4);
    expect(projection.minutesToBandExit).toBeGreaterThan(60);
    expect(projection.minutesToBandExit).toBeLessThanOrEqual(120);
    expect(
      createProjector(model, state()).project(null, null)!.minutesToBandExit,
    ).toBeNull();
  });

  it("chooses the closest integer steady state and clamps to AC capability", () => {
    const projector = createProjector(readyModel(), state());
    expect(projector.setpointFor("heat", 22)).toBe(22);
    const cooling = createProjector(
      readyModel(),
      state({ outdoorAt: () => 33 }),
    );
    expect(cooling.setpointFor("cool", 26)).toBe(26);
    expect(projector.setpointFor("heat", 60)).toBe(32);
    expect(cooling.setpointFor("cool", -20)).toBe(16);
    expect(
      createProjector(
        readyModel(),
        state({ capability: { minC: 18, maxC: 28 } }),
      ).setpointFor("heat", 60),
    ).toBe(28);
    expect(createProjector(null, state()).setpointFor("heat", 22)).toBeNull();
  });

  it("interpolates forecast points and rejects stale or missing weather", () => {
    const outdoor = weather(BASE, 10);
    outdoor.forecast = [
      { at: iso(BASE + 60 * MINUTE), temperatureC: 16 },
      { at: iso(BASE + 120 * MINUTE), temperatureC: 14 },
    ];
    const at = createOutdoorAt(outdoor, BASE)!;
    expect(at(0)).toBe(10);
    expect(at(30)).toBe(13);
    expect(at(90)).toBe(15);
    expect(createOutdoorAt(null, BASE)).toBeNull();
    expect(createOutdoorAt(outdoor, BASE + 91 * MINUTE)).toBeNull();
  });
});

it("rejects a near-perfect synthetic fit with leak 0.5 before projecting from 22 C", () => {
  // Solve for outdoor temperature to make the observed path fit an unstable model.
  const temp = (i: number) => 22 + Math.sin(i / 3);
  const samples = Array.from({ length: 800 }, (_, i): ThermalSample => {
    const on = i % 200 >= 100;
    const indoorC = temp(i);
    const active = on ? 0.03 * (24 - indoorC) : 0;
    return {
      at: BASE + i * 5 * MINUTE,
      indoorC,
      outdoorC: indoorC + ((temp(i + 1) - indoorC) / 5 - active - 0.003) / 0.5,
      power: on ? "on" : "off",
      mode: on ? "heat" : null,
      setpointC: on ? 24 : null,
      minutesSinceCommand: 30 + (i % 100) * 5,
    };
  });
  const model = trainThermalModel(samples, BASE);
  expect(model.status).toBe("learning");
  expect(model.readyModes).toEqual([]);
  expect(model.params.leakPerMinute).toBeLessThanOrEqual(0.02);
  expect(
    createProjector(model, state({ outdoorAt: () => 22 })).project(null, null),
  ).toBeNull();
});

it("rejects an unstable active coefficient only for the affected mode", () => {
  const params = { ...known, heat: { kPerMinute: 0.199, offsetC: 0 } };
  expect(validate(params, synthetic()).readyModes).toEqual(["cool"]);
});

it("bounds every simulated step and rejects nonfinite temperatures", () => {
  const outdoorAt = (m: number) => (m === 0 ? 1e6 : -1e6);
  const result = simulate(known, state({ outdoorAt }), null, 10);
  expect(result?.points.map((p) => p.temperatureC)).toEqual([22, 60, -50]);
  expect(
    createProjector(readyModel(), state({ outdoorAt: () => Infinity })).project(
      null,
      null,
    ),
  ).toBeNull();
});

it("drops out-of-range holdout errors even when the simulation is bounded", () => {
  const samples = synthetic(30).map((s, i) => ({
    ...s,
    minutesSinceCommand: 30 + i * 5,
    indoorC: i < 15 ? -50 : 60,
    outdoorC: -50,
  }));
  const m = validate(known, samples).metrics;
  expect(m.byState.off.holdoutWindows).toBeGreaterThan(0);
  expect(m.byState.off.p90At60C).toBeNull();
  expect(m.baselineMae60C).toBeNull();
});
