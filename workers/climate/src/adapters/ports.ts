import type { InferEnv } from "cf/config";
import type config from "../../cloudflare.config";
import type Gateway from "../../../switchbot-gateway/src";
import type { Home } from "../home/home";
import type { AcPort, SensorPort, WeatherPort, Weather } from "../domain/types";
import { boundedJson, number, object, deadline } from "./io";
import { sensorFailureReasons } from "../../../switchbot-gateway/src/sensor-result";
import {
  SensorReading as validSensor,
  Weather as validWeather,
} from "../generated/validators";
export type Env = Omit<
  InferEnv<ReturnType<typeof config>["worker"]>,
  "HOME" | "GATEWAY"
> & { HOME: DurableObjectNamespace<Home>; GATEWAY: Service<typeof Gateway> };
export class FakeAcPort implements AcPort {
  async send(): Promise<"failed_definite"> {
    return "failed_definite";
  }
}
export function acPort(env: Env): AcPort {
  return env.ACTUATION_MODE === "live"
    ? {
        send: (id, desired, signal) =>
          deadline(
            6000,
            () => env.GATEWAY.sendConfiguredAcState(id, desired),
            signal,
          ),
      }
    : new FakeAcPort();
}
export function sensorPort(env: Pick<Env, "GATEWAY">): SensorPort {
  return {
    read: (signal) =>
      deadline(
        5000,
        async () => {
          if (!env.GATEWAY) throw new Error("gateway_unconfigured");
          const result = await env.GATEWAY.getConfiguredMeterStatus();
          if (!result.ok)
            throw new Error(
              sensorFailureReasons.includes(result.reason)
                ? result.reason
                : "rpc_error",
            );
          const reading = result.reading;
          if (!validSensor(reading)) throw new Error("invalid_sensor");
          return reading;
        },
        signal,
      ),
  };
}
export function weatherPort(env: Env): WeatherPort {
  return {
    async read(signal, location): Promise<Weather | null> {
      if (location === null) return null;
      const lat = location?.latitude ?? Number(env.WEATHER_LATITUDE),
        lon = location?.longitude ?? Number(env.WEATHER_LONGITUDE);
      if (
        (!location &&
          (!env.WEATHER_LATITUDE?.trim() || !env.WEATHER_LONGITUDE?.trim())) ||
        lat !== Number(lat.toFixed(2)) ||
        lon !== Number(lon.toFixed(2)) ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180
      )
        return null;
      // Coordinates must be a deliberately supplied coarse location, never device tracks.
      const url = new URL("https://api.open-meteo.com/v1/forecast");
      for (const [k, v] of Object.entries({
        latitude: String(lat),
        longitude: String(lon),
        timezone: "UTC",
        temperature_unit: "celsius",
        current: "temperature_2m,relative_humidity_2m",
        hourly: "temperature_2m",
        forecast_hours: "6",
      }))
        url.searchParams.set(k, v);
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("weather_http");
      const data = object(await boundedJson(response)),
        current = object(data.current),
        hourly = object(data.hourly);
      if (
        typeof current.time !== "string" ||
        !Array.isArray(hourly.time) ||
        !Array.isArray(hourly.temperature_2m)
      )
        throw new Error("weather_invalid");
      const at = (v: unknown): string => {
        if (typeof v !== "string") throw new Error("weather_time");
        return new Date(v.endsWith("Z") ? v : v + "Z").toISOString();
      };
      const weather: Weather = {
        fetchedAt: new Date().toISOString(),
        sourceTime: at(current.time),
        temperatureC: number(current.temperature_2m, -90, 60),
        relativeHumidityPct: number(current.relative_humidity_2m, 0, 100),
        forecast: hourly.time.slice(0, 12).map((v, i) => ({
          at: at(v),
          temperatureC: number(
            (hourly.temperature_2m as unknown[])[i],
            -90,
            60,
          ),
        })),
        source: "open_meteo_model",
      };
      if (!validWeather(weather)) throw new Error("weather_invalid");
      return weather;
    },
  };
}
