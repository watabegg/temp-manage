// Shared contracts between the thermal model, candidate builder, LLM context and metrics.
import type {
  DesiredAcState,
  OptimizerThermalMetrics,
} from "../generated/contracts";

export type HvacMode = "heat" | "cool";

/** One training/simulation sample on a 5-minute grid. */
export type ThermalSample = {
  at: number; // epoch ms, aligned to 5 minutes
  indoorC: number;
  outdoorC: number;
  /** Estimated from the last accepted command; IR is send-only, so this is never confirmed. */
  power: "on" | "off";
  mode: HvacMode | null; // null while off
  setpointC: number | null; // null while off
  /** Minutes since the last command of any kind (manual or automatic). */
  minutesSinceCommand: number;
};

/**
 * dT/dt [°C/min], evaluated on 5-minute steps.
 *   off:  leak * (outdoor - indoor) + gain
 *   on:   passive + drive, where
 *         heat drive = max(0, k * (setpoint + offset - indoor))
 *         cool drive = min(0, k * (setpoint + offset - indoor))
 * An AC never pushes against its own mode, so drive is one-sided.
 */
export type ThermalParams = {
  leakPerMinute: number; // >= 0
  gainCPerMinute: number;
  heat: { kPerMinute: number; offsetC: number } | null;
  cool: { kPerMinute: number; offsetC: number } | null;
};

export type ThermalMetrics = OptimizerThermalMetrics;

export type CoastEstimate = {
  leakPerMinute: number;
  usedMinutes: number;
};

export type ThermalModel = {
  version: string;
  trainedAt: string;
  /**
   * learning: not enough data or holdout too poor; projections must not drive optional moves.
   * ready: holdout passed for the passive (off) part and at least one mode.
   */
  status: "learning" | "ready";
  readyModes: HvacMode[];
  steadyOffsetsC?: { heat: number; cool: number };
  /** Passive cooling/warming, independent of the active model readiness. */
  coast?: CoastEstimate;
  params: ThermalParams;
  metrics: ThermalMetrics;
};

/** Outdoor temperature at a future offset; implementations interpolate the hourly forecast. */
export type OutdoorAt = (minutesAhead: number) => number;

export type Projection = {
  /** Predicted indoor temperature at +15/+30/+60 minutes. */
  t15C: number;
  /** Extrema across the complete next 60-minute path (including the current temperature). */
  minC: number;
  maxC: number;
  /** Extrema of the 120-minute active-model projection. */
  min120C?: number;
  max120C?: number;
  t30C: number;
  t60C: number;
  /** Half-width of the 90% error band at 60 minutes (holdout p90). */
  uncertaintyC: number;
  /** Minutes until the prediction leaves the comfort band, capped at 120; null if it stays inside. */
  minutesToBandExit: number | null;
  /**
   * Energy proxy for the next 60 minutes relative to "keep the current instruction" = 1.
   * 0 for off. Computed from the integral of the one-sided drive term; ordering matters, not the scale.
   */
  relativeEnergy: number;
};

export type Projector = {
  status: ThermalModel["status"];
  /** null when the model cannot project this state (learning, mode not ready, no outdoor data). */
  project(
    desired: DesiredAcState | null,
    keep: DesiredAcState | null,
  ): Projection | null;
  /** Setpoint whose steady state is closest to targetC for the mode, or null when unknown. */
  setpointFor(mode: HvacMode, targetC: number): number | null;
};

export type OptimizerMode = "ai" | "rules";

/** What the decision step records for later comparison of AI and rule policies. */
export type PolicyComparison = {
  ruleCandidateId: string;
  chosenCandidateId: string;
  policy: OptimizerMode;
  modelStatus: ThermalModel["status"];
};

export type DailyControlMetrics = {
  dateLocal: string; // YYYY-MM-DD in Asia/Tokyo
  policy: OptimizerMode | "mixed";
  observedMinutes: number; // minutes with a usable sensor reading while automation was permitted
  outOfBandDegreeMinutes: number;
  maxDeviationC: number;
  estimatedOnMinutes: number;
  /** Sum over estimated-on minutes of |setpoint - outdoor| / 60. Energy proxy, not kWh. */
  setpointOutdoorDegreeHours: number;
  irSends: number;
  irSendsDuringSleep: number;
  manualCommands: number;
  aiDecisions: number;
  aiDisagreedWithRule: number;
};
