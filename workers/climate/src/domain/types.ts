import type * as DTO from "../generated/contracts";
export type {
  SensorReading,
  DesiredAcState,
  Weather,
  SettingsValues,
  CommandRecord,
} from "../generated/contracts";
export type Presence = DTO.CommonPresence;
export type AutomationMode = DTO.CommonMode;
export type HvacSeason = DTO.CommonSeason;
export type PowerEstimate = "likely_on" | "likely_off" | "unknown";
export type CommandResult = DTO.CommonCommandResult;
export type PresenceEvidence = DTO.PresenceEvidence;
export type AcKnowledge = DTO.Status["acKnowledge"];
export type Lease = {
  ownerRunId: string;
  expiresAt: number;
  fencingGeneration: number;
};
export interface Clock {
  now(): number;
}
export interface SensorPort {
  read(signal: AbortSignal): Promise<DTO.SensorReading>;
}
export interface AcPort {
  send(
    commandId: string,
    desired: DTO.DesiredAcState,
    signal: AbortSignal,
  ): Promise<"api_accepted" | "failed_definite">;
}
export interface WeatherPort {
  // null means deliberately unconfigured, not an upstream failure.
  read(
    signal: AbortSignal,
    location: DTO.SettingsValues["weatherLocation"],
  ): Promise<DTO.Weather | null>;
}
export interface Notifier {
  send(
    destination: string,
    notification: DTO.EventsNotification,
    signal: AbortSignal,
  ): Promise<"accepted" | "unregistered">;
}
export interface DecisionProvider {
  decide(context: DecisionContext, signal: AbortSignal): Promise<Decision>;
}
export type Decision = {
  candidateId: string;
  reasonCode: DTO.CommonReasonCode;
  reasonJa: string;
};
export type Candidate = {
  id: string;
  action: "hold" | "off" | "set";
  desired: DTO.DesiredAcState | null;
  basis?: "need" | "excess" | "predictive" | "energy";
  suppression?: Suppression;
};
export type Suppression = {
  reason:
    | "permission"
    | "paused"
    | "monitor"
    | "sensor_unavailable"
    | "capability_unverified"
    | "dwell"
    | "outcome_unknown"
    | "command_interval"
    | "off_reassert_interval"
    | "setpoint_limit"
    | "on_limit"
    | "off_limit";
  resumeAt: number | null;
};
export type DecisionContext = {
  triggers: string[];
  candidates: Candidate[];
  temperatureC: number | null;
  history: Array<{ at: string; temperatureC: number }>;
  weather: DTO.Weather | null;
  forecast: Trend;
  permission: DTO.PresencePermission;
  lastCommand: DTO.CommandRecord | null;
  controlRevision: number;
  settings: DTO.SettingsValues;
};
export type Trend = {
  status: "insufficient" | "heuristic" | "calibrated";
  kind: "trend_continuation" | "off_response";
  windowMinutes: number;
  coverage: number;
  slopeCPerMinute: number;
  sustainedMinutes: number;
  prediction15C: number | null;
  prediction30C?: number;
  intervalC: { minC: number; maxC: number } | null;
  confirmedOff: boolean;
  horizonMinutes: number;
};
export type Capability = {
  minC: number;
  maxC: number;
  stepC: number;
  verified: boolean;
};
export const DEFAULT_SETTINGS: DTO.SettingsValues = {
  season: "heat",
  comfortBands: {
    heat: { day: { minC: 20, maxC: 24 }, sleep: { minC: 20, maxC: 23 } },
    cool: { day: { minC: 25, maxC: 28 }, sleep: { minC: 25, maxC: 27 } },
  },
  sleep: { start: "00:00", end: "08:00", allowPresenceExtension: false },
  remindWhenUnknown: true,
};
export const iso = (t: number): string => new Date(t).toISOString();
export const MINUTE = 60_000;
