import type {
  DailyControlMetrics,
  OptimizerMode,
  PolicyComparison,
} from "../domain/optimizer-types";
import type { DesiredAcState } from "../generated/contracts";
import type { Repository } from "./repository";

const DAY = 86_400_000;
const JST = 9 * 3_600_000;

export type MinuteMetricsInput = {
  now: number;
  policy: OptimizerMode;
  automationPermitted: boolean;
  /** null for a missing, stale or invalid reading. */
  temperatureC: number | null;
  band: { minC: number; maxC: number };
  /** Last accepted instruction; null when the state cannot be estimated. */
  estimatedAc: DesiredAcState | null;
  outdoorC: number | null;
};
export type SendMetricsInput = {
  now: number;
  policy: OptimizerMode;
  duringSleep: boolean;
  manual: boolean;
};
export type DecisionMetricsInput = {
  now: number;
  comparison: PolicyComparison;
  /** True only when an AI selection succeeded, not when falling back to rules. */
  aiUsed: boolean;
};

export function dateLocal(now: number): string {
  return new Date(now + JST).toISOString().slice(0, 10);
}

export function emptyDaily(
  now: number,
  policy: OptimizerMode,
): DailyControlMetrics {
  return {
    dateLocal: dateLocal(now),
    policy,
    observedMinutes: 0,
    outOfBandDegreeMinutes: 0,
    maxDeviationC: 0,
    estimatedOnMinutes: 0,
    setpointOutdoorDegreeHours: 0,
    irSends: 0,
    irSendsDuringSleep: 0,
    manualCommands: 0,
    aiDecisions: 0,
    aiDisagreedWithRule: 0,
  };
}

function withPolicy(
  daily: DailyControlMetrics,
  policy: OptimizerMode,
): DailyControlMetrics {
  return { ...daily, policy: daily.policy === policy ? policy : "mixed" };
}

/** One invocation represents one minute; the tick caller owns minute-slot deduplication. */
export function aggregateMinute(
  daily: DailyControlMetrics,
  input: MinuteMetricsInput,
): DailyControlMetrics {
  const next = withPolicy(daily, input.policy);
  if (
    input.automationPermitted &&
    input.temperatureC !== null &&
    Number.isFinite(input.temperatureC)
  ) {
    const deviation = Math.max(
      input.band.minC - input.temperatureC,
      input.temperatureC - input.band.maxC,
      0,
    );
    next.observedMinutes++;
    next.outOfBandDegreeMinutes += deviation;
    next.maxDeviationC = Math.max(next.maxDeviationC, deviation);
  }
  if (input.estimatedAc?.power === "on") {
    next.estimatedOnMinutes++;
    if (input.outdoorC !== null && Number.isFinite(input.outdoorC)) {
      next.setpointOutdoorDegreeHours +=
        Math.abs(input.estimatedAc.setpointC - input.outdoorC) / 60;
    }
  }
  return next;
}

export function aggregateSend(
  daily: DailyControlMetrics,
  input: SendMetricsInput,
): DailyControlMetrics {
  const next = withPolicy(daily, input.policy);
  next.irSends++;
  if (input.duringSleep) next.irSendsDuringSleep++;
  if (input.manual) next.manualCommands++;
  return next;
}

export function aggregateDecision(
  daily: DailyControlMetrics,
  input: DecisionMetricsInput,
): DailyControlMetrics {
  const next = withPolicy(daily, input.comparison.policy);
  if (input.aiUsed) {
    next.aiDecisions++;
    if (input.comparison.chosenCandidateId !== input.comparison.ruleCandidateId)
      next.aiDisagreedWithRule++;
  }
  return next;
}

function updateDaily(
  repo: Repository,
  now: number,
  policy: OptimizerMode,
  aggregate: (daily: DailyControlMetrics) => DailyControlMetrics,
): DailyControlMetrics {
  return repo.atomic(() => {
    const id = `daily:${dateLocal(now)}`;
    const row = repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM optimizer_state WHERE id=?",
        id,
      )
      .toArray()[0];
    const next = aggregate(
      row
        ? (JSON.parse(row.data_json) as DailyControlMetrics)
        : emptyDaily(now, policy),
    );
    repo.put("optimizer_state", id, new Date(now).toISOString(), next);
    return next;
  });
}

export function recordMinute(
  repo: Repository,
  input: MinuteMetricsInput,
): DailyControlMetrics {
  return updateDaily(repo, input.now, input.policy, (daily) =>
    aggregateMinute(daily, input),
  );
}

/** Call once per dispatched IR request (including uncertain outcomes), never on retries of the same event. */
export function recordSend(
  repo: Repository,
  input: SendMetricsInput,
): DailyControlMetrics {
  return updateDaily(repo, input.now, input.policy, (daily) =>
    aggregateSend(daily, input),
  );
}

export function recordDecision(
  repo: Repository,
  input: DecisionMetricsInput,
): DailyControlMetrics {
  return updateDaily(repo, input.now, input.comparison.policy, (daily) =>
    aggregateDecision(daily, input),
  );
}

/** Newest first, covering today and the preceding days; missing days are not zero-filled. */
export function recentDaily(
  repo: Repository,
  days: number,
  now = Date.now(),
): DailyControlMetrics[] {
  if (!Number.isInteger(days) || days < 1 || days > 60)
    throw new RangeError("days must be between 1 and 60");
  return repo.storage.sql
    .exec<{ data_json: string }>(
      "SELECT data_json FROM optimizer_state WHERE id>=? AND id<=? AND id GLOB 'daily:????-??-??' ORDER BY id DESC LIMIT ?",
      `daily:${dateLocal(now - (days - 1) * DAY)}`,
      `daily:${dateLocal(now)}`,
      days,
    )
    .toArray()
    .map((row) => JSON.parse(row.data_json) as DailyControlMetrics);
}

/** Keep the current JST date and the preceding 59 dates, without deleting forecast metrics. */
export function pruneDaily(repo: Repository, now: number): void {
  repo.storage.sql.exec(
    "DELETE FROM optimizer_state WHERE id GLOB 'daily:????-??-??' AND id<?",
    `daily:${dateLocal(now - 59 * DAY)}`,
  );
}
