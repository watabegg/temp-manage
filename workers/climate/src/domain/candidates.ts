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
  lastAttempt?: CommandRecord | null;
  /** Total sends of either power state in the preceding 60 minutes. */
  commandsLastHour: number;
  /** Earliest time the total drops below four; the old ON-only name is retained. */
  onLimitResumeAt?: number | null;
  /** Earliest time the total drops below three (optional operations). */
  optionalLimitResumeAt?: number | null;
  dwellMinutes: number;
  trend: Trend;
  reassertNeeded?: boolean;
  rapidLoss?: boolean;
  settingSince?: number | null;
  projector: Projector;
  isSleep: boolean;
  sleepOptionalCommandsLastHour: number;
  sleepOptionalResumeAt?: number | null;
  /** Time of the last accepted power change; setting-only sends do not reset it. */
  powerChangedAt?: number | null;
  powerChangeAutomatic?: boolean;
  lastAutomaticOffAt?: number | null;
  coastSafeForOff?: boolean;
  sleepOffUsed?: boolean;
  sleepEnd?: number;
  lastManualAt?: number | null;
  lastOptionalAt?: number | null;
  bandChanged?: boolean;
  steadyOffsetC?: number;
};

export type RulePolicyState = {
  season: HvacSeason;
  band: { minC: number; maxC: number };
  temperatureC: number | null;
  estimatedOn: boolean;
  trend: Trend;
};

export function energyTarget(
  season: HvacSeason,
  band: RulePolicyState["band"],
): number {
  if (band.maxC - band.minC < 2) return (band.minC + band.maxC) / 2;
  return season === "heat" ? band.minC + 1 : band.maxC - 1;
}

export function steadySetting(
  season: HvacSeason,
  band: RulePolicyState["band"],
  capability: Capability,
  offsetC = season === "heat" ? 1 : -1,
): number {
  const sign = season === "heat" ? 1 : -1;
  const offset = Number.isFinite(offsetC)
    ? sign * Math.max(-2, Math.min(3, sign * offsetC))
    : sign;
  const low = Math.max(16, Math.ceil(capability.minC), Math.ceil(band.minC));
  const high = Math.min(32, Math.floor(capability.maxC), Math.floor(band.maxC));
  if (low > high) return NaN;
  return Math.max(
    low,
    Math.min(high, Math.round(energyTarget(season, band) + offset)),
  );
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
  const steadyOffsetC = Number.isFinite(i.steadyOffsetC)
    ? sign * Math.max(-2, Math.min(3, sign * i.steadyOffsetC!))
    : sign;
  const steadySetpoint = steadySetting(
    season,
    band,
    i.capability,
    steadyOffsetC,
  );
  if (!Number.isFinite(steadySetpoint)) return suppress("setpoint_limit");
  // In bed, a setpoint beyond the band is uncomfortable even while the room is still cold.
  const overshoot = i.isSleep ? 0 : 1;
  const strongerBound =
    season === "heat"
      ? Math.min(32, i.capability.maxC, Math.floor(band.maxC + overshoot))
      : Math.max(16, i.capability.minC, Math.ceil(band.minC - overshoot));
  const weakerBound =
    season === "heat"
      ? Math.max(16, i.capability.minC, Math.ceil(band.minC))
      : Math.min(32, i.capability.maxC, Math.floor(band.maxC));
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
  const onSetting = () => setting(steadySetpoint);
  const offSetting = () => setting(currentSetpoint ?? steadySetpoint, "off");
  const project = (desired: DesiredAcState | null) =>
    !i.uncertain && i.projector.status === "ready"
      ? i.projector.project(desired, keep)
      : null;
  candidates[0]!.projection = project(keep);
  candidates[0]!.expectedSteadyC =
    currentSetpoint === null ? null : currentSetpoint - steadyOffsetC;

  const gate = (desired: DesiredAcState): Suppression | null => {
    const powerAge = i.powerChangedAt == null ? age : i.now - i.powerChangedAt;
    const automaticPower =
      i.powerChangeAutomatic ?? last?.source === "automatic";
    if (
      desired.power === "off" &&
      i.isSleep &&
      (!i.coastSafeForOff || i.sleepOffUsed)
    )
      return {
        reason: "sleep_off",
        resumeAt: i.sleepOffUsed ? (i.sleepEnd ?? null) : null,
      };
    if (
      desired.power === "off" &&
      on &&
      automaticPower &&
      powerAge < 120 * MINUTE
    )
      return {
        reason: "command_interval",
        resumeAt: i.now - powerAge + 120 * MINUTE,
      };
    if (
      desired.power === "on" &&
      !on &&
      last?.desiredState.power === "off" &&
      automaticPower
    ) {
      const delay = t < min - 0.5 ? 20 : 60;
      if (powerAge < delay * MINUTE)
        return {
          reason: "command_interval",
          resumeAt: i.now - powerAge + delay * MINUTE,
        };
    }
    const interval = 15;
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
    if (attempt?.result === "outcome_unknown" && attemptAge < 10 * MINUTE)
      return {
        reason: "outcome_unknown",
        resumeAt: i.now - attemptAge + 10 * MINUTE,
      };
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
      expectedSteadyC:
        desired.power === "on" ? desired.setpointC - steadyOffsetC : null,
    });
  };

  const manualUntil =
    i.lastManualAt == null ? -Infinity : i.lastManualAt + 120 * MINUTE;
  // Coast OFF is a rule, including the excess side. Keep optional-send and manual fences.
  if (
    on &&
    !i.uncertain &&
    i.coastSafeForOff &&
    (!(need || excess) || i.dwellMinutes >= 5) &&
    i.now >= manualUntil &&
    i.commandsLastHour < 3 &&
    (i.lastOptionalAt == null || i.now - i.lastOptionalAt >= 60 * MINUTE) &&
    (!i.isSleep || i.sleepOptionalCommandsLastHour < 1) &&
    (i.isSleep
      ? !i.sleepOffUsed
      : i.lastAutomaticOffAt == null ||
        i.now - i.lastAutomaticOffAt >= 360 * MINUTE)
  ) {
    add("off", offSetting(), "energy");
    if (candidates.length > 1) return candidates;
  }
  if (
    i.isSleep &&
    currentSetpoint !== null &&
    (currentSetpoint < band.minC || currentSetpoint > band.maxC)
  ) {
    if (i.uncertain) return suppress("outcome_unknown");
    if (i.now < manualUntil) return suppress("command_interval", manualUntil);
    add("steady", onSetting(), "band");
    return candidates;
  }

  if (need || excess) {
    if (i.dwellMinutes < 5)
      return suppress("dwell", i.now + (5 - i.dwellMinutes) * MINUTE);
    if (need) {
      if (i.uncertain || !on) add("on", onSetting(), "need");
      else if (sign * currentSetpoint! < sign * steadySetpoint)
        add("steady", onSetting(), "need");
      else if (i.rapidLoss || !canStrengthen) {
        const settingAge =
          i.settingSince == null ? age : i.now - i.settingSince;
        const noResponse =
          !canStrengthen && settingAge >= 30 * MINUTE && i.dwellMinutes >= 30;
        if (
          i.rapidLoss ||
          (i.reassertNeeded && Math.min(age, attemptAge) >= 60 * MINUTE)
        )
          add("on", last.desiredState, "need");
        if (noResponse) {
          for (const candidate of candidates)
            candidate.suppression = { reason: "no_response", resumeAt: null };
        } else if (!i.rapidLoss && candidates.length === 1)
          return suppress(
            "command_interval",
            i.now +
              Math.max(
                0,
                30 * MINUTE - settingAge,
                (30 - i.dwellMinutes) * MINUTE,
              ),
          );
      } else if (i.reassertNeeded && Math.min(age, attemptAge) >= 20 * MINUTE)
        add("stronger", setting(stronger!), "need");
      else
        return suppress(
          "command_interval",
          Math.min(age, attemptAge) < 20 * MINUTE
            ? i.now - Math.min(age, attemptAge) + 20 * MINUTE
            : null,
        );
    } else if (i.uncertain) return suppress("outcome_unknown");
    else if (on) {
      if (sign * currentSetpoint! > sign * steadySetpoint)
        add("steady", onSetting(), "excess");
      else if (Math.min(age, attemptAge) < 30 * MINUTE)
        return suppress(
          "command_interval",
          i.now - Math.min(age, attemptAge) + 30 * MINUTE,
        );
      else if (canWeaken) add("weaker", setting(weaker!), "excess");
      else if (t > max + 0.5) add("off", offSetting(), "excess");
    }
    return candidates;
  }

  if (i.uncertain) return suppress("outcome_unknown");

  // Once stopped, wait for observed need instead of undoing OFF on an in-band prediction.
  if ((accepted && last.desiredState.power === "off") || (i.bandChanged && !on))
    return candidates;

  if (i.now < manualUntil) return suppress("command_interval", manualUntil);
  if (i.bandChanged && on && Math.abs(currentSetpoint! - steadySetpoint) >= 1) {
    add("steady", onSetting(), "band");
    return candidates;
  }
  // Optional moves reserve the fourth send for observed comfort recovery.
  if (i.commandsLastHour >= 3)
    return suppress("on_limit", i.optionalLimitResumeAt ?? null);
  if (i.lastOptionalAt != null && i.now - i.lastOptionalAt < 60 * MINUTE)
    return suppress("command_interval", i.lastOptionalAt + 60 * MINUTE);
  if (i.isSleep && i.sleepOptionalCommandsLastHour >= 1)
    return suppress("command_interval", i.sleepOptionalResumeAt ?? null);
  if (attemptAge < 15 * MINUTE)
    return suppress("command_interval", i.now - attemptAge + 15 * MINUTE);
  const powerAge = i.powerChangedAt == null ? age : i.now - i.powerChangedAt;
  const keepProjection = candidates[0]!.projection;
  if (on) {
    if (
      canWeaken &&
      sign * (s.temperatureC - energyTarget(season, band)) >= 1
    ) {
      const desired = setting(weaker!);
      const projection = project(desired);
      const future = projection && oriented(season, band, projection.t60C);
      if (
        projection
          ? future!.t - projection.uncertaintyC >= min
          : learningWeaker(state) ||
            (i.trend.status === "insufficient" &&
              weaker! - steadyOffsetC >= band.minC &&
              weaker! - steadyOffsetC <= band.maxC &&
              Math.abs(weaker! - steadyOffsetC - energyTarget(season, band)) <
                Math.abs(
                  currentSetpoint! - steadyOffsetC - energyTarget(season, band),
                ))
      )
        add("weaker", desired, "energy", projection);
    }
    if (
      canStrengthen &&
      (keepProjection ? needExit(keepProjection, state, 45) : predictive(state))
    )
      add("stronger", setting(stronger!), "predictive");
  } else if (
    powerAge >= 20 * MINUTE &&
    (keepProjection ? needExit(keepProjection, state, 30) : predictive(state))
  ) {
    add("on", onSetting(), "predictive");
  }
  return candidates;
}

export const comfortRequired = (candidates: Candidate[]): boolean =>
  candidates.some(
    (c) => c.basis === "need" || c.basis === "excess" || c.basis === "band",
  );
export const rulesOnly = (candidates: Candidate[]): boolean =>
  comfortRequired(candidates) ||
  candidates.some((c) => c.id === "off") ||
  candidates.every((c) => c.id === "hold");

export function rulePolicy(
  candidates: Candidate[],
  state: RulePolicyState,
): Decision {
  const hold = candidates.find((c) => c.id === "hold");
  if (!hold) throw new Error("Candidate list must include hold");
  let selected =
    candidates.find(
      (c) =>
        c.basis === "need" ||
        c.basis === "excess" ||
        c.basis === "band" ||
        c.id === "off",
    ) ?? hold;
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
        selected =
          candidates.find(
            (c) =>
              c.id === "weaker" &&
              c.expectedSteadyC != null &&
              c.expectedSteadyC >= state.band.minC &&
              c.expectedSteadyC <= state.band.maxC &&
              Math.abs(
                c.expectedSteadyC - energyTarget(state.season, state.band),
              ) <
                Math.abs(
                  (hold.expectedSteadyC ?? Infinity) -
                    energyTarget(state.season, state.band),
                ),
          ) ?? hold;
      }
    }
  }
  const reasonCode =
    selected.action === "hold"
      ? selected.suppression
        ? "insufficient_data"
        : "stable"
      : selected.basis === "need" ||
          selected.basis === "excess" ||
          selected.basis === "band" ||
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
