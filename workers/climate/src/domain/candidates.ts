import type {
  Candidate,
  SensorReading,
  SettingsValues,
  CommandRecord,
  Trend,
  Capability,
  Suppression,
} from "./types";
import { MINUTE } from "./types";
import { sleepWindow } from "./time";
import {
  decisionReasonTemplate,
  suppressionReasonTemplate,
} from "./decision-reason";
export type CandidateInput = {
  now: number;
  allowed: boolean;
  paused: boolean;
  monitor?: boolean;
  sensor: SensorReading | null;
  sensorUsable: boolean;
  settings: SettingsValues;
  capability: Capability;
  lastCommand: CommandRecord | null;
  commandsLastHour: number; // ON commands only.
  offCommandsLastHour: number;
  onLimitResumeAt?: number | null;
  offLimitResumeAt?: number | null;
  dwellMinutes: number;
  trend: Trend;
  reassertNeeded?: boolean;
};
export function CandidateBuilder(i: CandidateInput): Candidate[] {
  const candidates: Candidate[] = [
      { id: "hold", action: "hold", desired: null },
    ],
    s = i.sensor;
  const suppress = (
    reason: Suppression["reason"],
    resumeAt: number | null = null,
  ) => {
    candidates[0]!.suppression = { reason, resumeAt };
    return candidates;
  };
  if (i.paused) return suppress("paused");
  if (i.monitor) return suppress("monitor");
  if (!i.allowed) return suppress("permission");
  if (
    !s ||
    !i.sensorUsable ||
    s.quality === "invalid" ||
    i.now - Date.parse(s.fetchedAt) > 5 * MINUTE ||
    Date.parse(s.fetchedAt) > i.now
  )
    return suppress("sensor_unavailable");
  if (!i.capability.verified) return suppress("capability_unverified");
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
  const action =
    (excess && i.dwellMinutes >= 5) || (!need && !excess && energy)
      ? "off"
      : (need && i.dwellMinutes >= 5) || predictive
        ? "set"
        : null;
  if (!action)
    return need || excess
      ? suppress("dwell", i.now + (5 - i.dwellMinutes) * MINUTE)
      : candidates;
  const power = action === "off" ? "off" : "on";
  const interval =
    (last && last.desiredState.power !== power ? 20 : 10) * MINUTE;
  const reassertInterval =
    action === "off" &&
    last?.desiredState.power === "off" &&
    last.result === "api_accepted"
      ? 30 * MINUTE
      : 0;
  const intervalResumeAt = i.now - age + Math.max(interval, reassertInterval);
  // Quotas are separate: accepted OFF reassertions must not consume ON capacity.
  // If several gates apply, report the one whose release permits a new command.
  const limitResumeAt =
    action === "set" ? i.onLimitResumeAt : i.offLimitResumeAt;
  if ((action === "set" ? i.commandsLastHour : i.offCommandsLastHour) >= 2)
    return suppress(
      action === "set" ? "on_limit" : "off_limit",
      limitResumeAt == null ? null : Math.max(limitResumeAt, intervalResumeAt),
    );
  if (last?.result === "outcome_unknown" && age < 10 * MINUTE)
    return suppress("outcome_unknown", intervalResumeAt);
  if (age < Math.max(interval, reassertInterval))
    return suppress(
      reassertInterval > interval
        ? "off_reassert_interval"
        : "command_interval",
      intervalResumeAt,
    );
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
    return suppress("setpoint_limit");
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
      ? selected.suppression
        ? ("insufficient_data" as const)
        : ("stable" as const)
      : selected.basis === "energy"
        ? ("energy_opportunity" as const)
        : ("comfort_risk" as const);
  return {
    candidateId: selected.id,
    reasonCode,
    reasonJa: selected.suppression
      ? suppressionReasonTemplate(selected.suppression)
      : decisionReasonTemplate(reasonCode, selected.action),
  };
};
