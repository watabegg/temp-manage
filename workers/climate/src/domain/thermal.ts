import type {
  CommandRecord,
  DesiredAcState,
  SensorReading,
  SettingsValues,
  Weather,
} from "../generated/contracts";
import type {
  CoastEstimate,
  HvacMode,
  OutdoorAt,
  Projector,
  ThermalMetrics,
  ThermalModel,
  ThermalParams,
  ThermalSample,
} from "./optimizer-types";

import { sleepWindow } from "./time";

const MINUTE = 60_000;
const STEP = 5;
const GRID = STEP * MINUTE;
const MAX_SAMPLES = 4032;
export const THERMAL_VERSION = "thermal_v1";

type Point = { at: number; temperatureC: number };
export type ThermalProjectionState = {
  indoorC: number;
  outdoorAt: OutdoorAt | null;
  band: { minC: number; maxC: number };
  capability?: { minC: number; maxC: number };
};
export type ThermalSimulation = {
  points: Array<{ minutesAhead: number; temperatureC: number }>;
  /** Integral of the absolute one-sided drive, in °C. */
  driveIntegral: number;
};
export type ThermalValidation = {
  metrics: ThermalMetrics;
  passiveReady: boolean;
  readyModes: HvacMode[];
};

// Interpolate only observations near the requested time; never fill a long gap.
function interpolate(points: Point[], at: number, tolerance: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid]!.at < at) lo = mid + 1;
    else hi = mid;
  }
  const left = points[lo - 1];
  const right = points[lo];
  const hasLeft = left !== undefined && at - left.at <= tolerance;
  const hasRight = right !== undefined && right.at - at <= tolerance;
  if (hasLeft && hasRight)
    return (
      left.temperatureC +
      ((right.temperatureC - left.temperatureC) * (at - left.at)) /
        (right.at - left.at)
    );
  if (hasLeft) return left.temperatureC;
  if (hasRight) return right.temperatureC;
  return NaN;
}

function sortedPoints(points: Point[]): Point[] {
  const unique = new Map<number, Point>();
  for (const point of points)
    if (Number.isFinite(point.at) && Number.isFinite(point.temperatureC))
      unique.set(point.at, point);
  return [...unique.values()].sort((a, b) => a.at - b.at);
}

/** Forecast interpolation is deliberately separate from observed training weather. */
export function createOutdoorAt(
  weather: Weather | null,
  now: number,
): OutdoorAt | null {
  if (!weather) return null;
  const observedAt = Date.parse(weather.sourceTime);
  if (!Number.isFinite(observedAt) || Math.abs(now - observedAt) > 90 * MINUTE)
    return null;
  const points = sortedPoints([
    ...weather.forecast.map((p) => ({
      at: Date.parse(p.at),
      temperatureC: p.temperatureC,
    })),
    { at: observedAt, temperatureC: weather.temperatureC },
  ]);
  return (minutesAhead) =>
    interpolate(points, now + minutesAhead * MINUTE, 90 * MINUTE);
}

/** Five complete minute buckets, excluding transitions, invalid readings and unknown delivery. */
export function prepareSamples(
  measurements: readonly SensorReading[],
  weather: readonly Weather[],
  commands: readonly CommandRecord[],
): ThermalSample[] {
  const bins = new Map<
    number,
    { sum: number; minutes: Set<number>; invalid: boolean }
  >();
  for (const measurement of measurements) {
    const at = Date.parse(measurement.fetchedAt);
    if (!Number.isFinite(at)) continue;
    const slot = Math.floor(at / GRID) * GRID;
    const bin = bins.get(slot) ?? {
      sum: 0,
      minutes: new Set<number>(),
      invalid: false,
    };
    bins.set(slot, bin);
    if (
      measurement.quality === "invalid" ||
      !Number.isFinite(measurement.temperatureC)
    ) {
      bin.invalid = true;
      continue;
    }
    const minute = Math.floor(at / MINUTE);
    if (!bin.minutes.has(minute)) {
      bin.sum += measurement.temperatureC;
      bin.minutes.add(minute);
    }
  }
  const observations = sortedPoints(
    weather.map((w) => ({
      at: Date.parse(w.sourceTime),
      temperatureC: w.temperatureC,
    })),
  );
  const events = commands
    .filter(
      (c) =>
        c.result === "api_accepted" ||
        c.result === "outcome_unknown" ||
        c.result === "issuing",
    )
    .map((command) => ({
      at: Date.parse(command.dispatchedAt ?? command.preparedAt),
      command,
    }))
    .filter((event) => Number.isFinite(event.at))
    .sort((a, b) => a.at - b.at);
  let cursor = 0;
  let accepted: DesiredAcState | null = null;
  let lastCommandAt = -Infinity;
  let uncertainUntil = -Infinity;
  const samples: ThermalSample[] = [];
  for (const [at, bin] of [...bins.entries()].sort((a, b) => a[0] - b[0])) {
    // Consume commands inside the bucket too, so mixed operating states are discarded.
    while (cursor < events.length && events[cursor]!.at < at + GRID) {
      const event = events[cursor++]!;
      lastCommandAt = event.at;
      if (event.command.result === "api_accepted")
        accepted = event.command.desiredState;
      else uncertainUntil = Math.max(uncertainUntil, event.at + 30 * MINUTE);
    }
    if (
      bin.invalid ||
      bin.minutes.size !== STEP ||
      !accepted ||
      at - lastCommandAt <= GRID ||
      at < uncertainUntil
    )
      continue;
    const outdoorC = interpolate(observations, at, 90 * MINUTE);
    if (!Number.isFinite(outdoorC)) continue;
    samples.push({
      at,
      indoorC: bin.sum / STEP,
      outdoorC,
      power: accepted.power,
      mode: accepted.power === "on" ? accepted.mode : null,
      setpointC: accepted.power === "on" ? accepted.setpointC : null,
      minutesSinceCommand: (at - lastCommandAt) / MINUTE,
    });
  }
  return samples.slice(-MAX_SAMPLES);
}

function cleanSamples(samples: readonly ThermalSample[]): ThermalSample[] {
  return samples
    .filter(
      (s) =>
        Number.isFinite(s.at) &&
        s.at % GRID === 0 &&
        Number.isFinite(s.indoorC) &&
        Number.isFinite(s.outdoorC) &&
        Number.isFinite(s.minutesSinceCommand) &&
        s.minutesSinceCommand > STEP &&
        (s.power === "off" ||
          ((s.mode === "heat" || s.mode === "cool") &&
            s.setpointC !== null &&
            Number.isFinite(s.setpointC))),
    )
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_SAMPLES);
}

function continuous(a: ThermalSample, b: ThermalSample): boolean {
  return (
    b.at - a.at === GRID &&
    a.power === b.power &&
    a.mode === b.mode &&
    a.setpointC === b.setpointC &&
    Math.abs(b.minutesSinceCommand - a.minutesSinceCommand - STEP) < 0.01
  );
}

type Interval = { start: number; end: number };

/** Detect sustained movement away from an unchanged ON setting, symmetrically by mode. */
export function unobservedOffIntervals(
  samples: readonly ThermalSample[],
): Interval[] {
  const intervals: Interval[] = [];
  let start = 0;
  let window = 0;
  let detected = false;
  const finish = (end: number) => {
    if (detected)
      intervals.push({
        start: samples[start]!.at - GRID,
        end: samples[end]!.at,
      });
  };
  for (let j = 1; j < samples.length; j++) {
    const a = samples[j - 1]!,
      b = samples[j]!;
    const sign = a.mode === "heat" ? 1 : -1;
    const dt = (b.at - a.at) / MINUTE;
    const falling =
      a.power === "on" &&
      b.power === "on" &&
      a.mode === b.mode &&
      a.setpointC === b.setpointC &&
      dt > 0 &&
      dt <= STEP &&
      Math.abs(b.minutesSinceCommand - a.minutesSinceCommand - dt) < 0.01 &&
      sign * (a.indoorC - a.setpointC!) <= 0 &&
      sign * (b.indoorC - a.indoorC) <= 0;
    if (!falling) {
      finish(j - 1);
      start = window = j;
      detected = false;
      continue;
    }
    // A leading flat stretch is not part of the abrupt change.
    if (!detected && samples[start]!.indoorC === a.indoorC) start = j - 1;
    window = Math.max(window, start);
    while (window + 1 < j && b.at - samples[window + 1]!.at >= 45 * MINUTE)
      window++;
    const left = samples[window]!;
    const right = samples[window + 1]!;
    if (b.at - left.at >= 45 * MINUTE) {
      const atStart =
        left.indoorC +
        ((right.indoorC - left.indoorC) * (b.at - 45 * MINUTE - left.at)) /
          (right.at - left.at);
      if (sign * (atStart - b.indoorC) >= 1.5) detected = true;
    }
  }
  if (samples.length) finish(samples.length - 1);
  return intervals;
}

export function validCoast(
  value: CoastEstimate | undefined,
): value is CoastEstimate {
  return (
    !!value &&
    Number.isFinite(value.leakPerMinute) &&
    value.leakPerMinute > 0 &&
    value.leakPerMinute <= 0.02 &&
    Number.isFinite(value.usedMinutes) &&
    value.usedMinutes >= 60
  );
}

/** Regress log distance over whole intervals; duration-weighted median rejects noisy intervals. */
export function estimateCoast(
  samples: readonly ThermalSample[],
): CoastEstimate | null {
  const usable = cleanSamples(samples);
  const hidden = unobservedOffIntervals(usable);
  const estimates: Array<{ leak: number; minutes: number }> = [];
  let run: ThermalSample[] = [];
  const finish = () => {
    if (run.length >= 4) {
      const first = run[0]!;
      const minutes = (run.at(-1)!.at - first.at) / MINUTE;
      const meanX = minutes / 2;
      const ys = run.map((s) => Math.log(Math.abs(s.indoorC - s.outdoorC)));
      const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
      let xy = 0,
        xx = 0;
      for (let i = 0; i < run.length; i++) {
        const x = (run[i]!.at - first.at) / MINUTE - meanX;
        xy += x * (ys[i]! - meanY);
        xx += x * x;
      }
      const leak = -xy / xx;
      if (leak > 0 && leak <= 0.02) estimates.push({ leak, minutes });
    }
    run = [];
  };
  for (const sample of usable) {
    const passive =
      sample.power === "off"
        ? sample.minutesSinceCommand >= 10
        : hidden.some(
            (r) => sample.at >= r.start + 2 * GRID && sample.at <= r.end,
          );
    if (!passive || Math.abs(sample.indoorC - sample.outdoorC) < 3) {
      finish();
      continue;
    }
    const previous = run.at(-1);
    if (
      previous &&
      (!continuous(previous, sample) ||
        (previous.indoorC - previous.outdoorC) *
          (sample.indoorC - sample.outdoorC) <=
          0)
    )
      finish();
    run.push(sample);
  }
  finish();
  const usedMinutes = estimates.reduce((sum, e) => sum + e.minutes, 0);
  if (usedMinutes < 60) return null;
  estimates.sort((a, b) => a.leak - b.leak);
  let weight = 0;
  const median = estimates.find(
    (e) => (weight += e.minutes) >= usedMinutes / 2,
  )!;
  return { leakPerMinute: median.leak, usedMinutes };
}

/** Slowest loss trusted for OFF. This home measured 0.0042; weak heating can look slower. */
const MIN_OFF_LEAK = 0.003;

/** No solar/occupant gains. Check the applicable band at every step and at exact band boundaries. */
export function projectCoast(
  coast: CoastEstimate | undefined,
  indoorC: number,
  weather: Weather | null,
  settings: SettingsValues,
  now: number,
): { safeForOff: boolean; minutesToBandExit: number | null } {
  const unavailable = { safeForOff: false, minutesToBandExit: null };
  if (!validCoast(coast) || !Number.isFinite(indoorC)) return unavailable;
  const outdoorAt = createOutdoorAt(weather, now);
  if (
    !outdoorAt ||
    !weather?.forecast.some(
      (p) =>
        Date.parse(p.at) >= now + 180 * MINUTE &&
        Number.isFinite(p.temperatureC),
    )
  )
    return unavailable;
  const times = new Set(Array.from({ length: 37 }, (_, i) => i * STEP));
  // sleepWindow also gives the previous start when daytime precedes tonight's sleep.
  for (const at of [now, now + 180 * MINUTE]) {
    const sleep = sleepWindow(at, settings);
    for (const boundary of [sleep.start, sleep.end])
      if (boundary > now && boundary < now + 180 * MINUTE)
        times.add((boundary - now) / MINUTE);
  }
  const heat = settings.season === "heat";
  const offLeak = Math.max(coast.leakPerMinute, MIN_OFF_LEAK);
  // temperatureC is the displayed estimate; worstC decides OFF and never trusts
  // a forecast that is kinder than the outdoor temperature observed now.
  let temperatureC = indoorC,
    worstC = indoorC,
    previous = 0,
    safeForOff = true;
  let minutesToBandExit: number | null = null;
  for (const minute of [...times].sort((a, b) => a - b)) {
    const outdoor = outdoorAt((previous + minute) / 2);
    if (!Number.isFinite(outdoor) || !Number.isFinite(outdoorAt(minute)))
      return unavailable;
    temperatureC =
      outdoor +
      (temperatureC - outdoor) *
        Math.exp(-coast.leakPerMinute * (minute - previous));
    const worstOutdoor = heat
      ? Math.min(outdoor, weather.temperatureC)
      : Math.max(outdoor, weather.temperatureC);
    worstC =
      worstOutdoor +
      (worstC - worstOutdoor) * Math.exp(-offLeak * (minute - previous));
    for (const at of minute
      ? [now + minute * MINUTE - 1, now + minute * MINUTE]
      : [now]) {
      const band =
        settings.comfortBands[settings.season][
          sleepWindow(at, settings).active ? "sleep" : "day"
        ];
      const remaining = heat ? worstC - band.minC : band.maxC - worstC;
      if (remaining < 0.5) safeForOff = false;
      if (
        (temperatureC < band.minC || temperatureC > band.maxC) &&
        minutesToBandExit === null
      )
        minutesToBandExit = minute;
    }
    previous = minute;
  }
  return { safeForOff, minutesToBandExit };
}

type Pair = { sample: ThermalSample; rate: number };
function pairs(samples: readonly ThermalSample[]): Pair[] {
  const result: Pair[] = [];
  for (let i = 0; i < samples.length - 1; i++) {
    const sample = samples[i]!;
    const next = samples[i + 1]!;
    if (
      continuous(sample, next) &&
      (sample.power === "on" || sample.minutesSinceCommand >= 20)
    )
      result.push({ sample, rate: (next.indoorC - sample.indoorC) / STEP });
  }
  return result;
}

function sampleHours(
  samples: readonly ThermalSample[],
): ThermalMetrics["sampleHours"] {
  const hours = { off: 0, heat: 0, cool: 0 };
  for (const { sample } of pairs(samples))
    hours[sample.power === "off" ? "off" : sample.mode!] += STEP / 60;
  return hours;
}

function passive(
  params: ThermalParams,
  indoorC: number,
  outdoorC: number,
): number {
  return params.leakPerMinute * (outdoorC - indoorC) + params.gainCPerMinute;
}

function drive(
  params: ThermalParams,
  indoorC: number,
  desired: DesiredAcState | null,
): number {
  if (!desired || desired.power === "off") return 0;
  const mode = params[desired.mode];
  if (!mode) return NaN;
  const value = mode.kPerMinute * (desired.setpointC + mode.offsetC - indoorC);
  return desired.mode === "heat" ? Math.max(0, value) : Math.min(0, value);
}

function validPassive(p: ThermalParams): boolean {
  return (
    Number.isFinite(p.leakPerMinute) &&
    Number.isFinite(p.gainCPerMinute) &&
    p.leakPerMinute >= 0 &&
    p.leakPerMinute <= 0.02 &&
    Math.abs(p.gainCPerMinute) <= 0.05
  );
}

function validDrive(leak: number, mode: ThermalParams["heat"]): boolean {
  return (
    !!mode &&
    Number.isFinite(mode.offsetC) &&
    mode.kPerMinute > 0 &&
    mode.kPerMinute <= 0.2 &&
    Math.abs(mode.offsetC) <= 5 &&
    STEP * (leak + mode.kPerMinute) < 1
  );
}

/** Ridge regression for passive heat transfer; one-dimensional offset search for each AC mode. */
export function fit(samples: readonly ThermalSample[]): ThermalParams {
  const rows = pairs(cleanSamples(samples));
  const off = rows.filter((r) => r.sample.power === "off");
  const params: ThermalParams = {
    leakPerMinute: 0,
    gainCPerMinute: 0,
    heat: null,
    cool: null,
  };
  if (!off.length) return params;
  let meanX = 0,
    meanY = 0;
  for (const { sample, rate } of off) {
    meanX += sample.outdoorC - sample.indoorC;
    meanY += rate;
  }
  meanX /= off.length;
  meanY /= off.length;
  let covariance = 0,
    variance = 0;
  for (const { sample, rate } of off) {
    const dx = sample.outdoorC - sample.indoorC - meanX;
    covariance += dx * (rate - meanY);
    variance += dx * dx;
  }
  const leakPerMinute = covariance / (variance + 1e-6);
  const gainCPerMinute = meanY - leakPerMinute * meanX;
  if (!validPassive({ ...params, leakPerMinute, gainCPerMinute }))
    return params;
  params.leakPerMinute = leakPerMinute;
  params.gainCPerMinute = gainCPerMinute;
  for (const mode of ["heat", "cool"] as const) {
    const on = rows
      .filter((r) => r.sample.power === "on" && r.sample.mode === mode)
      .map(({ sample, rate }) => ({
        delta: sample.setpointC! - sample.indoorC,
        residual: rate - passive(params, sample.indoorC, sample.outdoorC),
      }));
    if (!on.length) continue;
    let bestLoss = Infinity,
      bestK = 0,
      bestOffset = 0;
    const search = (offsetC: number) => {
      let xx = 1e-6,
        xy = 0,
        yy = 0;
      for (const { delta, residual } of on) {
        const x =
          mode === "heat"
            ? Math.max(0, delta + offsetC)
            : Math.min(0, delta + offsetC);
        xx += x * x;
        xy += x * residual;
        yy += residual * residual;
      }
      const k = Math.max(0, xy / xx);
      const loss = yy - 2 * k * xy + k * k * xx;
      if (loss < bestLoss) {
        bestLoss = loss;
        bestK = k;
        bestOffset = offsetC;
      }
    };
    for (let i = -50; i <= 50; i++) search(i / 10);
    const center = bestOffset;
    for (let i = -9; i <= 9; i++) search(center + i / 100);
    const active = { kPerMinute: bestK, offsetC: bestOffset };
    if (validDrive(leakPerMinute, active)) params[mode] = active;
  }
  return params;
}

/** Euler integration on the same five-minute grid used for fitting. Null desired means OFF. */
export function simulate(
  params: ThermalParams,
  state: Pick<ThermalProjectionState, "indoorC" | "outdoorAt">,
  desired: DesiredAcState | null,
  horizonMinutes = 60,
): ThermalSimulation | null {
  if (
    !state.outdoorAt ||
    !Number.isFinite(state.indoorC) ||
    !Number.isFinite(horizonMinutes) ||
    horizonMinutes < 0 ||
    horizonMinutes > 120
  )
    return null;
  let indoorC = state.indoorC,
    driveIntegral = 0;
  const points = [{ minutesAhead: 0, temperatureC: indoorC }];
  for (let minute = 0; minute < horizonMinutes; minute += STEP) {
    const outdoorC = state.outdoorAt(minute);
    const active = drive(params, indoorC, desired);
    const dt = Math.min(STEP, horizonMinutes - minute);
    indoorC += dt * (passive(params, indoorC, outdoorC) + active);
    driveIntegral += dt * Math.abs(active);
    if (!Number.isFinite(indoorC) || !Number.isFinite(driveIntegral))
      return null;
    indoorC = Math.max(-50, Math.min(60, indoorC));
    points.push({ minutesAhead: minute + dt, temperatureC: indoorC });
  }
  return { points, driveIntegral };
}

type Errors = { e30: number[]; e60: number[]; baseline: number[] };
type HoldoutMetrics = ThermalMetrics["byState"]["off"];
function metric(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value >= 0 && value <= 50
    ? value
    : null;
}

function sanitizeMetrics(m: HoldoutMetrics) {
  m.mae30C = metric(m.mae30C);
  m.mae60C = metric(m.mae60C);
  m.p90At60C = metric(m.p90At60C);
  m.baselineMae60C = metric(m.baselineMae60C);
  return m;
}

// Recheck persisted models trained before coefficient and error limits were enforced.
export function sanitizeStoredModel(model: ThermalModel): ThermalModel | null {
  if (!validPassive(model.params)) return null;
  if (!validCoast(model.coast)) delete model.coast;
  sanitizeMetrics(model.metrics);
  const states = model.metrics.byState;
  for (const m of Object.values(states)) sanitizeMetrics(m);
  for (const mode of ["heat", "cool"] as const) {
    if (!validDrive(model.params.leakPerMinute, model.params[mode]))
      model.params[mode] = null;
  }
  model.readyModes = model.readyModes.filter(
    (mode) => model.params[mode] && passes(states.off) && passes(states[mode]),
  );
  if (!model.readyModes.length) model.status = "learning";
  return model;
}

function metrics(errors: Errors): HoldoutMetrics {
  const mean = (values: number[]) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const sorted = [...errors.e60].sort((a, b) => a - b);
  return sanitizeMetrics({
    holdoutWindows: sorted.length,
    mae30C: mean(errors.e30),
    mae60C: mean(errors.e60),
    p90At60C: sorted[Math.ceil(sorted.length * 0.9) - 1] ?? null,
    baselineMae60C: mean(errors.baseline),
  });
}
function passes(m: HoldoutMetrics): boolean {
  return (
    m.holdoutWindows >= 12 &&
    m.mae30C !== null &&
    m.mae30C <= 0.5 &&
    m.p90At60C !== null &&
    m.p90At60C <= 1 &&
    m.mae60C !== null &&
    m.baselineMae60C !== null &&
    m.mae60C < m.baselineMae60C
  );
}

/** Evaluate only uninterrupted, constant-command windows; no fitting occurs in holdout. */
export function validate(
  params: ThermalParams,
  holdout: readonly ThermalSample[],
): ThermalValidation {
  const samples = cleanSamples(holdout);
  const empty = (): Errors => ({ e30: [], e60: [], baseline: [] });
  const groups = { off: empty(), heat: empty(), cool: empty() };
  for (let start = 0; start + 12 < samples.length; start++) {
    const first = samples[start]!;
    if (first.power === "off" && first.minutesSinceCommand < 20) continue;
    let uninterrupted = true;
    for (let j = start; j < start + 12; j++)
      if (!continuous(samples[j]!, samples[j + 1]!)) {
        uninterrupted = false;
        break;
      }
    if (!uninterrupted) continue;
    const desired: DesiredAcState | null =
      first.power === "off"
        ? null
        : {
            power: "on",
            mode: first.mode!,
            setpointC: first.setpointC!,
            fan: "auto",
          };
    const simulation = simulate(
      params,
      {
        indoorC: first.indoorC,
        outdoorAt: (minutesAhead) =>
          samples[start + Math.round(minutesAhead / STEP)]!.outdoorC,
      },
      desired,
    );
    if (!simulation) continue;
    const errors = groups[first.power === "off" ? "off" : first.mode!];
    errors.e30.push(
      Math.abs(
        simulation.points[6]!.temperatureC - samples[start + 6]!.indoorC,
      ),
    );
    errors.e60.push(
      Math.abs(
        simulation.points[12]!.temperatureC - samples[start + 12]!.indoorC,
      ),
    );
    errors.baseline.push(
      Math.abs(first.indoorC - samples[start + 12]!.indoorC),
    );
  }
  const byState = {
    off: metrics(groups.off),
    heat: metrics(groups.heat),
    cool: metrics(groups.cool),
  };
  const states = Object.values(byState);
  const worst = (key: keyof HoldoutMetrics) => {
    const values = states.map((m) => m[key]).filter((v) => v !== null);
    return values.length ? Math.max(...values) : null;
  };
  const passiveReady = validPassive(params) && passes(byState.off);
  return {
    metrics: {
      byState,
      sampleHours: sampleHours(samples),
      holdoutWindows: states.reduce((sum, m) => sum + m.holdoutWindows, 0),
      mae30C: worst("mae30C"),
      mae60C: worst("mae60C"),
      p90At60C: worst("p90At60C"),
      baselineMae60C: worst("baselineMae60C"),
    },
    passiveReady,
    readyModes: passiveReady
      ? (["heat", "cool"] as const).filter(
          (mode) =>
            validDrive(params.leakPerMinute, params[mode]) &&
            passes(byState[mode]),
        )
      : [],
  };
}

export function trainThermalModel(
  samples: readonly ThermalSample[],
  now: number,
): ThermalModel {
  const hidden = unobservedOffIntervals(cleanSamples(samples));
  const usable = cleanSamples(samples).filter(
    (s) =>
      s.power === "off" ||
      !hidden.some((r) => s.at >= r.start && s.at <= r.end),
  );
  const split = Math.floor(usable.length * 0.75);
  const params = fit(usable.slice(0, split));
  const validation = validate(params, usable.slice(split));
  const hours = sampleHours(usable);
  const readyModes =
    hours.off + 1e-9 >= 4 && validation.passiveReady
      ? validation.readyModes.filter((mode) => hours[mode] + 1e-9 >= 6)
      : [];
  return {
    version: THERMAL_VERSION,
    trainedAt: new Date(now).toISOString(),
    status: readyModes.length ? "ready" : "learning",
    readyModes,
    params,
    metrics: { ...validation.metrics, sampleHours: hours },
  };
}

/** Null desired means keep; a null keep is the OFF baseline. Explicit OFF uses power='off'. */
export function createProjector(
  model: ThermalModel | null,
  state: ThermalProjectionState,
): Projector {
  const canUse = (desired: DesiredAcState | null) =>
    model?.status === "ready" &&
    (!desired ||
      desired.power === "off" ||
      model.readyModes.includes(desired.mode));
  return {
    status: model?.status ?? "learning",
    project(desired, keep) {
      const instruction = desired ?? keep;
      if (!model || !canUse(instruction) || !canUse(keep)) return null;
      const operatingState =
        instruction?.power === "on" ? instruction.mode : "off";
      const uncertaintyC = metric(
        model.metrics.byState[operatingState].p90At60C,
      );
      if (uncertaintyC === null) return null;
      const proposed = simulate(model.params, state, instruction, 120);
      const baseline = simulate(model.params, state, keep);
      if (!proposed || !baseline) return null;
      // Energy is the integral over 60 minutes, while band exit looks ahead to 120.
      const energy = simulate(model.params, state, instruction)?.driveIntegral;
      if (energy === undefined) return null;
      const exit = proposed.points.find(
        (p) =>
          p.temperatureC < state.band.minC || p.temperatureC > state.band.maxC,
      );
      return {
        minC: Math.min(
          ...proposed.points.slice(0, 13).map((p) => p.temperatureC),
        ),
        maxC: Math.max(
          ...proposed.points.slice(0, 13).map((p) => p.temperatureC),
        ),
        min120C: Math.min(...proposed.points.map((p) => p.temperatureC)),
        max120C: Math.max(...proposed.points.map((p) => p.temperatureC)),
        t15C: proposed.points[3]!.temperatureC,
        t30C: proposed.points[6]!.temperatureC,
        t60C: proposed.points[12]!.temperatureC,
        uncertaintyC: Math.max(0.2, uncertaintyC),
        minutesToBandExit: exit?.minutesAhead ?? null,
        relativeEnergy:
          !instruction || instruction.power === "off"
            ? 0
            : baseline.driveIntegral > 1e-9
              ? energy / baseline.driveIntegral
              : Math.max(0, Math.min(3, 1 + energy / 0.01)),
      };
    },
    setpointFor(mode, targetC) {
      if (
        !model ||
        model.status !== "ready" ||
        !model.readyModes.includes(mode) ||
        !state.outdoorAt ||
        !Number.isFinite(targetC)
      )
        return null;
      const active = model.params[mode];
      const outdoorC = state.outdoorAt(0);
      if (!active || active.kPerMinute <= 0 || !Number.isFinite(outdoorC))
        return null;
      const leak = model.params.leakPerMinute;
      const gain = model.params.gainCPerMinute;
      const minC = Math.max(16, Math.ceil(state.capability?.minC ?? 16));
      const maxC = Math.min(32, Math.floor(state.capability?.maxC ?? 32));
      let best: number | null = null,
        bestDistance = Infinity;
      // Equal steady states choose the setting with the smaller one-sided drive.
      for (let i = minC; i <= maxC; i++) {
        const setpoint = mode === "heat" ? i : maxC - (i - minC);
        const activeEquilibrium =
          (leak * outdoorC +
            gain +
            active.kPerMinute * (setpoint + active.offsetC)) /
          (leak + active.kPerMinute);
        const passiveEquilibrium =
          leak > 0
            ? outdoorC + gain / leak
            : gain === 0
              ? activeEquilibrium
              : gain > 0
                ? Infinity
                : -Infinity;
        const equilibrium =
          mode === "heat"
            ? Math.max(passiveEquilibrium, activeEquilibrium)
            : Math.min(passiveEquilibrium, activeEquilibrium);
        const distance = Math.abs(equilibrium - targetC);
        if (distance < bestDistance) {
          best = setpoint;
          bestDistance = distance;
        }
      }
      return best;
    },
  };
}

/** Median command minus observation after an unchanged ON setting has settled for an hour. */
export function learnSteadyOffsets(
  measurements: readonly SensorReading[],
  commands: readonly CommandRecord[],
  now: number,
  previous?: { heat: number; cool: number },
): { heat: number; cool: number } {
  const offsets = { heat: [] as number[], cool: [] as number[] };
  const events = commands
    .filter((c) =>
      ["api_accepted", "issuing", "outcome_unknown"].includes(c.result),
    )
    .map((command) => ({
      at: Date.parse(command.dispatchedAt ?? command.preparedAt),
      command,
    }))
    .filter((e) => Number.isFinite(e.at) && e.at <= now)
    .sort(
      (a, b) =>
        a.at - b.at ||
        a.command.commandGeneration - b.command.commandGeneration,
    );
  let cursor = 0;
  let desired: DesiredAcState | null = null;
  let since = Infinity;
  const minutes = new Set<number>();
  const observations: ThermalSample[] = [];
  for (const sensor of [...measurements].sort(
    (a, b) => Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt),
  )) {
    const at = Date.parse(sensor.fetchedAt);
    if (!Number.isFinite(at) || at < now - 1440 * MINUTE || at > now) continue;
    while (cursor < events.length && events[cursor]!.at <= at) {
      const event = events[cursor++]!;
      if (event.command.result !== "api_accepted") {
        desired = null;
        since = Infinity;
      } else {
        const next = event.command.desiredState;
        if (
          !desired ||
          desired.power !== next.power ||
          desired.mode !== next.mode ||
          desired.setpointC !== next.setpointC
        )
          since = event.at;
        desired = next;
      }
    }
    const minute = Math.floor(at / MINUTE);
    if (
      desired?.power !== "on" ||
      sensor.quality === "invalid" ||
      !Number.isFinite(sensor.temperatureC) ||
      minutes.has(minute)
    )
      continue;
    minutes.add(minute);
    observations.push({
      at,
      indoorC: sensor.temperatureC,
      outdoorC: 0,
      power: "on",
      mode: desired.mode,
      setpointC: desired.setpointC,
      minutesSinceCommand: (at - since) / MINUTE,
    });
  }
  const hidden = unobservedOffIntervals(observations);
  for (const point of observations) {
    if (
      point.minutesSinceCommand >= 60 &&
      !hidden.some((r) => point.at >= r.start && point.at <= r.end)
    )
      offsets[point.mode!].push(point.setpointC! - point.indoorC);
  }
  const result = { heat: previous?.heat ?? 1, cool: previous?.cool ?? -1 };
  for (const mode of ["heat", "cool"] as const) {
    const values = offsets[mode].sort((a, b) => a - b);
    if (values.length >= 30) {
      const middle = Math.floor(values.length / 2);
      result[mode] =
        values.length % 2
          ? values[middle]!
          : (values[middle - 1]! + values[middle]!) / 2;
    }
    const sign = mode === "heat" ? 1 : -1;
    if (!Number.isFinite(result[mode])) result[mode] = sign;
    result[mode] = sign * Math.max(-2, Math.min(3, sign * result[mode]));
  }
  return result;
}
