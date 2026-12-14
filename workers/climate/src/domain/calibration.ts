import { canPromote, type Evaluation } from "./prediction";
import { iso, type Trend } from "./types";
import type { ForecastMetrics, PredictionModel } from "../generated/contracts";

export type Sample = Omit<Evaluation, "predictionC"> & { slope: number };
export type Calibration = { model: PredictionModel; metrics: ForecastMetrics };
const clamp = (v: number) => Math.max(-50, Math.min(60, v));
const estimate = (model: PredictionModel, t: number, slope: number) =>
  clamp(
    t +
      Math.max(
        -2,
        Math.min(2, model.interceptC + model.coefficients[1]!.weight * slope),
      ),
  );

// Fit the change from persistence. Hold out at least 30 independent windows spanning at least three nights.
export function train(samples: Sample[], now: number): Calibration | null {
  const independent: Sample[] = [];
  for (const row of samples.sort((a, b) => a.issuedAt - b.issuedAt)) {
    if (
      row.kind !== "trend_continuation" ||
      row.horizonMinutes !== 30 ||
      row.intervened ||
      row.dueAt > now ||
      row.issuedAt < (independent.at(-1)?.dueAt ?? 0)
    )
      continue;
    independent.push(row);
  }
  if (independent.length < 60) return null;
  let split = independent.length - 30;
  const nights = new Set(independent.slice(split).map((v) => v.nightId));
  while (split > 30 && nights.size < 3)
    nights.add(independent[--split]!.nightId);
  if (nights.size < 3) return null;
  const fit = independent.slice(0, split);
  const x = fit.reduce((n, v) => n + v.slope, 0) / fit.length;
  const y = fit.reduce((n, v) => n + v.actualC - v.baselineC, 0) / fit.length;
  const variance = fit.reduce((n, v) => n + (v.slope - x) ** 2, 0);
  if (variance < 1e-8) return null;
  const weight =
    fit.reduce((n, v) => n + (v.slope - x) * (v.actualC - v.baselineC - y), 0) /
    variance;
  if (
    !Number.isFinite(weight) ||
    Math.abs(weight) > 100 ||
    Math.abs(y - weight * x) > 100
  )
    return null;
  const model: PredictionModel = {
    modelId: "night_trend_30",
    calibrationVersion: "night_" + now,
    trainedAt: iso(now),
    kind: "trend_continuation",
    horizonMinutes: 30,
    interceptC: y - weight * x,
    coefficients: [
      { feature: "indoor_temperature_c", weight: 1 },
      { feature: "temperature_trend_c_per_minute", weight },
    ],
  };
  const holdout = independent
    .slice(split)
    .map((v) => ({ ...v, predictionC: estimate(model, v.baselineC, v.slope) }));
  if (!canPromote(holdout)) return null;
  const errors = holdout
    .map((v) => Math.abs(v.actualC - v.predictionC))
    .sort((a, b) => a - b);
  const metrics: ForecastMetrics = {
    horizonMinutes: 30,
    kind: model.kind,
    windowFrom: iso(holdout[0]!.issuedAt),
    windowTo: iso(holdout.at(-1)!.dueAt),
    interventionClass: "unintervened",
    sampleCount: holdout.length,
    baselineMaeC:
      holdout.reduce((n, v) => n + Math.abs(v.actualC - v.baselineC), 0) /
      holdout.length,
    modelMaeC: errors.reduce((a, b) => a + b, 0) / errors.length,
    errorP90C: errors[Math.ceil(errors.length * 0.9) - 1]!,
    calibrationVersion: model.calibrationVersion,
  };
  return { model, metrics };
}
export function calibrated(
  trend: Trend,
  temperature: number,
  { model, metrics }: Calibration,
): Trend {
  const value = estimate(model, temperature, trend.slopeCPerMinute),
    width = metrics.errorP90C!;
  return {
    ...trend,
    status: "calibrated",
    prediction30C: value,
    horizonMinutes: 30,
    intervalC: { minC: clamp(value - width), maxC: clamp(value + width) },
  };
}
