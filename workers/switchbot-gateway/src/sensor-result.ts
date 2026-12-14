import { DeadlineError } from "../../climate/src/adapters/io";
import type { SensorReading } from "../../climate/src/domain/types";

export const sensorFailureReasons = [
  "gateway_unconfigured",
  "gateway_rejected",
  "timeout",
  "invalid_sensor",
  "rpc_error",
] as const;
export type SensorFailureReason = (typeof sensorFailureReasons)[number];
export type SensorResult =
  | { ok: true; reading: SensorReading }
  | { ok: false; reason: SensorFailureReason };

export function sensorFailureReason(error: unknown): SensorFailureReason {
  if (error instanceof DeadlineError) return "timeout";
  const message = error instanceof Error ? error.message : "";
  if (sensorFailureReasons.some((reason) => reason === message))
    return message as SensorFailureReason;
  if (
    [
      "invalid_number",
      "invalid_object",
      "sensor_offline",
      "empty_response",
      "upstream_too_large",
    ].includes(message) ||
    error instanceof SyntaxError
  )
    return "invalid_sensor";
  return "rpc_error";
}
