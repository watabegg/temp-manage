import { WorkerEntrypoint } from "cloudflare:workers";
import type { InferEnv } from "cf/config";
import type config from "../cloudflare.config";
import type { DesiredAcState } from "../../climate/src/domain/types";
import { deadline } from "../../climate/src/adapters/io";
import { DesiredAcState as validDesired } from "../../climate/src/generated/validators";
import { sensorFailureReason, type SensorResult } from "./sensor-result";
import {
  command,
  GatewayRejection,
  sensorReading,
  switchbotRequest,
} from "./switchbot";
export type Env = InferEnv<ReturnType<typeof config>["worker"]>;
export default class Gateway extends WorkerEntrypoint<Env> {
  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
  async getConfiguredMeterStatus(): Promise<SensorResult> {
    try {
      const reading = await deadline(5000, async (signal) =>
        sensorReading(
          await switchbotRequest(
            this.env.SWITCHBOT_TOKEN,
            this.env.SWITCHBOT_SECRET,
            this.env.METER_DEVICE_ID,
            null,
            signal,
          ),
          Date.now(),
        ),
      );
      return { ok: true, reading };
    } catch (error) {
      // RPC transports only this allowlisted code, never upstream errors or credentials.
      const reason = sensorFailureReason(error);
      if (reason === "rpc_error")
        console.error("sensor_unexpected", {
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message.slice(0, 160) : "",
        });
      return { ok: false, reason };
    }
  }
  async sendConfiguredAcState(
    commandId: string,
    desired: DesiredAcState,
  ): Promise<"api_accepted" | "failed_definite"> {
    const min = Number(this.env.AC_MIN_C),
      max = Number(this.env.AC_MAX_C),
      step = Number(this.env.AC_STEP_C);
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(commandId) ||
      !validDesired(desired) ||
      !Number.isFinite(step) ||
      step <= 0 ||
      desired.setpointC < min ||
      desired.setpointC > max ||
      Math.abs(
        desired.setpointC / step - Math.round(desired.setpointC / step),
      ) > 1e-8
    )
      return "failed_definite";
    // Second boundary: staging can never dispatch IR, even through an accidental live client.
    if (
      this.env.ACTUATION_MODE !== "live" ||
      this.env.AC_CAPABILITY_VERIFIED !== "true"
    )
      return "failed_definite";
    try {
      await deadline(5500, (signal) =>
        switchbotRequest(
          this.env.SWITCHBOT_TOKEN,
          this.env.SWITCHBOT_SECRET,
          this.env.AC_DEVICE_ID,
          command(desired),
          signal,
        ),
      );
      return "api_accepted";
    } catch (e) {
      if (e instanceof GatewayRejection) return "failed_definite";
      throw new Error("dispatch_outcome_unknown");
    }
  }
}
