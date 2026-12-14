import { train, calibrated, type Sample } from "../domain/calibration";
import { iso, type Trend } from "../domain/types";
import { sleepWindow } from "../domain/time";
import type { ForecastMetrics, PredictionModel } from "../generated/contracts";
import type { Repository } from "./repository";

export function updateCalibration(repo: Repository, now: number) {
  const rows = repo.storage.sql
    .exec<{
      at: string;
      due_at: string;
      baseline_c: number;
      actual_c: number;
      night: string;
      slope: number;
    }>(
      `
 SELECT at,due_at,baseline_c,actual_c,json_extract(input_snapshot,'$.nightId') AS night,
 json_extract(input_snapshot,'$.trend.slopeCPerMinute') AS slope FROM forecasts
 WHERE at>=? AND json_extract(input_snapshot,'$.nightId') IS NOT NULL AND actual_c IS NOT NULL
 AND baseline_c IS NOT NULL AND json_extract(data_json,'$.intervened')=0
 AND json_extract(data_json,'$.kind')='trend_continuation' AND json_extract(data_json,'$.horizonMinutes')=30
 AND json_extract(data_json,'$.temperatureC') IS NOT NULL
 ORDER BY at DESC LIMIT 1500`,
      iso(now - 30 * 86400000),
    )
    .toArray();
  const samples = rows.map((r): Sample => ({
    nightId: r.night,
    issuedAt: Date.parse(r.at),
    dueAt: Date.parse(r.due_at),
    slope: r.slope,
    baselineC: r.baseline_c,
    actualC: r.actual_c,
    intervened: false,
    confirmedOff: false,
    horizonMinutes: 30,
    kind: "trend_continuation",
  }));
  const result = train(samples, now);
  if (!result) {
    repo.storage.sql.exec(
      "DELETE FROM forecast_metrics WHERE id='night_holdout'",
    );
    return;
  }
  const { model, metrics } = result;
  repo.storage.sql.exec(
    "INSERT OR REPLACE INTO prediction_models(id,at,data_json) VALUES(?,?,?)",
    model.modelId,
    model.trainedAt,
    JSON.stringify(model),
  );
  repo.put("forecast_metrics", "night_holdout", metrics.windowTo, metrics);
}

export function nightTrend(
  repo: Repository,
  now: number,
  trend: Trend,
  temperature: number | undefined,
): Trend {
  if (
    temperature === undefined ||
    trend.status !== "heuristic" ||
    !sleepWindow(now, repo.settings().values).active
  )
    return trend;
  // Only locally validated models with matching holdout metrics may drive a decision.
  const row = repo.storage.sql
    .exec<{ model: string; metrics: string }>(
      "SELECT m.data_json AS model,h.data_json AS metrics FROM prediction_models m JOIN forecast_metrics h ON h.id='night_holdout' WHERE m.id='night_trend_30' AND m.at>=? AND h.at>=?",
      iso(now - 2 * 86400000),
      iso(now - 7 * 86400000),
    )
    .toArray()[0];
  if (!row) return trend;
  const model = JSON.parse(row.model) as PredictionModel,
    metrics = JSON.parse(row.metrics) as ForecastMetrics;
  if (model.calibrationVersion !== metrics.calibrationVersion) return trend;
  return calibrated(trend, temperature, { model, metrics });
}
