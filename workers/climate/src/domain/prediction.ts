import type { SensorReading, Trend } from "./types";
import { MINUTE } from "./types";
export const insufficient = (): Trend => ({
  status: "insufficient",
  kind: "trend_continuation",
  windowMinutes: 0,
  coverage: 0,
  slopeCPerMinute: 0,
  sustainedMinutes: 0,
  prediction15C: null,
  intervalC: null,
  confirmedOff: false,
  horizonMinutes: 15,
});
const median = (v: number[]): number => {
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)] ?? 0;
};
export function predict(
  readings: SensorReading[],
  now: number,
  lastCommandAt: number | null,
): Trend {
  const rows = readings
    .filter(
      (r) =>
        r.quality !== "invalid" &&
        Date.parse(r.fetchedAt) <= now &&
        now - Date.parse(r.fetchedAt) <= 30 * MINUTE &&
        (!lastCommandAt || Date.parse(r.fetchedAt) > lastCommandAt),
    )
    .sort((a, b) => Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt));
  const first = rows[0],
    last = rows.at(-1);
  if (!first || !last || now - Date.parse(last.fetchedAt) > 2 * MINUTE)
    return insufficient();
  const window =
    (Date.parse(last.fetchedAt) - Date.parse(first.fetchedAt)) / MINUTE;
  const slots = new Set(
    rows.map((r) => Math.floor(Date.parse(r.fetchedAt) / MINUTE)),
  );
  const coverage = slots.size / (Math.floor(window) + 1);
  if (window < 15 || coverage < 0.8)
    return { ...insufficient(), windowMinutes: window, coverage };
  const slopes: number[] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!,
        b = rows[j]!,
        dt = (Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt)) / MINUTE;
      if (dt >= 5) slopes.push((b.temperatureC - a.temperatureC) / dt);
    }
  const slope = Math.max(-0.1, Math.min(0.1, median(slopes)));
  // Count actual elapsed time; missing minutes and reversals break continuity.
  let sustainedMinutes = 0;
  for (let i = rows.length - 1; i > 0; i--) {
    const a = rows[i - 1]!,
      b = rows[i]!;
    const dt = Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt);
    if (dt > 1.5 * MINUTE || slope * (b.temperatureC - a.temperatureC) < 0)
      break;
    if (slope * (last.temperatureC - a.temperatureC) > 0)
      sustainedMinutes =
        (Date.parse(last.fetchedAt) - Date.parse(a.fetchedAt)) / MINUTE;
    if (sustainedMinutes >= 5) break;
  }
  return {
    status: "heuristic",
    kind: "trend_continuation",
    windowMinutes: window,
    coverage,
    slopeCPerMinute: slope,
    sustainedMinutes,
    prediction15C: Math.max(
      -50,
      Math.min(
        60,
        last.temperatureC + Math.max(-1.5, Math.min(1.5, slope * 15)),
      ),
    ),
    intervalC: null,
    confirmedOff: false,
    horizonMinutes: 15,
  };
}
export type Evaluation = {
  nightId: string;
  dueAt: number;
  issuedAt: number;
  horizonMinutes: number;
  kind: Trend["kind"];
  actualC: number;
  predictionC: number;
  baselineC: number;
  intervened: boolean;
  confirmedOff: boolean;
};
export function canPromote(
  evaluations: Evaluation[],
  kind: Trend["kind"] = "trend_continuation",
): boolean {
  // Non-overlapping temporal holdout only; never use inferred OFF as a label.
  const eligible = evaluations
    .filter(
      (e) =>
        e.kind === kind &&
        !e.intervened &&
        e.horizonMinutes === 30 &&
        (e.kind !== "off_response" || e.confirmedOff),
    )
    .sort((a, b) => a.issuedAt - b.issuedAt);
  const rows: Evaluation[] = [];
  for (const e of eligible)
    if (!rows.length || e.issuedAt >= rows.at(-1)!.dueAt) rows.push(e);
  if (rows.length < 30 || new Set(rows.map((r) => r.nightId)).size < 3)
    return false;
  const errors = rows
    .map((r) => Math.abs(r.actualC - r.predictionC))
    .sort((a, b) => a - b);
  const mae = errors.reduce((a, b) => a + b, 0) / rows.length,
    baseline =
      rows.reduce((a, r) => a + Math.abs(r.actualC - r.baselineC), 0) /
      rows.length;
  return (
    mae < baseline &&
    (errors[Math.ceil(errors.length * 0.9) - 1] ?? Infinity) <= 0.7
  );
}
export function intervention(
  issuedGeneration: number,
  currentGeneration: number,
  reportedManual: boolean,
): boolean {
  return issuedGeneration !== currentGeneration || reportedManual;
}
