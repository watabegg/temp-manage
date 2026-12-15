import type { DailyControlMetrics } from "../domain/optimizer-types";
import { migration0004 } from "./migration-0004";
import { migration0003 } from "./migration-0003";
import { migration0002 } from "./migration-0002";
import { migration0001 } from "./migration-0001";
import type * as DTO from "../generated/contracts";
import type {
  Lease,
  SensorReading,
  SettingsValues,
  Clock,
} from "../domain/types";
import { DEFAULT_SETTINGS, iso, MINUTE } from "../domain/types";
import { emptyPresence, type PresenceRuntime } from "../domain/presence";
import { emptyEvents, type EventState } from "../domain/events";
import type { ProviderState } from "../adapters/decision";
export type Runtime = {
  revision: number;
  presence: PresenceRuntime;
  control: DTO.SessionState;
  collection: Lease | null;
  collectionGeneration: number;
  inference: Lease | null;
  inferenceGeneration: number;
  commandGeneration: number;
  activeCommandId: string | null;
  commandLeaseUntil: number;
  lastCommand: DTO.CommandRecord | null;
  lastCollectedSlot: number;
  lastTickSlot?: number;
  maintenance?: { quarter?: number; hour?: number; cleanup?: number };
  controlMetrics?: {
    daily: DailyControlMetrics;
    flushSlot: number;
    dirty: boolean;
  };
  lastTickAt: string | null;
  lastSensorFetchAt: string | null;
  sensorHealthy: boolean;
  sensorFailure?: {
    since: number;
    count: number;
    reason: string;
    notificationId?: string;
  };
  lastWeatherAt: string | null;
  lastDecisionAt: string | null;
  lastDecisionProvider?: DTO.EventsDecision["provider"];
  lastDecisionRevision: number;
  lastNoAiSkip?: string;
  lastCandidateSuppression?: string;
  lastThermalTrainingHour?: number;
  lastControlMetricsMinute?: number;
  lastAiAt?: number;
  optimizerAiPending?: boolean;
  lastOptimizerBand?: string;
  reassertion?: { generation: number; since: number; needSince: number | null };
  lastOptimizerModelStatus?: string;
  lastMetricsSlot: number;
  lastTestNotificationRequestAt: number;
  lastReviewSlot: number;
  events: EventState;
  providers: { openai: ProviderState; workersAi: ProviderState };
  daily: DTO.Status["diagnostics"]["dailyAttempts"] & {
    reservedCostMicroUsd: number;
    costMicroUsd: number;
    reservedTokens: number;
  };
  pushHealth: DTO.CommonHealth;
  lastEvaluationRequestAt: number;
  lastSeriesAt: number;
  lastExportAt: number;
};
export function initialRuntime(now: number): Runtime {
  return {
    revision: 1,
    presence: emptyPresence(),
    control: {
      mode: "shadow",
      actuationArmed: false,
      paused: false,
      pausedUntil: null,
    },
    collection: null,
    collectionGeneration: 0,
    inference: null,
    inferenceGeneration: 0,
    commandGeneration: 0,
    activeCommandId: null,
    commandLeaseUntil: 0,
    lastCommand: null,
    lastCollectedSlot: -1,
    lastTickAt: null,
    lastSensorFetchAt: null,
    sensorHealthy: false,
    lastWeatherAt: null,
    lastDecisionAt: null,
    lastDecisionRevision: 0,
    lastMetricsSlot: -1,
    lastTestNotificationRequestAt: 0,
    lastReviewSlot: -1,
    events: emptyEvents(),
    providers: {
      openai: { openUntil: 0, failures: 0, health: "unknown" },
      workersAi: { openUntil: 0, failures: 0, health: "unknown" },
    },
    daily: {
      dateUtc: iso(now).slice(0, 10),
      decisionCycles: 0,
      openai: 0,
      workersAi: 0,
      inputTokens: 0,
      outputTokens: 0,
      reservedCostMicroUsd: 0,
      costMicroUsd: 0,
      reservedTokens: 0,
    },
    pushHealth: "unknown",
    lastEvaluationRequestAt: 0,
    lastSeriesAt: 0,
    lastExportAt: 0,
  };
}
export const EXPORT_TABLES = [
  "measurements",
  "weather",
  "presence_events",
  "decisions",
  "commands",
  "notifications",
  "forecasts",
  "forecast_metrics",
  "feedback",
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];
const kinds: Record<ExportTable, DTO.ExportRecord["type"]> = {
  measurements: "sensor",
  weather: "weather",
  presence_events: "presence",
  decisions: "decision",
  commands: "command",
  notifications: "notification",
  forecasts: "forecast",
  forecast_metrics: "forecast_metrics",
  feedback: "feedback",
};

export class Repository {
  constructor(
    readonly storage: DurableObjectStorage,
    private clock: Clock,
  ) {
    this.atomic(() => {
      const exists = storage.sql
        .exec(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'",
        )
        .toArray().length;
      const version = exists
        ? storage.sql
            .exec<{ version: number }>(
              "SELECT max(version) AS version FROM schema_migrations",
            )
            .one().version
        : 0;
      if (version >= 4) return;
      if (!version) storage.sql.exec(migration0001);
      if (
        !storage.sql
          .exec("SELECT 1 FROM schema_migrations WHERE version=2")
          .toArray().length
      ) {
        storage.sql.exec(migration0002);
        storage.sql.exec(
          "INSERT INTO schema_migrations(version,applied_at) VALUES(2,?)",
          iso(clock.now()),
        );
      }
      if (
        !storage.sql
          .exec("SELECT 1 FROM schema_migrations WHERE version=3")
          .toArray().length
      ) {
        storage.sql.exec(migration0003);
        storage.sql.exec(
          "INSERT INTO schema_migrations(version,applied_at) VALUES(3,?)",
          iso(clock.now()),
        );
      }
      storage.sql.exec(migration0004);
      storage.sql.exec(
        "INSERT INTO schema_migrations(version,applied_at) VALUES(4,?)",
        iso(clock.now()),
      );
      if (version === 3) return;
      for (const table of EXPORT_TABLES)
        storage.sql.exec(
          `CREATE INDEX IF NOT EXISTS ${table}_at ON ${table}(at,id)`,
        );
      storage.sql.exec(
        "INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(1,?)",
        iso(clock.now()),
      );
      storage.sql.exec(
        "INSERT OR IGNORE INTO runtime_state(id,data_json) VALUES(1,?)",
        JSON.stringify(initialRuntime(clock.now())),
      );
      storage.sql.exec(
        "INSERT OR IGNORE INTO settings(id,version,data_json,updated_at) VALUES(1,1,?,?)",
        JSON.stringify(DEFAULT_SETTINGS),
        iso(clock.now()),
      );
    });
  }
  atomic<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }
  runtime(): Runtime {
    const r = JSON.parse(
      this.storage.sql
        .exec<{ data_json: string }>(
          "SELECT data_json FROM runtime_state WHERE id=1",
        )
        .one().data_json,
    ) as Runtime;
    return r;
  }
  // The latest state-affecting attempt fences every older acceptance until a new one succeeds.
  stateCommand(acceptedOnly = false): DTO.CommandRecord | null {
    const row = this.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM commands WHERE status IN ('api_accepted','issuing','outcome_unknown') AND (?=0 OR status='api_accepted') ORDER BY at DESC,generation DESC LIMIT 1",
        acceptedOnly ? 1 : 0,
      )
      .toArray()[0];
    return row ? JSON.parse(row.data_json) : null;
  }
  save(r: Runtime): void {
    const json = JSON.stringify(r);
    this.storage.sql.exec(
      "UPDATE runtime_state SET data_json=? WHERE id=1 AND data_json<>?",
      json,
      json,
    );
  }
  mutate<T>(fn: (r: Runtime) => T): T {
    return this.atomic(() => {
      const r = this.runtime(),
        result = fn(r);
      this.save(r);
      return result;
    });
  }
  settings(): { version: number; values: SettingsValues } {
    const row = this.storage.sql
      .exec<{ version: number; data_json: string }>(
        "SELECT version,data_json FROM settings WHERE id=1",
      )
      .one();
    return {
      version: row.version,
      values: JSON.parse(row.data_json) as SettingsValues,
    };
  }
  updateSettings(values: SettingsValues, version: number): void {
    this.storage.sql.exec(
      "UPDATE settings SET data_json=?,version=?,updated_at=? WHERE id=1",
      JSON.stringify(values),
      version,
      iso(this.clock.now()),
    );
  }
  latestSensor(): SensorReading | null {
    const row = this.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM measurements ORDER BY minute_slot DESC LIMIT 1",
      )
      .toArray()[0];
    return row ? (JSON.parse(row.data_json) as SensorReading) : null;
  }
  sensorHistory(from: number, to: number): SensorReading[] {
    return this.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM measurements WHERE at>=? AND at<=? ORDER BY at LIMIT 121",
        iso(from),
        iso(to),
      )
      .toArray()
      .map((r) => JSON.parse(r.data_json) as SensorReading);
  }
  sensor(slot: number, s: SensorReading): void {
    this.storage.sql.exec(
      "INSERT OR IGNORE INTO measurements(id,minute_slot,at,data_json,temperature_c,rh_pct,quality) VALUES(?,?,?,?,?,?,?)",
      s.id,
      slot,
      iso(Date.parse(s.fetchedAt)),
      JSON.stringify(s),
      s.temperatureC,
      s.relativeHumidityPct,
      s.quality,
    );
  }
  put(
    table: "weather" | "feedback" | "forecast_metrics" | "optimizer_state",
    id: string,
    at: string,
    value: unknown,
  ): void {
    this.storage.sql.exec(
      `INSERT OR REPLACE INTO ${table}(id,at,data_json) VALUES(?,?,?)`,
      id,
      iso(Date.parse(at)),
      JSON.stringify(value),
    );
  }
  latestWeather(): DTO.Weather | null {
    const row = this.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM weather ORDER BY at DESC LIMIT 1",
      )
      .toArray()[0];
    return row ? (JSON.parse(row.data_json) as DTO.Weather) : null;
  }
  command(id: string): DTO.CommandRecord | null {
    const row = this.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM commands WHERE id=?",
        id,
      )
      .toArray()[0];
    return row ? (JSON.parse(row.data_json) as DTO.CommandRecord) : null;
  }
  insertCommand(scope: string, hash: string, c: DTO.CommandRecord): void {
    this.storage.sql.exec(
      "INSERT INTO commands(id,scope,payload_hash,generation,status,at,data_json) VALUES(?,?,?,?,?,?,?)",
      c.commandId,
      scope,
      hash,
      c.commandGeneration,
      c.result,
      iso(Date.parse(c.preparedAt)),
      JSON.stringify(c),
    );
  }
  updateCommand(c: DTO.CommandRecord): void {
    this.storage.sql.exec(
      "UPDATE commands SET status=?,data_json=? WHERE id=?",
      c.result,
      JSON.stringify(c),
      c.commandId,
    );
  }
  commandsSince(at: number, power?: "on" | "off"): number {
    return this.storage.sql
      .exec<{ count: number }>(
        "SELECT count(*) AS count FROM commands WHERE at>? AND status IN ('api_accepted','issuing','outcome_unknown') AND (? IS NULL OR json_extract(data_json,'$.desiredState.power')=?)",
        iso(at),
        power ?? null,
        power ?? null,
      )
      .one().count;
  }
  commandLimitResumeAt(
    at: number,
    power?: "on" | "off",
    limit = power ? 2 : 4,
  ): number | null {
    // The limit-th newest counted command must leave the rolling window.
    const row = this.storage.sql
      .exec<{ at: string }>(
        "SELECT at FROM commands WHERE at>? AND status IN ('api_accepted','issuing','outcome_unknown') AND (? IS NULL OR json_extract(data_json,'$.desiredState.power')=?) ORDER BY at DESC LIMIT 1 OFFSET ?",
        iso(at),
        power ?? null,
        power ?? null,
        limit - 1,
      )
      .toArray()[0];
    return row ? Date.parse(row.at) + 60 * MINUTE : null;
  }
  saved<T>(scope: string): { hash: string; response: T } | null {
    const row = this.storage.sql
      .exec<{ payload_hash: string; response_json: string }>(
        "SELECT payload_hash,response_json FROM saved_requests WHERE scope=?",
        scope,
      )
      .toArray()[0];
    return row
      ? { hash: row.payload_hash, response: JSON.parse(row.response_json) as T }
      : null;
  }
  saveRequest(
    scope: string,
    hash: string,
    value: unknown,
    at = iso(this.clock.now()),
  ): void {
    this.storage.sql.exec(
      "INSERT OR REPLACE INTO saved_requests(scope,payload_hash,response_json,at) VALUES(?,?,?,?)",
      scope,
      hash,
      JSON.stringify(value),
      at,
    );
  }
  registration(): { epoch: string; destination: string | null } | null {
    const row = this.storage.sql
      .exec<{ epoch: string; destination_id: string | null }>(
        "SELECT epoch,destination_id FROM push_registration WHERE id=1",
      )
      .toArray()[0];
    return row ? { epoch: row.epoch, destination: row.destination_id } : null;
  }
  register(epoch: string, destination: string | null): void {
    this.storage.sql.exec(
      "INSERT OR REPLACE INTO push_registration(id,epoch,destination_id,updated_at) VALUES(1,?,?,?)",
      epoch,
      destination,
      iso(this.clock.now()),
    );
  }
  appendPresence(e: DTO.PresenceEvidence, applied: boolean): boolean {
    const existing = this.storage.sql
      .exec<{ id: string }>(
        "SELECT id FROM presence_events WHERE id=? OR (epoch=? AND seq=?)",
        e.eventId,
        e.installEpoch,
        e.sequence,
      )
      .toArray()[0];
    if (existing) return existing.id === e.eventId;
    this.storage.sql.exec(
      "INSERT INTO presence_events(id,epoch,seq,at,data_json,applied) VALUES(?,?,?,?,?,?)",
      e.eventId,
      e.installEpoch,
      e.sequence,
      e.receivedAt,
      JSON.stringify(e),
      applied ? 1 : 0,
    );
    return true;
  }
  job(id: string, dedup: string, kind: string, payload: unknown): boolean {
    this.storage.sql.exec(
      "INSERT OR IGNORE INTO jobs(id,dedup_key,kind,status,generation,lease_until,at,data_json) VALUES(?,?,?,'claimed',0,0,?,?)",
      id,
      dedup,
      kind,
      iso(this.clock.now()),
      JSON.stringify(payload),
    );
    return (
      this.storage.sql
        .exec<{ id: string }>("SELECT id FROM jobs WHERE dedup_key=?", dedup)
        .one().id === id
    );
  }
  jobs(kind: string): Array<{
    at: string;
    id: string;
    data_json: string;
    status: string;
    generation: number;
    lease_until: number;
  }> {
    return this.storage.sql
      .exec<{
        at: string;
        id: string;
        data_json: string;
        status: string;
        generation: number;
        lease_until: number;
      }>(
        "SELECT at,id,data_json,status,generation,lease_until FROM jobs WHERE kind=? AND status IN ('claimed','running') ORDER BY at LIMIT 20",
        kind,
      )
      .toArray();
  }
  setJob(id: string, status: string, lease: number = 0): void {
    this.storage.sql.exec(
      "UPDATE jobs SET status=?,lease_until=? WHERE id=?",
      status,
      lease,
      id,
    );
  }
  decision(
    d: DTO.EventsDecision,
    input: unknown,
    model: string | null,
    result: string,
    usage: unknown,
  ): void {
    this.storage.sql.exec(
      "INSERT INTO decisions(id,at,data_json,input_snapshot,provider,model,usage_json,result) VALUES(?,?,?,?,?,?,?,?)",
      d.decisionId,
      d.at,
      JSON.stringify(d),
      JSON.stringify(input),
      d.provider,
      model,
      JSON.stringify(usage),
      result,
    );
  }
  page(
    from: string,
    to: string,
    limit: number,
    after: { at: string; kind: string; id: string } | null,
    eventOnly = false,
  ): Array<{ id: string; at: string; kind: string; data_json: string }> {
    const tables = eventOnly
      ? (["decisions", "commands", "notifications"] as const)
      : EXPORT_TABLES;
    const cmp = eventOnly ? "<" : ">",
      direction = eventOnly ? "DESC" : "ASC",
      cursorAt = after?.at ?? (eventOnly ? "9999" : "");
    from = iso(Date.parse(from));
    to = iso(Date.parse(to));
    const rows = tables.flatMap((t) =>
      this.storage.sql
        .exec<{ id: string; at: string; kind: string; data_json: string }>(
          `SELECT id,at,'${kinds[t]}' AS kind,data_json FROM ${t} WHERE at>=? AND at<? AND (at${cmp}? OR (at=? AND (? ${cmp} ? OR (? = ? AND id${cmp}?)))) ORDER BY at ${direction},id ${direction} LIMIT ?`,
          from,
          to,
          cursorAt,
          cursorAt,
          kinds[t],
          after?.kind ?? "",
          kinds[t],
          after?.kind ?? "",
          after?.id ?? "",
          limit,
        )
        .toArray(),
    );
    return rows
      .sort(
        (a, b) =>
          (eventOnly ? -1 : 1) *
          (a.at.localeCompare(b.at) ||
            a.kind.localeCompare(b.kind) ||
            a.id.localeCompare(b.id)),
      )
      .slice(0, limit);
  }
  maintain(now: number): void {
    this.atomic(() => {
      const r = this.runtime();
      const progress = (r.maintenance ??= {});
      for (const [table, step, key] of [
        ["aggregates_15m", 15 * MINUTE, "quarter"],
        ["aggregates_1h", 60 * MINUTE, "hour"],
      ] as const) {
        const completed = Math.floor(now / step) - 1;
        if (progress[key] === undefined) {
          const last = this.storage.sql
            .exec<{ bucket: number | null }>(
              `SELECT max(bucket) AS bucket FROM ${table}`,
            )
            .one().bucket;
          const first =
            last === null
              ? this.storage.sql
                  .exec<{ at: string | null }>(
                    "SELECT min(at) AS at FROM measurements",
                  )
                  .one().at
              : null;
          progress[key] =
            last !== null
              ? Math.floor(last / step)
              : first
                ? Math.floor(Date.parse(first) / step) - 1
                : completed;
        }
        // Catch up missed boundaries in bounded batches, including an interrupted cleanup.
        const until = Math.min(completed, progress[key]! + 96);
        for (let slot = progress[key]! + 1; slot <= until; slot++) {
          const bucket = slot * step;
          this.storage.sql.exec(
            `INSERT OR IGNORE INTO ${table}(bucket,count,expected_count,min_c,max_c,avg_c,min_rh,max_rh,avg_rh,quality_counts) SELECT ?,count(*),?,min(temperature_c),max(temperature_c),avg(temperature_c),min(rh_pct),max(rh_pct),avg(rh_pct),json_object('timestamp_unknown',sum(quality='timestamp_unknown'),'provider_timestamp',sum(quality='provider_timestamp')) FROM measurements WHERE at>=? AND at<?`,
            bucket,
            step / MINUTE,
            iso(bucket),
            iso(bucket + step),
          );
        }
        progress[key] = until;
      }
      const cleanup = Math.floor(now / (6 * 60 * MINUTE));
      if (progress.cleanup === cleanup) {
        this.save(r);
        return;
      }
      const raw = iso(now - 90 * 86400000),
        year = iso(now - 365 * 86400000),
        week = iso(now - 7 * 86400000);
      for (const table of EXPORT_TABLES) {
        const cutoff = [
          "decisions",
          "commands",
          "notifications",
          "feedback",
          "forecast_metrics",
        ].includes(table)
          ? year
          : raw;
        this.storage.sql.exec(
          `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE at<? ORDER BY at LIMIT 2500)`,
          cutoff,
        );
      }
      this.storage.sql.exec(
        "DELETE FROM saved_requests WHERE scope IN (SELECT scope FROM saved_requests WHERE at<? ORDER BY at LIMIT 2500)",
        year,
      );
      this.storage.sql.exec(
        "DELETE FROM jobs WHERE id IN (SELECT id FROM jobs WHERE at<? LIMIT 2500)",
        week,
      );
      this.storage.sql.exec(
        "DELETE FROM aggregates_15m WHERE bucket IN (SELECT bucket FROM aggregates_15m WHERE bucket<? LIMIT 2500)",
        now - 365 * 86400000,
      );
      this.storage.sql.exec(
        "DELETE FROM aggregates_1h WHERE bucket IN (SELECT bucket FROM aggregates_1h WHERE bucket<? LIMIT 2500)",
        now - 3 * 365 * 86400000,
      );
      this.storage.sql.exec(
        "DELETE FROM optimizer_state WHERE id GLOB 'daily:????-??-??' AND id<?",
        `daily:${iso(now + 9 * 60 * MINUTE - 59 * 86400000).slice(0, 10)}`,
      );
      progress.cleanup = cleanup;
      this.save(r);
    });
  }
}
