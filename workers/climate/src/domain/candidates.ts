import type {
  Candidate,
  SensorReading,
  SettingsValues,
  CommandRecord,
  Trend,
  Capability,
} from "./types";
import { MINUTE } from "./types";
import { sleepWindow } from "./time";
import { decisionReasonTemplate } from "./decision-reason";
export type CandidateInput = {
  now: number;
  allowed: boolean;
  paused: boolean;
  sensor: SensorReading | null;
  sensorUsable: boolean;
  settings: SettingsValues;
  capability: Capability;
  lastCommand: CommandRecord | null;
  commandsLastHour: number;
  dwellMinutes: number;
  trend: Trend;
  reassertNeeded?: boolean;
};
export function CandidateBuilder(i: CandidateInput): Candidate[] {
  const candidates: Candidate[] = [
      { id: "hold", action: "hold", desired: null },
    ],
    s = i.sensor;
  if (
    !i.allowed ||
    i.paused ||
    !s ||
    !i.sensorUsable ||
    s.quality === "invalid" ||
    i.now - Date.parse(s.fetchedAt) > 5 * MINUTE ||
    Date.parse(s.fetchedAt) > i.now ||
    !i.capability.verified
  )
    return candidates;
  const season = i.settings.season,
    band =
      i.settings.comfortBands[season][
        sleepWindow(i.now, i.settings).active ? "sleep" : "day"
      ];
  const t = s.temperatureC,
    need = season === "heat" ? t < band.minC : t > band.maxC,
    excess = season === "heat" ? t > band.maxC : t < band.minC;
  const tr = i.trend;
  const predictive =
    !need &&
    !excess &&
    tr.kind === "trend_continuation" &&
    ((tr.status === "heuristic" &&
      tr.windowMinutes >= 20 &&
      tr.coverage >= 0.8 &&
      tr.sustainedMinutes >= 5 &&
      tr.prediction15C !== null &&
      (season === "heat"
        ? t >= band.minC &&
          t <= band.minC + 0.3 &&
          tr.slopeCPerMinute < 0 &&
          tr.prediction15C < band.minC
        : t <= band.maxC &&
          t >= band.maxC - 0.3 &&
          tr.slopeCPerMinute > 0 &&
          tr.prediction15C > band.maxC)) ||
      (tr.status === "calibrated" &&
        tr.intervalC !== null &&
        (season === "heat"
          ? tr.intervalC.minC < band.minC
          : tr.intervalC.maxC > band.maxC)));
  const energy =
    !need &&
    !excess &&
    tr.kind === "off_response" &&
    tr.status === "calibrated" &&
    tr.confirmedOff &&
    tr.horizonMinutes >= 30 &&
    tr.intervalC !== null &&
    tr.intervalC.minC >= band.minC &&
    tr.intervalC.maxC <= band.maxC;
  const last = i.lastCommand,
    age = last?.dispatchedAt ? i.now - Date.parse(last.dispatchedAt) : Infinity;
  if (last?.result === "outcome_unknown" && age < 10 * MINUTE)
    return candidates;
  const action =
    (excess && i.dwellMinutes >= 5) || (!need && !excess && energy)
      ? "off"
      : (need && i.dwellMinutes >= 5) || predictive
        ? "set"
        : null;
  if (!action) return candidates;
  const power = action === "off" ? "off" : "on";
  if (age < (last && last.desiredState.power !== power ? 20 : 10) * MINUTE)
    return candidates;
  if (action === "set" && i.commandsLastHour >= 2) return candidates;
  const seed = season === "heat" ? 22 : 27;
  let setpoint =
    last?.desiredState.power === "on" && last.desiredState.mode === season
      ? last.desiredState.setpointC
      : seed;
  // Same setting reassertions are allowed. Strengthening needs an independently observed later need.
  if (
    i.reassertNeeded &&
    need &&
    last?.result === "api_accepted" &&
    last.desiredState.power === "on" &&
    last.desiredState.mode === season
  )
    setpoint += season === "heat" ? 1 : -1;
  const cap = i.capability;
  setpoint = Math.max(
    cap.minC,
    Math.min(cap.maxC, Math.round(setpoint / cap.stepC) * cap.stepC),
  );
  if (
    action === "set" &&
    last?.desiredState.mode === season &&
    last.desiredState.power === "on" &&
    Math.abs(setpoint - last.desiredState.setpointC) > 1
  )
    return candidates;
  candidates.push({
    id: action,
    action,
    desired: { power, mode: season, setpointC: setpoint, fan: "auto" },
    basis: need
      ? "need"
      : excess
        ? "excess"
        : predictive
          ? "predictive"
          : "energy",
  });
  return candidates;
}
export const comfortRequired = (candidates: Candidate[]): boolean =>
  candidates.some((c) => c.basis === "need" || c.basis === "excess");
export const rulesOnly = (candidates: Candidate[]): boolean =>
  !candidates.some((c) => c.basis === "predictive" || c.basis === "energy") ||
  comfortRequired(candidates);
export const ruleDecision = (candidates: Candidate[]) => {
  const selected = candidates.at(-1)!;
  const reasonCode =
    selected.action === "hold"
      ? ("stable" as const)
      : selected.basis === "energy"
        ? ("energy_opportunity" as const)
        : ("comfort_risk" as const);
  return {
    candidateId: selected.id,
    reasonCode,
    reasonJa: decisionReasonTemplate(reasonCode, selected.action),
  };
};
