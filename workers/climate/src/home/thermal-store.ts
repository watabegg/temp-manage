import {
  prepareSamples,
  estimateCoast,
  learnSteadyOffsets,
  sanitizeStoredModel,
  THERMAL_VERSION,
  trainThermalModel,
} from "../domain/thermal";
import type { ThermalModel, ThermalSample } from "../domain/optimizer-types";
import type {
  CommandRecord,
  SensorReading,
  Weather,
} from "../generated/contracts";
import type { Repository } from "./repository";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (at: number) => new Date(at).toISOString();
type JsonRow = { data_json: string };

/** Read raw observations, not the 15-minute/1-hour aggregates or weather forecasts. */
export function loadThermalSamples(
  repo: Repository,
  now: number,
): ThermalSample[] {
  const end = Math.floor(now / 300_000) * 300_000;
  const from = end - 14 * DAY;
  const measurements = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM measurements WHERE at>=? AND at<? ORDER BY at LIMIT 20160",
      iso(from),
      iso(end),
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as SensorReading);
  const weather = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM weather WHERE at>=? AND at<=? ORDER BY at",
      iso(from - 90 * 60_000),
      iso(now),
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as Weather);
  const commands = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM commands WHERE at>=? AND at<=? AND status IN ('api_accepted','outcome_unknown','issuing') ORDER BY at,generation",
      iso(from - 30 * 60_000),
      iso(now),
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as CommandRecord);
  // The initial instruction may be older than the entire training window.
  const prior = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM commands WHERE at<? AND status='api_accepted' ORDER BY at DESC,generation DESC LIMIT 1",
      iso(from - 30 * 60_000),
    )
    .toArray()[0];
  if (prior) commands.unshift(JSON.parse(prior.data_json) as CommandRecord);
  return prepareSamples(measurements, weather, commands);
}

/** A different model version is never silently reused. */
export function loadThermalModel(repo: Repository): ThermalModel | null {
  const row = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM optimizer_state WHERE id=?",
      THERMAL_VERSION,
    )
    .toArray()[0];
  if (!row) return null;
  try {
    const model = JSON.parse(row.data_json) as ThermalModel;
    return model.version === THERMAL_VERSION &&
      Number.isFinite(Date.parse(model.trainedAt))
      ? sanitizeStoredModel(model)
      : null;
  } catch {
    return null;
  }
}

/** The caller fences training with runtime.lastThermalTrainingHour. */
export function updateThermalModel(
  repo: Repository,
  now: number,
): ThermalModel {
  const existing = loadThermalModel(repo);
  const samples = loadThermalSamples(repo, now);
  const model = trainThermalModel(samples, now);
  const coast = estimateCoast(samples) ?? existing?.coast;
  if (coast) model.coast = coast;
  const measurements = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM measurements WHERE at>=? AND at<=? ORDER BY at",
      iso(now - DAY),
      iso(now),
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as SensorReading);
  const commands = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM commands WHERE at>=? AND at<=? AND status IN ('api_accepted','outcome_unknown','issuing') ORDER BY at,generation",
      iso(now - DAY - HOUR),
      iso(now),
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as CommandRecord);
  const prior = repo.storage.sql
    .exec<JsonRow>(
      "SELECT data_json FROM commands WHERE at<? AND status IN ('api_accepted','outcome_unknown','issuing') ORDER BY at DESC,generation DESC LIMIT 1",
      iso(now - DAY - HOUR),
    )
    .toArray()[0];
  if (prior) commands.unshift(JSON.parse(prior.data_json) as CommandRecord);
  model.steadyOffsetsC = learnSteadyOffsets(
    measurements,
    commands,
    now,
    existing?.steadyOffsetsC,
  );
  repo.storage.sql.exec(
    "INSERT OR REPLACE INTO optimizer_state(id,at,data_json) VALUES(?,?,?)",
    THERMAL_VERSION,
    model.trainedAt,
    JSON.stringify(model),
  );
  return model;
}
