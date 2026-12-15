import type {
  Candidate,
  SensorReading,
  SettingsValues,
  CommandRecord,
  DesiredAcState,
  Decision,
  Trend,
  Capability,
  Suppression,
  HvacSeason,
} from "./types";
import type { Projection, Projector } from "./optimizer-types";
import { MINUTE } from "./types";
import { candidateReasonTemplate } from "./decision-reason";

export type CandidateInput = {
  now: number;
  allowed: boolean;
  paused: boolean;
  monitor?: boolean;
  sensor: SensorReading | null;
  sensorUsable: boolean;
  settings: SettingsValues;
  capability: Capability;
  /** Last accepted command, including manual commands. */
  lastCommand: CommandRecord | null;
  uncertain?: boolean;
  recoveryUntil?: number | null;
  lastAttempt?: CommandRecord | null;
  /** Total sends of either power state in the preceding 60 minutes. */
  commandsLastHour: number;
  /** OFF sends in the preceding 60 minutes (at most two). */
  offCommandsLastHour: number;
  /** Earliest time the total drops below four; the old ON-only name is retained. */
  onLimitResumeAt?: number | null;
  offLimitResumeAt?: number | null;
  /** Earliest time the total drops below three (optional operations). */
  optionalLimitResumeAt?: number | null;
  dwellMinutes: number;
  trend: Trend;
  reassertNeeded?: boolean;
  projector: Projector;
  isSleep: boolean;
  sleepOptionalCommandsLastHour: number;
  sleepOptionalResumeAt?: number | null;
  /** Time of the last accepted power change; setting-only sends do not reset it. */
  powerChangedAt?: number | null;
  /** Most recent accepted ON setting in this season, even if the last command was OFF. */
  lastSameModeSetpointC?: number | null;
};

export type RulePolicyState = {
  season: HvacSeason;
  band: { minC: number; maxC: number };
  temperatureC: number | null;
  estimatedOn: boolean;
  trend: Trend;
};

function energyTarget(
  season: HvacSeason,
  band: RulePolicyState["band"],
): number {
  if (band.maxC - band.minC < 2) return (band.minC + band.maxC) / 2;
  return season === "heat" ? band.minC + 1 : band.maxC - 1;
}

/** Mirror cooling into heating coordinates: low values always mean need. */
function oriented(
  season: HvacSeason,
  band: RulePolicyState["band"],
  t: number,
) {
  return season === "heat"
    ? { t, min: band.minC, max: band.maxC }
    : { t: -t, min: -band.maxC, max: -band.minC };
}

function learningWeaker(state: RulePolicyState): boolean {
  const { season, band, temperatureC, trend } = state;
  const sign = season === "heat" ? 1 : -1;
  return (
    state.estimatedOn &&
    temperatureC !== null &&
    sign * (temperatureC - energyTarget(season, band)) >= 1 &&
    trend.status !== "insufficient" &&
    trend.slopeCPerMinute * sign >= 0
  );
}

function predictive(state: RulePolicyState): boolean {
  const { trend: tr, season, band } = state;
  if (state.temperatureC === null) return false;
  const { t, min } = oriented(season, band, state.temperatureC);
  const sign = season === "heat" ? 1 : -1;
  return (
    tr.kind === "trend_continuation" &&
    tr.status !== "insufficient" &&
    tr.windowMinutes >= 20 &&
    tr.coverage >= 0.8 &&
    tr.sustainedMinutes >= 5 &&
    t >= min &&
    t <= min + 0.3 &&
    tr.slopeCPerMinute * sign < 0 &&
    tr.prediction15C !== null &&
    tr.prediction15C * sign < min
  );
}

/** Include every simulated step and its uncertainty, including reversals between checkpoints. */
function safeForHour(p: Projection, band: RulePolicyState["band"]): boolean {
  return (
    (p.minutesToBandExit === null || p.minutesToBandExit > 60) &&
    p.minC - p.uncertaintyC >= band.minC &&
    p.maxC + p.uncertaintyC <= band.maxC
  );
}

function needExit(
  p: Projection,
  state: RulePolicyState,
  within: number,
): boolean {
  if (p.minutesToBandExit === null || p.minutesToBandExit > within)
    return false;
  // Prefer the first nominal exit so a later reversal cannot turn an excess into need.
  for (const value of [p.t15C, p.t30C, p.t60C]) {
    const { t, min, max } = oriented(state.season, state.band, value);
    if (t < min) return true;
    if (t > max) return false;
  }
  const { t, min } = oriented(state.season, state.band, p.t60C);
  return t - p.uncertaintyC < min;
}

export function CandidateBuilder(i: CandidateInput): Candidate[] {
  const candidates: Candidate[] = [
    { id: "hold", action: "hold", desired: null, projection: null },
  ];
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
  const s = i.sensor;
  const fetchedAt = s ? Date.parse(s.fetchedAt) : NaN;
  if (
    !s ||
    !i.sensorUsable ||
    s.quality === "invalid" ||
    !Number.isFinite(fetchedAt) ||
    i.now - fetchedAt > 5 * MINUTE ||
    // The Gateway stamps fetchedAt with its own clock; a few ms of skew is not a future reading.
    fetchedAt > i.now + 5000
  )
    return suppress("sensor_unavailable");
  if (!i.capability.verified) return suppress("capability_unverified");

  const season = i.settings.season;
  const band = i.settings.comfortBands[season][i.isSleep ? "sleep" : "day"];
  const last = i.lastCommand;
  const accepted = last?.result === "api_accepted";
  const on =
    accepted &&
    last.desiredState.power === "on" &&
    last.desiredState.mode === season;
  const keep = accepted
    ? last.desiredState.power === "on" && last.desiredState.mode !== season
      ? { ...last.desiredState, power: "off" as const, mode: season }
      : last.desiredState
    : null;
  const age = last?.dispatchedAt
    ? i.now - Date.parse(last.dispatchedAt)
    : Infinity;
  const attempt = i.lastAttempt ?? last;
  const attemptAge = attempt?.dispatchedAt
    ? i.now - Date.parse(attempt.dispatchedAt)
    : Infinity;
  const state: RulePolicyState = {
    season,
    band,
    temperatureC: s.temperatureC,
    estimatedOn: on,
    trend: i.trend,
  };
  const { t, min, max } = oriented(season, band, s.temperatureC);
  const need = t < min;
  const excess = t > max;
  const sign = season === "heat" ? 1 : -1;
  const clamp = (n: number) =>
    Math.max(
      Math.max(16, i.capability.minC),
      Math.min(Math.min(32, i.capability.maxC), Math.round(n)),
    );
  const currentSetpoint = on ? last.desiredState.setpointC : null;
  const strongerBound =
    season === "heat"
      ? Math.min(32, i.capability.maxC, Math.floor(band.maxC + 2))
      : Math.max(16, i.capability.minC, Math.ceil(band.minC - 2));
  const weakerBound =
    season === "heat"
      ? Math.max(16, i.capability.minC, Math.ceil(band.minC - 2))
      : Math.min(32, i.capability.maxC, Math.floor(band.maxC + 2));
  const setting = (
    setpointC: number,
    power: "on" | "off" = "on",
  ): DesiredAcState => ({
    power,
    mode: season,
    setpointC: clamp(setpointC),
    fan: "auto",
  });
  const stronger =
    currentSetpoint === null ? null : clamp(currentSetpoint + sign);
  const weaker =
    currentSetpoint === null ? null : clamp(currentSetpoint - sign);
  const canStrengthen =
    currentSetpoint !== null &&
    stronger !== null &&
    sign * stronger > sign * currentSetpoint &&
    sign * stronger <= sign * strongerBound;
  const canWeaken =
    currentSetpoint !== null &&
    weaker !== null &&
    sign * weaker < sign * currentSetpoint &&
    sign * weaker >= sign * weakerBound;
  const onSetting = () =>
    setting(
      i.projector.setpointFor(season, energyTarget(season, band)) ??
        i.lastSameModeSetpointC ??
        (accepted && last.desiredState.mode === season
          ? last.desiredState.setpointC
          : null) ??
        (season === "heat" ? 22 : 27),
    );
  const offSetting = () =>
    setting(currentSetpoint ?? (season === "heat" ? 22 : 27), "off");
  const project = (desired: DesiredAcState | null) =>
    !i.uncertain && i.projector.status === "ready"
      ? i.projector.project(desired, keep)
      : null;
  candidates[0]!.projection = project(keep);

  const gate = (desired: DesiredAcState): Suppression | null => {
    const interval =
      attempt?.desiredState.power === "off" && desired.power === "off"
        ? 30
        : !attempt || attempt.desiredState.power !== desired.power
          ? 20
          : 15;
    const intervalResumeAt = Number.isFinite(attemptAge)
      ? i.now - attemptAge + interval * MINUTE
      : null;
    if (i.commandsLastHour >= 4)
      return {
        reason: "on_limit",
        resumeAt:
          i.onLimitResumeAt == null
            ? null
            : Math.max(i.onLimitResumeAt, intervalResumeAt ?? 0),
      };
    if (desired.power === "off" && i.offCommandsLastHour >= 2)
      return {
        reason: "off_limit",
        resumeAt:
          i.offLimitResumeAt == null
            ? null
            : Math.max(i.offLimitResumeAt, intervalResumeAt ?? 0),
      };
    if (attempt?.result === "outcome_unknown" && attemptAge < 10 * MINUTE)
      return { reason: "outcome_unknown", resumeAt: intervalResumeAt };
    if (attemptAge < interval * MINUTE)
      return { reason: "command_interval", resumeAt: intervalResumeAt };
    return null;
  };
  const add = (
    id: Exclude<Candidate["id"], "hold">,
    desired: DesiredAcState,
    basis: NonNullable<Candidate["basis"]>,
    projection = project(desired),
  ) => {
    if (
      (id === "weaker" || (id === "off" && basis === "energy")) &&
      i.recoveryUntil != null &&
      i.now < i.recoveryUntil
    ) {
      if (candidates.length === 1)
        suppress("command_interval", i.recoveryUntil);
      return;
    }
    const suppression = gate(desired);
    if (suppression) {
      if (candidates.length === 1) candidates[0]!.suppression = suppression;
      return;
    }
    delete candidates[0]!.suppression;
    candidates.push({
      id,
      action: id === "off" ? "off" : "set",
      desired,
      basis,
      projection,
    });
  };

  if (need || excess) {
    if (i.dwellMinutes < 5)
      return suppress("dwell", i.now + (5 - i.dwellMinutes) * MINUTE);
    if (need) {
      if (i.uncertain || !on) add("on", onSetting(), "need");
      else if (!canStrengthen) {
        // Dwell alone can predate arrival at the bound: require 30 minutes at this setting too.
        if (age >= 30 * MINUTE && i.dwellMinutes >= 30)
          return suppress("no_response");
        return suppress(
          "command_interval",
          i.now +
            Math.max(0, 30 * MINUTE - age, (30 - i.dwellMinutes) * MINUTE),
        );
      } else if (i.reassertNeeded && age >= 10 * MINUTE) {
        add("stronger", setting(stronger!), "need");
      } else
        return suppress(
          "command_interval",
          age < 10 * MINUTE ? i.now - age + 10 * MINUTE : null,
        );
    } else if (i.uncertain) add("off", offSetting(), "excess");
    else if (on) {
      if (t > max + 0.5 || !canWeaken) add("off", offSetting(), "excess");
      else add("weaker", setting(weaker!), "excess");
    }
    return candidates;
  }

  if (i.uncertain) return suppress("outcome_unknown");

  // Optional moves reserve the fourth hourly send for observed comfort needs.
  if (i.commandsLastHour >= 3)
    return suppress("on_limit", i.optionalLimitResumeAt ?? null);
  if (i.isSleep && i.sleepOptionalCommandsLastHour >= 1)
    return suppress("command_interval", i.sleepOptionalResumeAt ?? null);
  if (attemptAge < 15 * MINUTE)
    return suppress("command_interval", i.now - attemptAge + 15 * MINUTE);
  const powerAge = i.powerChangedAt == null ? age : i.now - i.powerChangedAt;
  const keepProjection = candidates[0]!.projection;
  if (on) {
    if (canWeaken) {
      const desired = setting(weaker!);
      const projection = project(desired);
      const future = projection && oriented(season, band, projection.t60C);
      if (
        projection
          ? future!.t - projection.uncertaintyC >= min
          : learningWeaker(state)
      )
        add("weaker", desired, "energy", projection);
    }
    if (
      canStrengthen &&
      (keepProjection ? needExit(keepProjection, state, 45) : predictive(state))
    )
      add("stronger", setting(stronger!), "predictive");
    if (powerAge >= 30 * MINUTE) {
      const desired = offSetting();
      const projection = project(desired);
      if (projection && safeForHour(projection, band))
        add("off", desired, "energy", projection);
    }
  } else if (
    powerAge >= 20 * MINUTE &&
    (keepProjection ? needExit(keepProjection, state, 30) : predictive(state))
  ) {
    add("on", onSetting(), "predictive");
  }
  return candidates;
}

export const comfortRequired = (candidates: Candidate[]): boolean =>
  candidates.some((c) => c.basis === "need" || c.basis === "excess");
export const rulesOnly = (candidates: Candidate[]): boolean =>
  comfortRequired(candidates) || candidates.every((c) => c.id === "hold");

export function rulePolicy(
  candidates: Candidate[],
  state: RulePolicyState,
): Decision {
  const hold = candidates.find((c) => c.id === "hold");
  if (!hold) throw new Error("Candidate list must include hold");
  let selected =
    candidates.find((c) => c.basis === "need" || c.basis === "excess") ?? hold;
  if (selected === hold && !hold.suppression) {
    if (hold.projection) {
      const safe = candidates.filter(
        (c) => c.projection && safeForHour(c.projection, state.band),
      );
      const best = safe.reduce<Candidate | null>(
        (best, c) =>
          !best ||
          c.projection!.relativeEnergy < best.projection!.relativeEnergy
            ? c
            : best,
        null,
      );
      if (
        best &&
        (best.id === "hold" ||
          !safeForHour(hold.projection, state.band) ||
          hold.projection.relativeEnergy - best.projection!.relativeEnergy >=
            0.1 - 1e-9)
      )
        selected = best;
    } else if (state.temperatureC !== null) {
      if (predictive(state)) {
        selected =
          candidates.find(
            (c) => c.id === (state.estimatedOn ? "stronger" : "on"),
          ) ?? hold;
      } else if (learningWeaker(state)) {
        selected = candidates.find((c) => c.id === "weaker") ?? hold;
      }
    }
  }
  const reasonCode =
    selected.action === "hold"
      ? selected.suppression
        ? "insufficient_data"
        : "stable"
      : selected.basis === "excess" ||
          selected.id === "on" ||
          selected.id === "stronger"
        ? "comfort_risk"
        : "energy_opportunity";
  return {
    candidateId: selected.id,
    reasonCode,
    reasonJa: candidateReasonTemplate(selected),
  };
}

export const ruleDecision = rulePolicy;
