import type {
  CommandRecord,
  DesiredAcState,
  SensorReading,
  SettingsValues,
  Weather,
} from "../generated/contracts";
import type { Projection, ThermalModel } from "./optimizer-types";
import { energyTarget } from "./candidates";
import { sleepWindow } from "./time";
import { MINUTE } from "./types";

// Structural boundary: the candidate lane owns its concrete Candidate type.
export type OptimizerCandidate = {
  id: "hold" | "on" | "steady" | "stronger" | "weaker" | "off";
  action: "hold" | "set" | "off";
  desired: DesiredAcState | null;
  basis?: "need" | "excess" | "band" | "predictive" | "energy";
  suppression?: { reason: string; resumeAt: number | null };
  projection: Projection | null;
};
type Band = { minC: number; maxC: number };
type HistoryPoint = { at: string; temperatureC: number };
export const MAX_OPTIMIZER_CONTEXT_CHARS = 16_000;
export const OPTIMIZER_OBJECTIVE =
  "快適帯の維持を最優先に、次に消費の小ささ（relativeEnergy）、最後に送信回数の少なさを優先する。就寝中は特に送信を控える。";

export type OptimizerContext = {
  now: string;
  season: SettingsValues["season"];
  band: Band;
  nextBand: { band: Band; inMinutes: number } | null;
  sleep: { active: boolean; remainingMinutes: number | null };
  room: {
    temperatureC: number | null;
    relativeHumidityPct: number | null;
    history: HistoryPoint[];
    slopeCPerMinute: number | null;
  };
  outdoor: {
    temperatureC: number | null;
    forecast: HistoryPoint[];
  };
  ac: {
    power: "on" | "off" | "unknown";
    mode: DesiredAcState["mode"] | null;
    setpointC: number | null;
    minutesSinceCommand: number | null;
    confidence: "likely" | "uncertain";
  };
  budget: {
    commandsLastHour: number;
    remainingOptionalCommands: number;
    quiet: boolean;
  };
  model: {
    status: ThermalModel["status"];
    mae30C: number | null;
    p90At60C: number | null;
  };
  candidates: Array<{
    id: OptimizerCandidate["id"];
    action: OptimizerCandidate["action"];
    setpointC: number | null;
    basis: NonNullable<OptimizerCandidate["basis"]> | null;
    expectedSteadyC: number | null;
    projection: Projection | null;
  }>;
  targetC: number;
  steadyOffsetC: number;
  objective: string;
};

export type OptimizerContextInput = {
  now: number;
  settings: SettingsValues;
  /** The caller supplies a usable sensor and fresh weather, or null. */
  sensor: Pick<SensorReading, "temperatureC" | "relativeHumidityPct"> | null;
  history: readonly HistoryPoint[];
  slopeCPerMinute: number | null;
  weather: Weather | null;
  lastCommand: CommandRecord | null;
  /** Can be uncertain even with an accepted command, e.g. after an unknown outcome. */
  acConfidence?: OptimizerContext["ac"]["confidence"];
  commandsLastHour: number;
  model: Pick<ThermalModel, "status" | "metrics" | "steadyOffsetsC"> | null;
  steadyOffsetC?: number;
  candidates: readonly OptimizerCandidate[];
};

const jst = (at: number): string =>
  new Date(at + 9 * 60 * MINUTE).toISOString().slice(0, -1) + "+09:00";
const finite = (n: number | null | undefined): number | null =>
  typeof n === "number" && Number.isFinite(n) ? n : null;
const until = (now: number, at: number): number =>
  Math.max(0, (at - now) / MINUTE);

/** Builds an allowlisted snapshot; settings, coordinates and raw commands never enter the prompt. */
export function buildOptimizerContext(
  input: OptimizerContextInput,
): OptimizerContext {
  const { now, settings } = input;
  const sleep = sleepWindow(now, settings);
  const bands = settings.comfortBands[settings.season];
  const band = bands[sleep.active ? "sleep" : "day"];
  const next = bands[sleep.active ? "day" : "sleep"];
  const startMinute =
    Number(settings.sleep.start.slice(0, 2)) * 60 +
    Number(settings.sleep.start.slice(3));
  const day =
    Math.floor((now + 9 * 60 * MINUTE) / (1440 * MINUTE)) * 1440 * MINUTE -
    9 * 60 * MINUTE;
  const startToday = day + startMinute * MINUTE;
  const nextStart = startToday > now ? startToday : startToday + 1440 * MINUTE;

  // Twelve right-aligned five-minute means cover the last sixty minutes.
  const buckets = new Map<number, { sum: number; count: number }>();
  for (const point of input.history) {
    const age = now - Date.parse(point.at);
    if (
      !Number.isFinite(age) ||
      age < 0 ||
      age >= 60 * MINUTE ||
      !Number.isFinite(point.temperatureC)
    )
      continue;
    const bucket = Math.floor(age / (5 * MINUTE));
    const previous = buckets.get(bucket) ?? { sum: 0, count: 0 };
    previous.sum += point.temperatureC;
    previous.count++;
    buckets.set(bucket, previous);
  }
  const history = [...buckets.entries()]
    .sort(([a], [b]) => b - a)
    .map(([bucket, value]) => ({
      at: jst(now - bucket * 5 * MINUTE),
      temperatureC: value.sum / value.count,
    }));
  const weather = input.weather;
  const hourly = new Map<number, HistoryPoint>();
  for (const point of [...(weather?.forecast ?? [])].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  )) {
    const ahead = Date.parse(point.at) - now;
    if (
      !Number.isFinite(ahead) ||
      ahead <= 0 ||
      ahead > 360 * MINUTE ||
      !Number.isFinite(point.temperatureC)
    )
      continue;
    const hour = Math.ceil(ahead / (60 * MINUTE));
    if (!hourly.has(hour))
      hourly.set(hour, {
        at: jst(Date.parse(point.at)),
        temperatureC: point.temperatureC,
      });
  }
  const last = input.lastCommand;
  const accepted = last?.result === "api_accepted";
  const desired = accepted ? last.desiredState : null;
  const commandAt = last?.dispatchedAt ? Date.parse(last.dispatchedAt) : NaN;
  const sends = Math.max(0, Math.floor(input.commandsLastHour));
  const offsetC =
    input.steadyOffsetC ??
    input.model?.steadyOffsetsC?.[settings.season] ??
    (settings.season === "heat" ? 1 : -1);
  const steadyTemperature = (state: DesiredAcState | null): number | null =>
    state?.power === "on" && state.mode === settings.season
      ? state.setpointC - offsetC
      : null;
  const context: OptimizerContext = {
    now: jst(now),
    season: settings.season,
    band: { minC: band.minC, maxC: band.maxC },
    nextBand:
      settings.sleep.start === settings.sleep.end ||
      (band.minC === next.minC && band.maxC === next.maxC)
        ? null
        : {
            band: { minC: next.minC, maxC: next.maxC },
            inMinutes: until(now, sleep.active ? sleep.end : nextStart),
          },
    sleep: {
      active: sleep.active,
      remainingMinutes: sleep.active ? until(now, sleep.end) : null,
    },
    room: {
      temperatureC: finite(input.sensor?.temperatureC),
      relativeHumidityPct: finite(input.sensor?.relativeHumidityPct),
      history,
      slopeCPerMinute: finite(input.slopeCPerMinute),
    },
    outdoor: {
      temperatureC: finite(weather?.temperatureC),
      forecast: [...hourly.values()],
    },
    ac: {
      power: desired?.power ?? "unknown",
      mode: desired?.power === "on" ? desired.mode : null,
      setpointC: desired?.power === "on" ? desired.setpointC : null,
      minutesSinceCommand:
        Number.isFinite(commandAt) && commandAt <= now
          ? (now - commandAt) / MINUTE
          : null,
      confidence: accepted ? (input.acConfidence ?? "likely") : "uncertain",
    },
    budget: {
      commandsLastHour: sends,
      remainingOptionalCommands: Math.max(0, 3 - sends),
      quiet: sleep.active,
    },
    model: {
      status: input.model?.status ?? "learning",
      mae30C: finite(input.model?.metrics.mae30C),
      p90At60C: finite(input.model?.metrics.p90At60C),
    },
    candidates: input.candidates.map((c) => ({
      id: c.id,
      action: c.action,
      setpointC: c.desired?.power === "on" ? c.desired.setpointC : null,
      basis: c.basis ?? null,
      expectedSteadyC: steadyTemperature(
        c.desired ?? (c.action === "hold" ? desired : null),
      ),
      projection:
        c.projection === null
          ? null
          : {
              minC: c.projection.minC,
              maxC: c.projection.maxC,
              t15C: c.projection.t15C,
              t30C: c.projection.t30C,
              t60C: c.projection.t60C,
              uncertaintyC: c.projection.uncertaintyC,
              minutesToBandExit: c.projection.minutesToBandExit,
              relativeEnergy: c.projection.relativeEnergy,
            },
    })),
    targetC: energyTarget(settings.season, band),
    steadyOffsetC: offsetC,
    objective: OPTIMIZER_OBJECTIVE,
  };
  // Never truncate candidates or projections: choose rules if the complete snapshot is too large.
  if (JSON.stringify(context).length > MAX_OPTIMIZER_CONTEXT_CHARS)
    throw new Error("optimizer_context_too_large");
  return context;
}
