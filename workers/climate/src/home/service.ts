import { loadThermalModel, updateThermalModel } from "./thermal-store";
import { createOutdoorAt, createProjector } from "../domain/thermal";
import {
  buildOptimizerContext,
  type OptimizerContext,
} from "../domain/decision-context";
import type {
  OptimizerMode,
  PolicyComparison,
} from "../domain/optimizer-types";
import {
  recordMinute,
  recordSend,
  recordDecision,
  recentDaily,
  pruneDaily,
} from "./metrics";
import type * as DTO from "../generated/contracts";
import type {
  Clock,
  SensorPort,
  AcPort,
  WeatherPort,
  Notifier,
  Capability,
  Candidate,
  Decision,
  Trend,
} from "../domain/types";
import { iso, MINUTE } from "../domain/types";
import {
  permission,
  revoke,
  applySnapshot,
  expirePresence,
  emptyPresence,
  grantSleep,
} from "../domain/presence";
import {
  displayedDecisionReason,
  candidateReasonTemplate,
  decisionReasonTemplate,
  suppressionReasonTemplate,
} from "../domain/decision-reason";
import {
  CandidateBuilder,
  comfortRequired,
  rulesOnly,
  rulePolicy,
} from "../domain/candidates";
import { predict, intervention } from "../domain/prediction";
import { sleepWindow } from "../domain/time";
import { detectEvents, emptyEvents } from "../domain/events";
import { Repository, type Runtime } from "./repository";
import { ApiError } from "../http/errors";
import { hash, deadline, DeadlineError, canonical } from "../adapters/io";
import { sensorFailureReason } from "../../../switchbot-gateway/src/sensor-result";
import {
  ProviderChain,
  type DecisionAccounting,
  type ProviderName,
} from "../adapters/decision";
import type { Env } from "../adapters/ports";
export type Ports = {
  clock: Clock;
  sensor: SensorPort;
  ac: AcPort;
  weather: WeatherPort;
  notifier: Notifier;
};
function denied(
  code: ConstructorParameters<typeof ApiError>[1],
  message: string,
  status: 400 | 409 | 429 | 503 = 409,
): never {
  throw new ApiError(status, code, message, status === 429 || status === 503);
}
const sensorFailureMessage = "温湿度計に接続できません";
const testMessage = "Temp Manage のテスト通知です。";
const id = (): string => crypto.randomUUID();

export class HomeService {
  constructor(
    readonly repo: Repository,
    readonly env: Env,
    readonly ports: Ports,
  ) {}
  private now(): number {
    return this.ports.clock.now();
  }
  private reconcile(r: Runtime, now: number): void {
    this.repo.storage.sql.exec(
      "UPDATE jobs SET status='failed' WHERE status='running' AND lease_until>0 AND lease_until<=?",
      now,
    );
    if (
      r.control.paused &&
      r.control.pausedUntil &&
      Date.parse(r.control.pausedUntil) <= now
    ) {
      r.control.paused = false;
      r.control.pausedUntil = null;
      r.revision++;
    }
    if (expirePresence(r.presence, now)) r.revision++;
    if (r.activeCommandId && r.commandLeaseUntil <= now) {
      const c = this.repo.command(r.activeCommandId);
      if (c && c.result === "issuing") {
        c.result = "outcome_unknown";
        c.completedAt = iso(now);
        c.errorCode = "process_interrupted";
        c.messageJa = "指示の結果を確認できません。再配信はしません。";
        this.finalizeRecord(c);
        if (c.commandGeneration === r.commandGeneration) r.lastCommand = c;
      }
      r.activeCommandId = null;
      r.commandLeaseUntil = 0;
    }
    if (r.collection && r.collection.expiresAt <= now) r.collection = null;
    if (r.inference && r.inference.expiresAt <= now) r.inference = null;
    r.daily.reservedCostMicroUsd ??= 0;
    const date = iso(now).slice(0, 10);
    if (r.daily.dateUtc !== date)
      r.daily = {
        dateUtc: date,
        decisionCycles: 0,
        openai: 0,
        workersAi: 0,
        inputTokens: 0,
        outputTokens: 0,
        reservedTokens: 0,
        reservedCostMicroUsd: 0,
        costMicroUsd: 0,
      };
  }
  private fresh(): Runtime {
    return this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      return r;
    });
  }
  private capability(): Capability {
    const minC = Number(this.env.AC_MIN_C),
      maxC = Number(this.env.AC_MAX_C),
      stepC = Number(this.env.AC_STEP_C);
    return {
      minC: Math.max(16, minC),
      maxC: Math.min(32, maxC),
      stepC,
      verified:
        this.env.AC_CAPABILITY_VERIFIED === "true" &&
        Number.isFinite(minC) &&
        Number.isFinite(maxC) &&
        minC < maxC &&
        Number.isFinite(stepC) &&
        stepC > 0,
    };
  }
  private optimizerMode(): OptimizerMode {
    return this.env.OPTIMIZER_MODE === "rules" ? "rules" : "ai";
  }
  optimizer(requestId: string): DTO.OptimizerResponse {
    const model = loadThermalModel(this.repo);
    return {
      requestId,
      mode: this.optimizerMode(),
      model: model
        ? {
            status: model.status,
            readyModes: model.readyModes,
            trainedAt: model.trainedAt,
            metrics: model.metrics,
            params: model.params,
          }
        : {
            status: "learning",
            readyModes: [],
            trainedAt: null,
            metrics: null,
            params: null,
          },
      daily: recentDaily(this.repo, 14, this.now()),
    };
  }
  private freshWeather(): DTO.Weather | null {
    const weather = this.repo.runtime().lastWeatherAt
      ? this.repo.latestWeather()
      : null;
    const now = this.now();
    return weather &&
      now - Date.parse(weather.fetchedAt) < 60 * MINUTE &&
      now - Date.parse(weather.sourceTime) < 60 * MINUTE &&
      Date.parse(weather.sourceTime) <= now + 5 * MINUTE
      ? weather
      : null;
  }
  settings(requestId: string): DTO.SettingsResponse {
    const s = this.repo.settings();
    return {
      requestId,
      version: s.version,
      controlRevision: this.repo.runtime().revision,
      settings: s.values,
    };
  }
  status(requestId: string): DTO.Status {
    const r = this.fresh(),
      sensor = this.repo.latestSensor(),
      weather = r.lastWeatherAt ? this.repo.latestWeather() : null,
      last = this.repo.stateCommand();
    const estimated =
      last?.result === "api_accepted"
        ? last.desiredState.power === "on"
          ? "likely_on"
          : "likely_off"
        : "unknown";
    const {
      costMicroUsd: _,
      reservedCostMicroUsd: _cost,
      reservedTokens: __,
      ...dailyAttempts
    } = r.daily;
    return {
      requestId,
      serverTime: iso(this.now()),
      controlRevision: r.revision,
      settingsVersion: this.repo.settings().version,
      sensor,
      weather,
      presence: {
        ...r.presence.state,
        awayEpisode:
          r.presence.away &&
          ["away", "leaving"].includes(r.presence.state.observedState)
            ? {
                id: r.presence.away.id,
                startedAt: iso(r.presence.away.startedAt),
              }
            : null,
      },
      automationPermission: permission(r.presence, this.now()),
      control: r.control,
      acKnowledge: {
        lastCommand: last?.desiredState ?? null,
        lastCommandAt: last?.dispatchedAt ?? null,
        lastCommandResult: last?.result ?? null,
        estimatedPower: estimated,
        estimateEvidence: last
          ? ["最後の指示に基づく推定です。純正リモコンの操作は未観測です。"]
          : [],
        actualPower: "unknown",
      },
      diagnostics: {
        lastTickAt: r.lastTickAt,
        lastSensorFetchAt: r.lastSensorFetchAt,
        sensorTimestampQuality: sensor?.quality ?? null,
        lastWeatherAt: r.lastWeatherAt,
        lastDecisionAt: r.lastDecisionAt,
        lastDecisionProvider: r.lastDecisionProvider ?? null,
        providerHealth: {
          openai: r.providers.openai.health,
          workersAi: r.providers.workersAi.health,
          rules: "healthy",
        },
        lastCommandResult: r.lastCommand?.result ?? null,
        lastPresenceEvidenceAt: r.presence.state.lastPresenceEvidenceAt,
        pushHealth: r.pushHealth,
        dailyAttempts,
        releaseId: this.env.RELEASE_ID,
      },
    };
  }
  register(
    input: DTO.DeviceRegisterRequest,
    requestId: string,
  ): DTO.DeviceRegisterResponse {
    return this.repo.mutate((r) => {
      if (r.presence.epoch !== input.installEpoch) {
        const p = emptyPresence();
        p.epoch = input.installEpoch;
        p.revokedAt = this.now();
        r.presence = p;
        r.revision++;
        r.control.actuationArmed = false;
        r.control.mode = "shadow";
      }
      this.repo.register(
        input.installEpoch,
        input.notificationDestination?.id ?? null,
      );
      return {
        requestId,
        installEpoch: input.installEpoch,
        controlRevision: r.revision,
        registeredAt: iso(this.now()),
      };
    });
  }
  sync(
    input: DTO.PresenceSyncRequest,
    requestId: string,
  ): DTO.PresenceSyncResponse {
    return this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      if (input.installEpoch !== r.presence.epoch)
        denied("epoch_mismatch", "端末を再登録してください。");
      const permissionState = () => [
        r.presence.state.observedState,
        r.presence.normalUntil,
        r.presence.sleepLease,
        r.presence.revokedAt,
        r.presence.episode,
        r.presence.away,
      ];
      const before = canonical(permissionState());
      // Detect reused event IDs/sequence before permitting any state transition.
      const snapshot = input.snapshot.observation;
      if (snapshot) {
        const existing = this.repo.storage.sql
          .exec<{ id: string; data_json: string }>(
            "SELECT id,data_json FROM presence_events WHERE id=? OR (epoch=? AND seq=?)",
            snapshot.eventId,
            input.installEpoch,
            snapshot.sequence,
          )
          .toArray()[0];
        if (existing && existing.id !== snapshot.eventId)
          denied(
            "invalid_request",
            "在宅イベントの連番が重複しています。",
            400,
          );
        if (existing) {
          const old = JSON.parse(existing.data_json) as DTO.PresenceEvidence;
          const { receivedAt: _, ...original } = old;
          if (
            canonical({
              ...original,
              observationAgeMs: snapshot.observationAgeMs,
            }) !== canonical(snapshot)
          )
            denied(
              "invalid_request",
              "在宅イベントの内容が一致しません。",
              400,
            );
        }
      }
      const applied = applySnapshot(
        r.presence,
        input,
        this.now(),
        this.repo.settings().values,
        r.control.paused,
      );
      const recorded: string[] = [],
        ignored: string[] = [];
      for (const e of [...(snapshot ? [snapshot] : []), ...input.history]) {
        const saved = this.repo.appendPresence(
          { ...e, receivedAt: iso(this.now()) },
          e.eventId === applied,
        );
        if (saved && !recorded.includes(e.eventId)) recorded.push(e.eventId);
        if (e.eventId !== applied && !ignored.includes(e.eventId))
          ignored.push(e.eventId);
      }
      if (before !== canonical(permissionState())) r.revision++;
      return {
        requestId,
        controlRevision: r.revision,
        appliedSnapshotEventId: applied,
        recordedEventIds: recorded,
        ignoredEventIds: ignored,
        presence: r.presence.state,
        automationPermission: permission(r.presence, this.now()),
      };
    });
  }
  private intent(created: string): void {
    const age = this.now() - Date.parse(created);
    if (age < -5000 || age > 30000)
      denied(
        "intent_expired",
        "操作の有効期限が切れました。状態を確認して操作してください。",
      );
  }
  private requireEpoch(epoch: string | null): void {
    if (!epoch || epoch !== this.repo.runtime().presence.epoch)
      denied("epoch_mismatch", "端末を再登録してください。");
  }
  async updateSettings(
    input: DTO.SettingsUpdateRequest,
  ): Promise<DTO.SettingsResponse> {
    const digest = await hash(input);
    return this.repo.atomic(() => {
      const r = this.fresh();
      this.requireEpoch(r.presence.epoch);
      const scope = r.presence.epoch + ":settings:" + input.requestId;
      const prior = this.repo.saved<DTO.SettingsResponse>(scope);
      if (prior) {
        if (prior.hash !== digest)
          denied("idempotency_conflict", "同じ要求IDの内容が一致しません。");
        return prior.response;
      }
      this.intent(input.clientCreatedAt);
      const current = this.repo.settings();
      if (current.version !== input.expectedVersion)
        denied(
          "version_conflict",
          "設定が更新されています。読み直してください。",
        );
      const values = { ...current.values, ...input.settings };
      if (
        canonical(values.weatherLocation) !==
        canonical(current.values.weatherLocation)
      )
        r.lastWeatherAt = null;
      this.repo.updateSettings(values, current.version + 1);
      r.revision++;
      r.presence.sleepLease = null;
      r.events = emptyEvents();
      this.repo.save(r);
      const response = this.settings(input.requestId);
      this.repo.saveRequest(scope, digest, response);
      return response;
    });
  }
  async session(input: DTO.SessionRequest): Promise<DTO.SessionResponse> {
    const digest = await hash(input);
    return this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      this.requireEpoch(r.presence.epoch);
      const scope =
        r.presence.epoch + ":session/" + input.action + ":" + input.requestId;
      const prior = this.repo.saved<DTO.SessionResponse>(scope);
      if (prior) {
        if (prior.hash !== digest)
          denied("idempotency_conflict", "同じ要求IDの内容が一致しません。");
        return prior.response;
      }
      this.intent(input.clientCreatedAt);
      if (input.action === "pause") {
        if (
          input.pausedUntil &&
          (Date.parse(input.pausedUntil) <= this.now() ||
            Date.parse(input.pausedUntil) > this.now() + 86400000)
        )
          denied("invalid_request", "停止期限を確認してください。", 400);
        r.control.paused = true;
        r.control.pausedUntil = input.pausedUntil;
        revoke(r.presence, this.now());
      } else if (input.action === "resume") {
        r.control.paused = false;
        r.control.pausedUntil = null;
      } else if (input.action === "mode") {
        r.control.mode = input.mode;
        r.control.actuationArmed = input.actuationArmed;
        if (input.mode !== "auto" || !input.actuationArmed)
          revoke(r.presence, this.now());
      } else
        grantSleep(
          r.presence,
          this.now(),
          this.repo.settings().values,
          r.control.paused,
        );
      r.revision++;
      const response: DTO.SessionResponse = {
        requestId: input.requestId,
        controlRevision: r.revision,
        control: r.control,
        automationPermission: permission(r.presence, this.now()),
      };
      this.repo.saveRequest(scope, digest, response);
      return response;
    });
  }
  getCommand(commandId: string): DTO.CommandRecord {
    this.fresh();
    const c = this.repo.command(commandId);
    if (!c) throw new ApiError(404, "not_found", "指示が見つかりません。");
    return c!;
  }
  private finalizeRecord(c: DTO.CommandRecord): void {
    this.repo.updateCommand(c);
    const row = this.repo.storage.sql
      .exec<{ scope: string; payload_hash: string }>(
        "SELECT scope,payload_hash FROM commands WHERE id=?",
        c.commandId,
      )
      .one();
    this.repo.saveRequest(row.scope, row.payload_hash, c, c.preparedAt);
  }
  private reserve(
    r: Runtime,
    desired: DTO.DesiredAcState,
    source: "manual" | "automatic",
    requestId: string,
    scope: string,
    digest: string,
    created: string | null,
    decisionId: string | null,
    duringSleep = sleepWindow(this.now(), this.repo.settings().values).active,
  ): DTO.CommandRecord {
    this.reconcile(r, this.now());
    if (r.activeCommandId)
      denied(
        "command_busy",
        "別の指示を送信中です。結果を再確認してください。",
      );
    const cap = this.capability();
    if (
      !cap.verified ||
      desired.setpointC < cap.minC ||
      desired.setpointC > cap.maxC ||
      Math.abs(
        desired.setpointC / cap.stepC -
          Math.round(desired.setpointC / cap.stepC),
      ) > 1e-8
    )
      denied("automation_not_allowed", "機器の設定範囲を確認してください。");
    if (
      source === "manual" &&
      desired.power === "on" &&
      !permission(r.presence, this.now()).allowed
    )
      denied("presence_required", "在宅の確認が必要です。");
    if (created) this.intent(created);
    r.commandGeneration++;
    r.revision++;
    const c: DTO.CommandRecord = {
      requestId,
      commandId: id(),
      result: "issuing",
      messageJa: "指示を送信しています。実際の運転状態は未確認です。",
      source,
      desiredState: desired,
      decisionId,
      intentExpiresAt: created ? iso(Date.parse(created) + 30000) : null,
      preparedAt: iso(this.now()),
      dispatchedAt: iso(this.now()),
      completedAt: null,
      errorCode: null,
      controlRevision: r.revision,
      commandGeneration: r.commandGeneration,
    };
    this.repo.insertCommand(scope, digest, c);
    recordSend(this.repo, {
      now: this.now(),
      policy: this.optimizerMode(),
      duringSleep,
      manual: source === "manual",
    });
    this.repo.saveRequest(scope, digest, c, c.preparedAt);
    r.activeCommandId = c.commandId;
    r.commandLeaseUntil = this.now() + 15000;
    r.lastCommand = c;
    return c;
  }
  async manual(
    input: DTO.CommandRequest,
    key: string,
    requestId: string,
  ): Promise<DTO.CommandRecord> {
    const digest = await hash(input),
      scope = input.installEpoch + ":commands:" + key;
    const record = this.repo.mutate((r) => {
      this.requireEpoch(input.installEpoch);
      const prior = this.repo.saved<DTO.CommandRecord>(scope);
      if (prior) {
        if (prior.hash !== digest)
          denied("idempotency_conflict", "同じ要求キーの内容が一致しません。");
        return {
          existing: true,
          record: this.repo.command(prior.response.commandId) ?? prior.response,
        };
      }
      return {
        existing: false,
        record: this.reserve(
          r,
          input.desiredState,
          "manual",
          requestId,
          scope,
          digest,
          input.clientCreatedAt,
          null,
        ),
      };
    });
    if (record.existing) return record.record;
    return this.dispatch(record.record);
  }
  private async dispatch(
    command: DTO.CommandRecord,
  ): Promise<DTO.CommandRecord> {
    let result: DTO.CommonCommandResult,
      error: DTO.CommandRecord["errorCode"] = null;
    try {
      result = await deadline(6000, (s) =>
        this.ports.ac.send(command.commandId, command.desiredState, s),
      );
      if (result === "failed_definite") error = "gateway_rejected";
    } catch (e) {
      result = "outcome_unknown";
      error =
        e instanceof DeadlineError
          ? "dispatch_timeout"
          : "dependency_unavailable";
    }
    return this.repo.mutate((r) => {
      const current = this.repo.command(command.commandId)!;
      if (current.result !== "issuing") return current;
      current.result = result;
      current.errorCode = error;
      current.completedAt = iso(this.now());
      current.messageJa =
        result === "api_accepted"
          ? "指示を送信しました。実際の運転状態は確認できません。"
          : result === "outcome_unknown"
            ? "指示の結果を確認できません。再配信はしません。"
            : "指示は受け付けられませんでした。";
      this.finalizeRecord(current);
      if (
        r.commandGeneration === command.commandGeneration &&
        r.activeCommandId === command.commandId
      ) {
        r.lastCommand = current;
        r.activeCommandId = null;
        r.commandLeaseUntil = 0;
      }
      return current;
    });
  }
  async enqueue(
    kind: "evaluate" | "notification",
    request: DTO.JobsEvaluateRequest,
  ): Promise<DTO.JobsAccepted> {
    const digest = await hash(request);
    return this.repo.mutate((r) => {
      this.requireEpoch(r.presence.epoch);
      const scope = r.presence.epoch + ":" + kind + ":" + request.requestId,
        prior = this.repo.saved<DTO.JobsAccepted>(scope);
      if (prior) return prior.response;
      if (
        kind === "notification" &&
        this.now() - r.lastTestNotificationRequestAt < MINUTE
      )
        denied("rate_limited", "少し待ってから通知を確認してください。", 429);
      if (kind === "notification" && !this.repo.registration()?.destination)
        denied("push_not_registered", "通知先が登録されていません。");
      if (
        kind === "evaluate" &&
        this.now() - r.lastEvaluationRequestAt < MINUTE
      )
        denied("rate_limited", "少し待ってから評価してください。", 429);
      const jobId = id();
      this.repo.job(jobId, scope, kind, {
        requestId: request.requestId,
        epoch: r.presence.epoch,
      });
      if (kind === "evaluate") r.lastEvaluationRequestAt = this.now();
      else r.lastTestNotificationRequestAt = this.now();
      const response: DTO.JobsAccepted = {
        requestId: request.requestId,
        jobId,
        status: "queued",
      };
      this.repo.saveRequest(scope, digest, response);
      return response;
    });
  }
  async feedback(input: DTO.FeedbackRequest): Promise<DTO.FeedbackResponse> {
    const digest = await hash(input);
    return this.repo.atomic(() => {
      const epoch = this.repo.runtime().presence.epoch;
      this.requireEpoch(epoch);
      const scope = epoch + ":feedback:" + input.requestId,
        prior = this.repo.saved<DTO.FeedbackResponse>(scope);
      if (prior) {
        if (prior.hash !== digest)
          denied("idempotency_conflict", "同じ要求IDの内容が一致しません。");
        return prior.response;
      }
      const feedbackId = id();
      const { requestId: _, ...data } = input;
      this.repo.put("feedback", feedbackId, input.observedAt, {
        feedbackId,
        ...data,
      });
      const response = {
        requestId: input.requestId,
        feedbackId,
        recordedAt: iso(this.now()),
      };
      this.repo.saveRequest(scope, digest, response);
      return response;
    });
  }
  private candidateInput(r: Runtime, dwellMinutes: number, trend: Trend) {
    const settings = this.repo.settings().values,
      effective = this.repo.stateCommand(),
      uncertain =
        effective?.result === "issuing" ||
        effective?.result === "outcome_unknown",
      last = uncertain ? this.repo.stateCommand(true) : effective,
      now = this.now();
    const band =
      settings.comfortBands[settings.season][
        sleepWindow(now, settings).active ? "sleep" : "day"
      ];
    let reassertNeeded = false;
    if (
      last?.result === "api_accepted" &&
      last.desiredState.mode === settings.season &&
      last.desiredState.power === "on" &&
      last.dispatchedAt &&
      now - Date.parse(last.dispatchedAt) >= 10 * MINUTE
    ) {
      const after = this.repo.sensorHistory(now - 6 * MINUTE, now);
      const first = after[0],
        latest = after.at(-1);
      reassertNeeded =
        !!first &&
        !!latest &&
        Date.parse(latest.fetchedAt) - Date.parse(first.fetchedAt) >=
          5 * MINUTE &&
        after.every(
          (v, i) =>
            v.quality !== "invalid" &&
            (!i ||
              Date.parse(v.fetchedAt) - Date.parse(after[i - 1]!.fetchedAt) <=
                1.5 * MINUTE) &&
            (settings.season === "heat"
              ? v.temperatureC < band.minC
              : v.temperatureC > band.maxC),
        );
    }
    const sensor = this.repo.latestSensor();
    const projector = createProjector(loadThermalModel(this.repo), {
      indoorC: sensor?.temperatureC ?? NaN,
      outdoorAt: createOutdoorAt(this.freshWeather(), now),
      band,
      capability: this.capability(),
    });
    const recovery = this.repo.storage.sql
      .exec<{ at: string }>(
        "SELECT c.at FROM commands c JOIN decisions d ON d.id=json_extract(c.data_json,'$.decisionId') WHERE c.at>? AND c.status='api_accepted' AND json_extract(d.input_snapshot,'$.chosenCandidate.basis') IN ('need','predictive') AND json_extract(d.input_snapshot,'$.chosenCandidate.id') IN ('on','stronger') ORDER BY c.at DESC LIMIT 1",
        iso(now - 60 * MINUTE),
      )
      .toArray()[0];
    const optional = this.repo.storage.sql
      .exec<{ at: string }>(
        "SELECT c.at FROM commands c JOIN decisions d ON d.id=json_extract(c.data_json,'$.decisionId') WHERE c.at>? AND c.status IN ('api_accepted','issuing','outcome_unknown') AND json_extract(d.input_snapshot,'$.isSleep')=1 AND json_extract(d.input_snapshot,'$.chosenCandidate.basis') IN ('predictive','energy') ORDER BY c.at DESC",
        iso(now - 60 * MINUTE),
      )
      .toArray();
    const previousSetting = this.repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM commands WHERE status='api_accepted' AND json_extract(data_json,'$.desiredState.power')='on' AND json_extract(data_json,'$.desiredState.mode')=? ORDER BY at DESC LIMIT 1",
        settings.season,
      )
      .toArray()[0];
    const previousOpposite =
      last &&
      this.repo.storage.sql
        .exec<{ at: string }>(
          "SELECT at FROM commands WHERE status='api_accepted' AND json_extract(data_json,'$.desiredState.power')<>? ORDER BY at DESC LIMIT 1",
          last.desiredState.power,
        )
        .toArray()[0];
    const powerChange =
      last &&
      this.repo.storage.sql
        .exec<{ at: string }>(
          "SELECT at FROM commands WHERE status='api_accepted' AND at>? AND json_extract(data_json,'$.desiredState.power')=? ORDER BY at LIMIT 1",
          previousOpposite?.at ?? "",
          last.desiredState.power,
        )
        .toArray()[0];
    return {
      projector,
      isSleep: sleepWindow(now, settings).active,
      sleepOptionalCommandsLastHour: optional.length,
      sleepOptionalResumeAt: optional[0]
        ? Date.parse(optional[0].at) + 60 * MINUTE
        : null,
      powerChangedAt: powerChange ? Date.parse(powerChange.at) : null,
      lastSameModeSetpointC: previousSetting
        ? (JSON.parse(previousSetting.data_json) as DTO.CommandRecord)
            .desiredState.setpointC
        : null,
      optionalLimitResumeAt: this.repo.commandLimitResumeAt(
        now - 60 * MINUTE,
        undefined,
        3,
      ),
      now: this.now(),
      allowed: permission(r.presence, this.now()).allowed,
      paused: r.control.paused,
      monitor: r.control.mode === "monitor",
      sensor: this.repo.latestSensor(),
      sensorUsable:
        r.sensorHealthy && this.env.SENSOR_LATENCY_VERIFIED === "true",
      settings,
      reassertNeeded,
      capability: this.capability(),
      lastCommand: last,
      lastAttempt: r.lastCommand,
      uncertain,
      recoveryUntil: recovery ? Date.parse(recovery.at) + 60 * MINUTE : null,
      commandsLastHour: this.repo.commandsSince(this.now() - 60 * MINUTE),
      offCommandsLastHour: this.repo.commandsSince(now - 60 * MINUTE, "off"),
      onLimitResumeAt: this.repo.commandLimitResumeAt(now - 60 * MINUTE),
      offLimitResumeAt: this.repo.commandLimitResumeAt(
        now - 60 * MINUTE,
        "off",
      ),
      dwellMinutes,
      trend,
    };
  }
  private accounting(): DecisionAccounting {
    const reservations = new Map<
      ProviderName,
      {
        tokens: number;
        cost: number;
        date: string;
        inRate: number;
        outRate: number;
      }
    >();
    return {
      reserve: (provider: ProviderName, maxTokens: number) =>
        this.repo.mutate((r) => {
          this.reconcile(r, this.now());
          const p = r.providers[provider],
            tokenLimit = Number(this.env.DAILY_TOKEN_LIMIT),
            costLimit = Number(this.env.DAILY_COST_LIMIT_MICRO_USD);
          const inRate = Number(this.env.OPENAI_INPUT_MICRO_USD_PER_MILLION),
            outRate = Number(this.env.OPENAI_OUTPUT_MICRO_USD_PER_MILLION);
          const maxCost =
            ((maxTokens - 1200) * inRate + 1200 * outRate) / 1_000_000;
          if (
            p.openUntil > this.now() ||
            !Number.isFinite(tokenLimit) ||
            r.daily.inputTokens +
              r.daily.outputTokens +
              r.daily.reservedTokens +
              maxTokens >
              tokenLimit ||
            r.daily[provider] >= 1000
          )
            return false;
          // Unknown model price cannot be treated as free. Configure verified per-million rates before OpenAI use.
          if (
            provider === "openai" &&
            (!(inRate > 0 && outRate > 0 && costLimit > 0) ||
              r.daily.costMicroUsd + r.daily.reservedCostMicroUsd + maxCost >
                costLimit)
          )
            return false;
          r.daily[provider]++;
          r.daily.reservedTokens += maxTokens;
          const cost = provider === "openai" ? maxCost : 0;
          reservations.set(provider, {
            tokens: maxTokens,
            cost,
            date: r.daily.dateUtc,
            inRate,
            outRate,
          });
          r.daily.reservedCostMicroUsd += cost;
          return true;
        }),
      success: (provider, input, output) =>
        this.repo.mutate((r) => {
          const reservation = reservations.get(provider);
          if (!reservation || reservation.date !== r.daily.dateUtc) return;
          reservations.delete(provider);
          r.daily.inputTokens += input ?? 0;
          r.daily.outputTokens += output ?? 0;
          // Missing usage is unknown consumption, so its conservative reservation remains charged.
          if (input !== null && output !== null) {
            r.daily.reservedTokens = Math.max(
              0,
              r.daily.reservedTokens - reservation.tokens,
            );
            r.daily.reservedCostMicroUsd = Math.max(
              0,
              r.daily.reservedCostMicroUsd - reservation.cost,
            );
            if (provider === "openai")
              r.daily.costMicroUsd +=
                (input * reservation.inRate + output * reservation.outRate) /
                1_000_000;
          }
          r.providers[provider] = {
            failures: 0,
            openUntil: 0,
            health: "healthy",
          };
        }),
      failure: (provider, auth) =>
        this.repo.mutate((r) => {
          const p = r.providers[provider];
          p.failures++;
          p.health = "degraded";
          p.openUntil =
            this.now() +
            (auth
              ? 60 * MINUTE
              : Math.min(30 * MINUTE, MINUTE * 2 ** Math.min(p.failures, 5)));
        }),
    };
  }
  async tick(scheduledTime: number): Promise<void> {
    const now = this.now(),
      slot = Math.floor(scheduledTime / MINUTE),
      tickId = id();
    // A delayed Cron does current work; it never replays all missed minutes or commands.
    if (scheduledTime > now + MINUTE || now - scheduledTime > 2 * MINUTE)
      return;
    const claimed = this.repo.mutate((r) => {
      this.reconcile(r, now);
      if (!this.repo.job(tickId, "tick:" + slot, "tick", { scheduledTime }))
        return false;
      this.repo.setJob(tickId, "running", now + 90000);
      r.lastTickAt = iso(now);
      return true;
    });
    if (!claimed) return;
    try {
      await this.collect(slot);
      try {
        this.recordForecasts();
      } catch {
        this.repo.job(id(), "forecast_failure:" + slot, "diagnostic", {
          code: "forecast_failed",
        });
      }
      // Independent jobs have separate boundaries. Core decision/command DB failures still escape.
      try {
        await this.notifications();
      } catch {
        this.repo.mutate((r) => {
          r.pushHealth = "unavailable";
        });
      }
      const hour = Math.floor(this.now() / (60 * MINUTE));
      const trainingDue = this.repo.mutate((r) => {
        if (r.lastThermalTrainingHour === hour) return false;
        r.lastThermalTrainingHour = hour;
        return true;
      });
      if (trainingDue) {
        try {
          updateThermalModel(this.repo, this.now());
        } catch {
          this.repo.job(id(), "thermal_failure:" + hour, "diagnostic", {
            code: "thermal_training_failed",
          });
        }
      }
      this.repo.mutate((r) => {
        const now = this.now(),
          minute = Math.floor(now / MINUTE);
        if (r.lastControlMetricsMinute === minute) return;
        const settings = this.repo.settings().values,
          sensor = this.repo.latestSensor();
        const estimated = this.repo.stateCommand();
        recordMinute(this.repo, {
          now,
          policy: this.optimizerMode(),
          automationPermitted:
            permission(r.presence, now).allowed &&
            !r.control.paused &&
            r.control.mode === "auto" &&
            r.control.actuationArmed &&
            this.capability().verified &&
            this.env.SENSOR_LATENCY_VERIFIED === "true",
          temperatureC:
            sensor &&
            r.sensorHealthy &&
            sensor.quality !== "invalid" &&
            now - Date.parse(sensor.fetchedAt) <= 5 * MINUTE &&
            Date.parse(sensor.fetchedAt) <= now + 5000
              ? sensor.temperatureC
              : null,
          band: settings.comfortBands[settings.season][
            sleepWindow(now, settings).active ? "sleep" : "day"
          ],
          estimatedAc:
            estimated?.result === "api_accepted"
              ? estimated.desiredState
              : null,
          outdoorC: this.freshWeather()?.temperatureC ?? null,
        });
        r.lastControlMetricsMinute = minute;
        pruneDaily(this.repo, now);
      });
      await this.evaluateDue();
      try {
        this.repo.maintain(this.now());
      } catch {
        this.repo.job(id(), "cleanup_failure:" + slot, "diagnostic", {
          code: "cleanup_failed",
        });
      }
      this.repo.setJob(tickId, "completed");
    } catch {
      this.repo.setJob(tickId, "failed");
    }
  }
  private async collect(slot: number): Promise<void> {
    const claim = this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      if (r.collection || slot <= r.lastCollectedSlot) return null;
      const lease = {
        ownerRunId: id(),
        expiresAt: this.now() + 15000,
        fencingGeneration: ++r.collectionGeneration,
      };
      r.collection = lease;
      return {
        lease,
        location: this.repo.settings().values.weatherLocation,
        weather:
          !r.lastWeatherAt ||
          this.now() - Date.parse(r.lastWeatherAt) >= 15 * MINUTE,
      };
    });
    if (!claim) return;
    const results = await Promise.allSettled([
      deadline(5000, (s) => this.ports.sensor.read(s)),
      claim.weather
        ? deadline(5000, (s) => this.ports.weather.read(s, claim.location))
        : Promise.resolve(null),
    ]);
    this.repo.mutate((r) => {
      if (
        r.collection?.fencingGeneration !== claim.lease.fencingGeneration ||
        r.collection.ownerRunId !== claim.lease.ownerRunId ||
        r.collection.expiresAt <= this.now() ||
        slot <= r.lastCollectedSlot
      )
        return;
      r.collection = null;
      r.lastCollectedSlot = slot;
      const sensor = results[0]!,
        weather = results[1]!;
      if (sensor.status === "fulfilled") {
        delete r.sensorFailure;
        const s = sensor.value as DTO.SensorReading;
        // The adapter validates ranges and unknown timestamps. Never overwrite newer observations.
        const latest = this.repo.latestSensor();
        if (!latest || Date.parse(s.fetchedAt) > Date.parse(latest.fetchedAt)) {
          if (
            r.lastSensorFetchAt &&
            Date.parse(s.fetchedAt) - Date.parse(r.lastSensorFetchAt) >
              2 * MINUTE
          ) {
            r.events.temperatureSince = null;
            r.events.temperatureSide = null;
          }
          this.repo.sensor(slot, s);
          r.lastSensorFetchAt = s.fetchedAt;
          r.sensorHealthy = s.quality !== "invalid";
        }
      } else {
        r.sensorHealthy = false;
        const reason = sensorFailureReason(sensor.reason),
          at = iso(this.now());
        if (reason === "rpc_error")
          console.error("sensor_unexpected", { component: "climate", reason });
        this.repo.job(id(), "sensor_failure:" + slot, "diagnostic", {
          code: "sensor_fetch_failed",
          reason,
          at,
        });
        const failure = (r.sensorFailure ??= {
          since: this.now(),
          count: 0,
          reason,
        });
        failure.reason = reason;
        failure.count++;
        r.events.temperatureSince = null;
        r.events.temperatureSide = null;
      }
      if (
        weather.status === "fulfilled" &&
        weather.value &&
        canonical(claim.location) ===
          canonical(this.repo.settings().values.weatherLocation)
      ) {
        const w = weather.value as DTO.Weather;
        this.repo.put("weather", id(), w.fetchedAt, w);
        r.lastWeatherAt = w.fetchedAt;
      } else if (
        claim.weather &&
        weather.status === "fulfilled" &&
        weather.value === null
      ) {
        const jobId = id();
        if (
          this.repo.job(jobId, "weather_unconfigured", "diagnostic", {
            code: "weather_unconfigured",
          })
        )
          this.repo.setJob(jobId, "completed");
      } else if (weather.status === "rejected")
        this.repo.job(id(), "weather_failure:" + slot, "diagnostic", {
          code: "weather_fetch_failed",
          at: iso(this.now()),
        });
    });
  }
  private async evaluateDue(): Promise<void> {
    const claim = this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      if (r.inference) return null;
      if (
        grantSleep(
          r.presence,
          this.now(),
          this.repo.settings().values,
          r.control.paused,
        )
      )
        r.revision++;
      const now = this.now(),
        history = this.repo.sensorHistory(now - 120 * MINUTE, now),
        sensor = this.repo.latestSensor();
      const values = this.repo.settings().values;
      const evidence = {
        temperatureC: sensor?.temperatureC ?? null,
        band: values.comfortBands[values.season][
          sleepWindow(now, values).active ? "sleep" : "day"
        ],
        sensorAgeMs: sensor
          ? Math.max(0, now - Date.parse(sensor.fetchedAt))
          : null,
      };
      const events = detectEvents(r.events, sensor, history, now, values),
        reviewSlot = Math.floor(now / (30 * MINUTE)),
        jobs = this.repo.jobs("evaluate");
      const trend = predict(
        history,
        now,
        r.lastCommand?.dispatchedAt
          ? Date.parse(r.lastCommand.dispatchedAt)
          : null,
      );
      const model = loadThermalModel(this.repo);
      const modelStatus = canonical({
        status: model?.status ?? "learning",
        readyModes: model?.readyModes ?? [],
      });
      const bandKey = canonical({
        season: values.season,
        band: evidence.band,
        sleep: sleepWindow(now, values).active,
      });
      if (r.lastOptimizerBand !== bandKey) events.triggers.push("band_changed");
      if (r.lastOptimizerModelStatus !== modelStatus)
        events.triggers.push("model_changed");
      r.lastOptimizerBand = bandKey;
      r.lastOptimizerModelStatus = modelStatus;
      const input = this.candidateInput(r, events.dwellMinutes, trend);
      const trendCandidates = CandidateBuilder(input);
      if (
        trend.status !== "insufficient" &&
        trendCandidates.some((c) => c.action === "set") &&
        now - r.events.lastTrendEvent >= 20 * MINUTE
      ) {
        events.triggers.push("trend");
        r.events.lastTrendEvent = now;
      }
      if (reviewSlot > r.lastReviewSlot) {
        events.triggers.push("periodic_review");
        r.lastReviewSlot = reviewSlot;
      }
      if (jobs.length) events.triggers.push("manual_evaluation");
      const suppression = trendCandidates[0]!.suppression;
      const suppressionKey = canonical(suppression ?? null);
      const suppressionChanged =
        suppressionKey !== (r.lastCandidateSuppression ?? "null");
      if (suppressionChanged) events.triggers.push("suppression_changed");
      r.lastCandidateSuppression = suppressionKey;
      if (
        events.triggers.some((t) =>
          [
            "trend",
            "periodic_review",
            "band_changed",
            "model_changed",
            "manual_evaluation",
          ].includes(t),
        )
      )
        r.optimizerAiPending = true;
      if (!events.triggers.length && !r.optimizerAiPending) return null;
      for (const job of jobs) this.repo.setJob(job.id, "completed");
      const recent =
        r.lastDecisionAt &&
        now - Date.parse(r.lastDecisionAt) < 10 * MINUTE &&
        r.lastDecisionRevision === r.revision;
      const permitted =
        permission(r.presence, now).allowed &&
        !r.control.paused &&
        r.control.mode !== "monitor";
      // A new observed comfort need must not wait for a preceding hold decision.
      // CandidateBuilder still enforces all command intervals and limits.
      const blockedByRecent =
        recent && !comfortRequired(trendCandidates) && !suppressionChanged;
      const skipState = canonical({
        control: r.control,
        allowed: permission(r.presence, now).allowed,
        presence: r.presence.state.observedState,
        season: values.season,
        band: evidence.band,
        side: r.events.temperatureSide,
        sensorUsable: input.sensorUsable,
        capability: this.capability(),
        commandGeneration: r.commandGeneration,
        suppression,
      });
      if (blockedByRecent || !permitted) {
        const gate = r.control.paused
          ? "paused"
          : r.control.mode === "monitor"
            ? "monitor"
            : !permitted
              ? "permission"
              : "cooldown";
        const reasons = {
          paused: "一時停止中のため見送りました。",
          monitor: "観測のみのため見送りました。",
          permission: "在宅を確認できないため見送りました。",
          cooldown: "前回の判断から10分以内のため見送りました。",
        };
        const state = canonical({ skipState, gate, action: "hold" });
        if (gate !== "cooldown" && r.lastNoAiSkip !== state) {
          const comparison: PolicyComparison = {
            ruleCandidateId: "hold",
            chosenCandidateId: "hold",
            policy: this.optimizerMode(),
            modelStatus: model?.status ?? "learning",
          };
          this.repo.decision(
            {
              decisionId: id(),
              at: iso(now),
              provider: "rules",
              reasonCode: "insufficient_data",
              reasonJa: suppression
                ? suppressionReasonTemplate(suppression)
                : reasons[gate],
              action: "hold",
              controlRevision: r.revision,
              ...evidence,
              gate,
              executable: false,
            },
            { triggers: events.triggers, comparison },
            null,
            "skipped",
            {},
          );
          recordDecision(this.repo, { now, comparison, aiUsed: false });
        }
        if (gate !== "cooldown") r.lastNoAiSkip = state;
        this.repo.job(
          id(),
          "review:" + reviewSlot + ":" + r.revision,
          "review",
          {
            status: recent ? "coalesced" : "skipped",
            triggers: events.triggers,
            reason: gate,
          },
        );
        return null;
      }
      const mode = this.optimizerMode();
      const optional = !rulesOnly(trendCandidates);
      // Keep pending triggers until the next AI slot; required comfort control bypasses this throttle.
      if (
        optional &&
        mode === "ai" &&
        (!r.optimizerAiPending ||
          (r.lastAiAt !== undefined && now - r.lastAiAt < 20 * MINUTE))
      )
        return null;
      let aiAllowed =
        mode === "ai" &&
        optional &&
        !!r.optimizerAiPending &&
        r.daily.decisionCycles < 100;
      const candidates = trendCandidates;
      const estimated = input.uncertain ? null : input.lastCommand;
      const fallback = rulePolicy(candidates, {
        season: values.season,
        band: evidence.band,
        temperatureC: sensor?.temperatureC ?? null,
        estimatedOn:
          estimated?.result === "api_accepted" &&
          estimated.desiredState.power === "on" &&
          estimated.desiredState.mode === values.season,
        trend,
      });
      let context: OptimizerContext | null = null;
      if (aiAllowed) {
        try {
          context = buildOptimizerContext({
            now,
            settings: values,
            sensor: input.sensorUsable ? sensor : null,
            history: history.map((s) => ({
              at: s.fetchedAt,
              temperatureC: s.temperatureC,
            })),
            slopeCPerMinute:
              trend.status === "insufficient" ? null : trend.slopeCPerMinute,
            weather: this.freshWeather(),
            lastCommand: estimated,
            acConfidence: input.uncertain ? "uncertain" : "likely",
            commandsLastHour: this.repo.commandsSince(now - 60 * MINUTE),
            model,
            candidates,
          });
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== "optimizer_context_too_large"
          )
            throw error;
          aiAllowed = false;
          this.repo.job(
            id(),
            "optimizer_context_failure:" + Math.floor(now / MINUTE),
            "diagnostic",
            { code: "optimizer_context_too_large" },
          );
        }
      }
      if (aiAllowed) {
        r.daily.decisionCycles++;
        r.lastAiAt = now;
      }
      r.optimizerAiPending = false;
      const lease = {
        ownerRunId: id(),
        expiresAt: now + 90000,
        fencingGeneration: ++r.inferenceGeneration,
      };
      r.inference = lease;
      return {
        lease,
        context,
        candidates,
        fallback,
        revision: r.revision,
        comparison: {
          ruleCandidateId: fallback.candidateId,
          chosenCandidateId: fallback.candidateId,
          policy: mode,
          modelStatus: model?.status ?? "learning",
        } satisfies PolicyComparison,
        triggers: events.triggers,
        version: this.repo.settings().version,
        sensor,
        aiAllowed,
        evidence,
        dwell: events.dwellMinutes,
        skipState,
      };
    });
    if (!claim) return;
    const provider = new ProviderChain(
      this.env,
      claim.aiAllowed
        ? this.accounting()
        : { reserve: () => false, success: () => {}, failure: () => {} },
      this.ports.clock,
    );
    let decision: Decision = claim.fallback;
    if (claim.aiAllowed && claim.context) {
      try {
        decision = await deadline(40000, (signal) =>
          provider.decide(claim.context!, signal, () => claim.fallback),
        );
      } catch {
        decision = claim.fallback;
        provider.provider = "rules";
        provider.model = null;
      }
    }
    const command = this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      const owns =
        r.inference?.fencingGeneration === claim.lease.fencingGeneration &&
        r.inference.ownerRunId === claim.lease.ownerRunId;
      const leaseValid = owns && r.inference!.expiresAt > this.now();
      if (owns) r.inference = null;
      const sensor = this.repo.latestSensor(),
        history = this.repo.sensorHistory(this.now() - 30 * MINUTE, this.now()),
        trend = predict(
          history,
          this.now(),
          r.lastCommand?.dispatchedAt
            ? Date.parse(r.lastCommand.dispatchedAt)
            : null,
        );
      const input = this.candidateInput(r, claim.dwell, trend);
      const candidates = CandidateBuilder(input);
      const selected = claim.candidates.find(
        (c) => c.id === decision.candidateId,
      )!;
      const stillCandidate =
        selected &&
        candidates.some(
          (c) =>
            c.id === selected.id &&
            canonical(c.desired) === canonical(selected.desired) &&
            c.suppression?.reason === selected.suppression?.reason,
        );
      const valid =
        leaseValid &&
        r.revision === claim.revision &&
        this.repo.settings().version === claim.version &&
        (selected.action === "hold" ||
          (sensor &&
            claim.sensor &&
            Math.abs(sensor.temperatureC - claim.sensor.temperatureC) <= 1)) &&
        stillCandidate;
      const gate = !valid
        ? "cancelled"
        : r.control.mode !== "auto"
          ? "shadow"
          : !r.control.actuationArmed || this.env.ACTUATION_MODE !== "live"
            ? "disarmed"
            : r.activeCommandId
              ? "busy"
              : "validated";
      const decisionId = id();
      const noAiSkip =
        !provider.attempted &&
        (gate !== "validated" || selected.action === "hold");
      const state = canonical({
        skipState: claim.skipState,
        gate,
        action: valid ? selected.action : "hold",
      });
      if (!noAiSkip || r.lastNoAiSkip !== state) {
        const comparison = {
          ...claim.comparison,
          chosenCandidateId: valid ? selected.id : "hold",
        };
        this.repo.decision(
          {
            decisionId,
            at: iso(this.now()),
            provider: provider.provider,
            ...claim.evidence,
            gate,
            executable: gate === "validated" && selected.action !== "hold",
            reasonCode: valid ? decision.reasonCode : "insufficient_data",
            reasonJa: valid
              ? candidateReasonTemplate(selected, gate)
              : decisionReasonTemplate(
                  "insufficient_data",
                  "hold",
                  "cancelled",
                ),
            action: valid ? selected.action : "hold",
            controlRevision: r.revision,
          },
          {
            context: claim.context,
            candidates: claim.candidates,
            chosenCandidate: valid ? selected : claim.candidates[0],
            comparison,
            isSleep: input.isSleep,
            triggers: claim.triggers,
          },
          provider.model,
          valid ? "validated" : "cancelled",
          r.daily,
        );
        recordDecision(this.repo, {
          now: this.now(),
          comparison,
          aiUsed: provider.provider !== "rules",
        });
      }
      if (noAiSkip) r.lastNoAiSkip = state;
      else delete r.lastNoAiSkip;
      if (leaseValid) {
        r.lastDecisionProvider = provider.provider;
        r.lastDecisionAt = iso(this.now());
        r.lastDecisionRevision = r.revision;
      }
      if (
        gate !== "validated" ||
        selected.action === "hold" ||
        !selected.desired
      )
        return null;
      return this.reserve(
        r,
        selected.desired,
        "automatic",
        decisionId,
        "automatic:" + decisionId,
        "automatic",
        null,
        decisionId,
        input.isSleep,
      );
    });
    if (command) await this.dispatch(command);
  }
  private recordForecasts(): void {
    this.repo.atomic(() => {
      const now = this.now(),
        r = this.repo.runtime(),
        sensor = this.repo.latestSensor();
      if (!sensor || !r.sensorHealthy) return;
      const due = this.repo.storage.sql
        .exec<{ id: string; data_json: string; baseline_c: number }>(
          "SELECT id,data_json,baseline_c FROM forecasts WHERE evaluated_at IS NULL AND due_at BETWEEN ? AND ? ORDER BY due_at LIMIT 20",
          iso(now - 2 * MINUTE),
          iso(now),
        )
        .toArray();
      for (const row of due) {
        const f = JSON.parse(row.data_json) as DTO.Forecast;

        f.intervened = intervention(
          f.commandGeneration,
          r.commandGeneration,
          false,
        );
        f.evaluatedAt = iso(now);
        this.repo.storage.sql.exec(
          "UPDATE forecasts SET data_json=?,actual_c=?,evaluated_at=? WHERE id=?",
          JSON.stringify(f),
          sensor.temperatureC,
          f.evaluatedAt,
          f.id,
        );
      }
      const night = sleepWindow(now, this.repo.settings().values);
      const heuristic = predict(
        this.repo.sensorHistory(now - 30 * MINUTE, now),
        now,
        r.lastCommand?.dispatchedAt
          ? Date.parse(r.lastCommand.dispatchedAt)
          : null,
      );
      for (const horizon of [15, 30] as const) {
        const trend = heuristic;
        // Sample one issue per quarter hour for bounded daily training.
        const nightId =
          horizon === 30 && night.active && Math.floor(now / MINUTE) % 15 === 0
            ? night.nightId
            : null;
        const forecastId =
          "forecast_" + Math.floor(now / MINUTE) + "_" + horizon;
        const temperature =
          trend.prediction30C ??
          (trend.status === "insufficient"
            ? null
            : Math.max(
                -50,
                Math.min(
                  60,
                  sensor.temperatureC +
                    Math.max(-2, Math.min(2, trend.slopeCPerMinute * horizon)),
                ),
              ));
        const f: DTO.Forecast = {
          id: forecastId,
          issuedAt: iso(now),
          dueAt: iso(now + horizon * MINUTE),
          horizonMinutes: horizon,
          kind: "trend_continuation",
          status: trend.status,
          temperatureC: temperature,
          intervalC: trend.intervalC,
          commandGeneration: r.commandGeneration,
          controlRevision: r.revision,
          intervened: false,
          evaluatedAt: null,
        };
        this.repo.storage.sql.exec(
          "INSERT OR IGNORE INTO forecasts(id,at,due_at,data_json,input_snapshot,baseline_c) VALUES(?,?,?,?,?,?)",
          f.id,
          f.issuedAt,
          f.dueAt,
          JSON.stringify(f),
          JSON.stringify({
            nightId,
            sensor,
            weather: r.lastWeatherAt ? this.repo.latestWeather() : null,
            trend,
          }),
          sensor.temperatureC,
        );
      }
      if (r.lastMetricsSlot === Math.floor(now / (15 * MINUTE))) return;
      r.lastMetricsSlot = Math.floor(now / (15 * MINUTE));
      this.repo.save(r);
      // Separate intervened/unintervened metrics. Training/promotion never consumes unknown OFF labels.
      for (const horizon of [15, 30] as const)
        for (const cls of ["intervened", "unintervened"] as const) {
          const rows = this.repo.storage.sql
            .exec<{ data_json: string; actual_c: number; baseline_c: number }>(
              "SELECT data_json,actual_c,baseline_c FROM forecasts WHERE evaluated_at IS NOT NULL AND actual_c IS NOT NULL AND baseline_c IS NOT NULL AND at>=? AND json_extract(data_json,'$.horizonMinutes')=? AND json_extract(data_json,'$.intervened')=? ORDER BY at DESC LIMIT 1000",
              iso(now - 7 * 86400000),
              horizon,
              cls === "intervened" ? 1 : 0,
            )
            .toArray()
            .filter(
              (row) =>
                (JSON.parse(row.data_json) as DTO.Forecast).temperatureC !==
                null,
            );
          const errors = rows
              .map((row) =>
                Math.abs(
                  row.actual_c -
                    (JSON.parse(row.data_json) as DTO.Forecast).temperatureC!,
                ),
              )
              .sort((a, b) => a - b),
            n = rows.length;
          const metrics: DTO.ForecastMetrics = {
            horizonMinutes: horizon,
            kind: "trend_continuation",
            windowFrom: iso(now - 7 * 86400000),
            windowTo: iso(now),
            interventionClass: cls,
            sampleCount: n,
            baselineMaeC: n
              ? rows.reduce(
                  (sum, v) => sum + Math.abs(v.actual_c - v.baseline_c),
                  0,
                ) / n
              : null,
            modelMaeC: n ? errors.reduce((a, b) => a + b, 0) / n : null,
            errorP90C: n ? errors[Math.ceil(n * 0.9) - 1]! : null,
            calibrationVersion: null,
          };
          this.repo.put(
            "forecast_metrics",
            horizon + "_" + cls,
            iso(now),
            metrics,
          );
        }
    });
  }
  private insertNotification(
    episode: string,
    kind: DTO.EventsNotification["kind"],
    expiresAt: number,
    messageJa: string,
  ): string {
    const n: DTO.EventsNotification = {
      notificationId: id(),
      awayEpisodeId: kind === "away_reminder" ? episode : null,
      kind,
      status: "pending",
      messageJa,
      createdAt: iso(this.now()),
      sentAt: null,
      ackAt: null,
      expiresAt: iso(expiresAt),
    };
    this.repo.storage.sql.exec(
      "INSERT OR IGNORE INTO notifications(id,episode_id,kind,status,attempts,next_attempt_at,expires_at,generation,at,data_json,delivery_epoch) VALUES(?,?,?,'pending',0,?,?,0,?,?,NULL)",
      n.notificationId,
      episode,
      kind,
      this.now(),
      expiresAt,
      n.createdAt,
      JSON.stringify(n),
    );
    return n.notificationId;
  }
  notificationCurrent(n: DTO.EventsNotification): boolean {
    const r = this.repo.runtime();
    return (
      Date.parse(n.expiresAt) > this.now() &&
      (n.kind !== "dependency_failure" ||
        r.sensorFailure?.notificationId === n.notificationId) &&
      (n.kind !== "away_reminder" ||
        (r.presence.away?.id === n.awayEpisodeId &&
          ["away", "leaving"].includes(r.presence.state.observedState)))
    );
  }
  receipt(input: DTO.JobsReceiptRequest): DTO.JobsReceiptResponse {
    return this.repo.atomic(() => {
      this.requireEpoch(input.installEpoch);
      const row = this.repo.storage.sql
        .exec<{ delivery_epoch: string | null; data_json: string }>(
          "SELECT delivery_epoch,data_json FROM notifications WHERE id=?",
          input.notificationId,
        )
        .toArray()[0];
      if (!row) throw new ApiError(404, "not_found", "通知が見つかりません。");
      if (row.delivery_epoch !== input.installEpoch)
        denied("epoch_mismatch", "通知先の端末が一致しません。");
      const n = JSON.parse(row.data_json) as DTO.EventsNotification;
      if (!n.ackAt) {
        n.ackAt = iso(this.now());
        n.status = "acknowledged";
        this.repo.storage.sql.exec(
          "UPDATE notifications SET status='acknowledged',data_json=? WHERE id=?",
          JSON.stringify(n),
          input.notificationId,
        );
      }
      return { notificationId: input.notificationId, ackAt: n.ackAt };
    });
  }
  private async notifications(): Promise<void> {
    this.repo.mutate((r) => {
      this.reconcile(r, this.now());
      const away = r.presence.away;
      if (
        away &&
        this.now() - away.startedAt >= 60 * MINUTE &&
        this.now() - away.startedAt < 90 * MINUTE &&
        ["away", "leaving"].includes(r.presence.state.observedState) &&
        (this.repo.stateCommand()?.desiredState.power === "on" ||
          this.repo.settings().values.remindWhenUnknown)
      ) {
        const message =
          this.repo.stateCommand()?.desiredState.power === "on"
            ? "エアコンを消し忘れている可能性があります。実際の運転状態は未確認です。"
            : "外出から1時間です。空調の消し忘れをご確認ください。運転状態は不明です。";
        this.insertNotification(
          away.id,
          "away_reminder",
          away.startedAt + 90 * MINUTE,
          message,
        );
      }
      const failure = r.sensorFailure;
      if (
        failure &&
        !failure.notificationId &&
        (failure.count >= 5 ||
          (failure.count > 1 && this.now() - failure.since >= 10 * MINUTE))
      ) {
        failure.notificationId = this.insertNotification(
          "sensor_failure:" + failure.since,
          "dependency_failure",
          this.now() + 30 * MINUTE,
          sensorFailureMessage,
        );
      }
      for (const job of this.repo.jobs("notification")) {
        const expiresAt = Date.parse(job.at) + 30 * MINUTE;
        if (expiresAt <= this.now()) {
          this.repo.setJob(job.id, "failed");
          continue;
        }
        this.insertNotification(job.id, "test", expiresAt, testMessage);
        this.repo.setJob(job.id, "completed");
      }
    });
    const rows = this.repo.storage.sql
      .exec<{ id: string; generation: number }>(
        "SELECT id,generation FROM notifications WHERE status IN ('pending','sending','failed') AND next_attempt_at<=? ORDER BY at LIMIT 5",
        this.now(),
      )
      .toArray();
    for (const item of rows) {
      const claim = this.repo.atomic(() => {
        // Earlier sends may have yielded to a different tick. Recheck ownership in this transaction.
        const row = this.repo.storage.sql
          .exec<{ data_json: string; attempts: number; generation: number }>(
            "SELECT data_json,attempts,generation FROM notifications WHERE id=? AND generation=? AND status IN ('pending','sending','failed') AND next_attempt_at<=?",
            item.id,
            item.generation,
            this.now(),
          )
          .toArray()[0];
        if (!row) return null;
        const n = JSON.parse(row.data_json) as DTO.EventsNotification;
        const registration = this.repo.registration();
        if (!this.notificationCurrent(n) || row.attempts >= 5) {
          n.status = "expired";
          this.repo.storage.sql.exec(
            "UPDATE notifications SET status=?,data_json=? WHERE id=?",
            n.status,
            JSON.stringify(n),
            n.notificationId,
          );
          return null;
        }
        if (!registration?.destination) return null;
        n.status = "sending";
        const generation = row.generation + 1;
        this.repo.storage.sql
          .exec(
            "UPDATE notifications SET status='sending',attempts=attempts+1,generation=?,next_attempt_at=?,data_json=?,delivery_epoch=? WHERE id=? AND generation=? RETURNING id",
            generation,
            this.now() + MINUTE,
            JSON.stringify(n),
            registration.epoch,
            n.notificationId,
            row.generation,
          )
          .one();
        return {
          n,
          attempts: row.attempts,
          destination: registration.destination,
          epoch: registration.epoch,
          generation,
        };
      });
      if (!claim) continue;
      let outcome: "accepted" | "unregistered" | "failed" = "failed";
      try {
        if (this.notificationCurrent(claim.n))
          outcome = await deadline(11000, (s) =>
            this.ports.notifier.send(claim.destination, claim.n, s),
          );
      } catch {
        /* Notification failure does not block collection or control. */
      }
      this.repo.mutate((r) => {
        const current = this.repo.storage.sql
          .exec<{ generation: number; data_json: string }>(
            "SELECT generation,data_json FROM notifications WHERE id=?",
            claim.n.notificationId,
          )
          .one();
        if (current.generation !== claim.generation) return;
        const n = JSON.parse(current.data_json) as DTO.EventsNotification;
        if (!n.ackAt)
          n.status =
            outcome === "accepted"
              ? "accepted"
              : outcome === "unregistered"
                ? "expired"
                : "failed";
        if (outcome === "accepted") n.sentAt = iso(this.now());
        this.repo.storage.sql.exec(
          "UPDATE notifications SET status=?,data_json=?,next_attempt_at=? WHERE id=?",
          n.status,
          JSON.stringify(n),
          this.now() + Math.min(15 * MINUTE, MINUTE * 2 ** claim.attempts),
          n.notificationId,
        );
        r.pushHealth = outcome === "accepted" ? "healthy" : "unavailable";
        const registration = this.repo.registration();
        if (
          outcome === "unregistered" &&
          registration?.epoch === claim.epoch &&
          registration.destination === claim.destination
        )
          this.repo.register(registration.epoch, null);
      });
    }
  }
  series(query: DTO.SeriesQuery, requestId: string): DTO.SeriesResponse {
    const from = Date.parse(query.from),
      to = Date.parse(query.to),
      step = { "1m": MINUTE, "15m": 15 * MINUTE, "1h": 60 * MINUTE }[
        query.resolution
      ];
    if (
      !(to > from && to - from <= 7 * 86400000) ||
      from % step ||
      to % step ||
      (to - from) / step > 1000
    )
      denied("invalid_request", "期間と解像度を確認してください。", 400);
    this.repo.mutate((r) => {
      if (this.now() - r.lastSeriesAt < 1000)
        denied("rate_limited", "少し待ってから再取得してください。", 429);
      r.lastSeriesAt = this.now();
    });
    type AggregateRow = {
      bucket: number;
      min_t: number;
      max_t: number;
      avg_t: number;
      min_rh: number;
      max_rh: number;
      avg_rh: number;
      count: number;
    };
    const indoor = this.repo.storage.sql
      .exec<AggregateRow>(
        "SELECT CAST(unixepoch(at)*1000/? AS INTEGER)*? AS bucket,min(temperature_c) AS min_t,max(temperature_c) AS max_t,avg(temperature_c) AS avg_t,min(rh_pct) AS min_rh,max(rh_pct) AS max_rh,avg(rh_pct) AS avg_rh,count(*) AS count FROM measurements WHERE at>=? AND at<? GROUP BY bucket",
        step,
        step,
        iso(from),
        iso(to),
      )
      .toArray();
    const outdoor = this.repo.storage.sql
      .exec<{
        bucket: number;
        min: number;
        max: number;
        avg: number;
        count: number;
      }>(
        "SELECT CAST(unixepoch(at)*1000/? AS INTEGER)*? AS bucket,min(json_extract(data_json,'$.temperatureC')) AS min,max(json_extract(data_json,'$.temperatureC')) AS max,avg(json_extract(data_json,'$.temperatureC')) AS avg,count(*) AS count FROM weather WHERE at>=? AND at<? GROUP BY bucket",
        step,
        step,
        iso(from),
        iso(to),
      )
      .toArray();
    const empty = () => ({
        min: null,
        max: null,
        avg: null,
        count: 0,
        gap: true,
      }),
      points: DTO.SeriesBucket[] = [];
    for (let at = from; at < to; at += step) {
      const i = indoor.find((v) => Math.abs(v.bucket - at) < 1),
        o = outdoor.find((v) => Math.abs(v.bucket - at) < 1);
      points.push({
        at: iso(at),
        temperatureC: i
          ? {
              min: i.min_t,
              max: i.max_t,
              avg: i.avg_t,
              count: i.count,
              gap: i.count < step / MINUTE,
            }
          : empty(),
        relativeHumidityPct: i
          ? {
              min: i.min_rh,
              max: i.max_rh,
              avg: i.avg_rh,
              count: i.count,
              gap: i.count < step / MINUTE,
            }
          : empty(),
        outdoorTemperatureC: o
          ? { min: o.min, max: o.max, avg: o.avg, count: o.count, gap: false }
          : empty(),
      });
    }
    return { requestId, ...query, points };
  }
  private cursor(
    value: string | undefined,
    scope: string,
  ): { at: string; kind: string; id: string } | null {
    if (!value) return null;
    try {
      const x = JSON.parse(
        atob(value.replaceAll("-", "+").replaceAll("_", "/")),
      ) as Record<string, unknown>;
      if (
        x.scope !== scope ||
        typeof x.at !== "string" ||
        typeof x.kind !== "string" ||
        typeof x.id !== "string" ||
        Object.keys(x).length !== 4
      )
        throw new Error();
      return { at: x.at, kind: x.kind, id: x.id };
    } catch {
      denied("invalid_request", "ページの指定を確認してください。", 400);
    }
  }
  private nextCursor(
    row: { at: string; kind: string; id: string } | undefined,
    scope: string,
  ): string | null {
    return row
      ? btoa(JSON.stringify({ at: row.at, kind: row.kind, id: row.id, scope }))
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replace(/=+$/, "")
      : null;
  }
  events(query: DTO.EventsQuery, requestId: string): DTO.EventsResponse {
    const limit = query.limit ?? 50,
      scope = "events",
      rows = this.repo.page(
        "0000",
        "9999",
        limit + 1,
        this.cursor(query.cursor, scope),
        true,
      ),
      more = rows.length > limit;
    rows.splice(limit);
    return {
      requestId,
      items: rows.map((v) => {
        const item = {
          type: v.kind,
          data: JSON.parse(v.data_json),
        } as DTO.EventsItem;
        if (item.type === "decision") {
          const snapshot = this.repo.storage.sql
            .exec<{ input_snapshot: string }>(
              "SELECT input_snapshot FROM decisions WHERE id=?",
              item.data.decisionId,
            )
            .one();
          const candidate = (
            JSON.parse(snapshot.input_snapshot) as {
              chosenCandidate?: Candidate;
            }
          ).chosenCandidate;
          item.data.reasonJa = displayedDecisionReason(item.data, candidate);
        }
        // Older records contain diagnostic codes or the former app name.
        if (item.type === "notification") {
          if (item.data.kind === "dependency_failure")
            item.data.messageJa = sensorFailureMessage;
          if (item.data.kind === "test") item.data.messageJa = testMessage;
        }
        return item;
      }),
      nextCursor: more ? this.nextCursor(rows.at(-1), scope) : null,
    };
  }
  export(
    query: DTO.ExportQuery,
    requestId: string,
  ): { page: DTO.ExportPage; csv: string } {
    const duration = Date.parse(query.to) - Date.parse(query.from);
    if (!(duration > 0 && duration <= 90 * 86400000))
      denied("invalid_request", "期間を確認してください。", 400);
    this.repo.mutate((r) => {
      if (this.now() - r.lastExportAt < 1000)
        denied("rate_limited", "少し待ってから再取得してください。", 429);
      r.lastExportAt = this.now();
    });
    const scope = query.from + "_" + query.to,
      limit = query.limit ?? 1000,
      rows = this.repo.page(
        query.from,
        query.to,
        limit + 1,
        this.cursor(query.cursor, scope),
      ),
      more = rows.length > limit;
    rows.splice(limit);
    const models = this.repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM prediction_models ORDER BY at DESC LIMIT 8",
      )
      .toArray()
      .map((row) => JSON.parse(row.data_json) as DTO.PredictionModel);
    const page: DTO.ExportPage = {
      requestId,
      schemaVersion: 1,
      from: query.from,
      to: query.to,
      settings: this.settings(requestId),
      predictionModels: models,
      records: rows.map(
        (row) =>
          ({
            type: row.kind,
            data: JSON.parse(row.data_json),
          }) as DTO.ExportRecord,
      ),
      nextCursor: more ? this.nextCursor(rows.at(-1), scope) : null,
    };
    const quote = (v: unknown): string =>
      '"' + String(v).replaceAll('"', '""') + '"';
    const csvRows = [
      ["schemaVersion", "type", "at", "dataJson"],
      [1, "settings", iso(this.now()), JSON.stringify(page.settings)],
      ...models.map((m) => [
        1,
        "prediction_model",
        m.trainedAt,
        JSON.stringify(m),
      ]),
      ...rows.map((row) => [1, row.kind, row.at, row.data_json]),
    ];
    return {
      page,
      csv: csvRows.map((row) => row.map(quote).join(",")).join("\r\n") + "\r\n",
    };
  }
}
