import { afterEach, describe, expect, it, vi } from "vitest";
import { harness, markCurrentBand, reading, sync } from "./harness";
import { iso, MINUTE } from "../src/domain/types";
import type { CommandRecord, Weather } from "../src/generated/contracts";
import type { ThermalModel } from "../src/domain/optimizer-types";
import type { HomeService, Ports } from "../src/home/service";
import type { Repository } from "../src/home/repository";
import { createHomeApp } from "../src/http/router";
import * as V from "../src/generated/validators";
import * as thermalStore from "../src/home/thermal-store";
import * as contextBuilder from "../src/domain/decision-context";

const answer = (candidateId = "weaker") => ({
  response: JSON.stringify({
    candidateId,
    reasonCode: "energy_opportunity",
    reasonJa: "自由文は履歴に出さない。",
  }),
});
afterEach(() => vi.restoreAllMocks());
function seed(
  s: HomeService,
  p: Ports,
  c: { now: number },
  repo: Repository,
  status: ThermalModel["status"] = "ready",
  start = Date.parse("2026-12-15T01:00:00Z"),
  age = 180,
  outdoorC = 0,
  historyC = 22,
) {
  c.now = start;
  sync(s, "home", 2, c.now);
  markCurrentBand(repo, c.now);
  const holdout = {
    holdoutWindows: 20,
    mae30C: 0.1,
    mae60C: 0.15,
    p90At60C: 0.2,
    baselineMae60C: 0.4,
  };
  const model: ThermalModel = {
    version: "thermal_v1",
    trainedAt: iso(c.now),
    status,
    readyModes: status === "ready" ? ["heat"] : [],
    params: {
      leakPerMinute: 0.003,
      gainCPerMinute: 0,
      heat: { kPerMinute: 0.04, offsetC: 1 },
      cool: null,
    },
    metrics: {
      sampleHours: { off: 5, heat: 7, cool: 0 },
      ...holdout,
      holdoutWindows: 40,
      byState: {
        off: holdout,
        heat: holdout,
        cool: {
          holdoutWindows: 0,
          mae30C: null,
          mae60C: null,
          p90At60C: null,
          baselineMae60C: null,
        },
      },
    },
  };
  repo.storage.sql.exec(
    "INSERT INTO optimizer_state(id,at,data_json) VALUES(?,?,?)",
    model.version,
    model.trainedAt,
    JSON.stringify(model),
  );
  const weather: Weather = {
    fetchedAt: iso(c.now),
    sourceTime: iso(c.now),
    temperatureC: outdoorC,
    relativeHumidityPct: 50,
    source: "open_meteo_model",
    forecast: Array.from({ length: 6 }, (_, i) => ({
      at: iso(c.now + (i + 1) * 60 * MINUTE),
      temperatureC: outdoorC,
    })),
  };
  repo.put("weather", "weather", weather.fetchedAt, weather);
  p.weather.read = vi.fn(async () => weather);
  p.sensor.read = vi.fn(async () => reading(22, c.now));
  for (let i = 25; i > 0; i--) {
    const at = c.now - i * MINUTE;
    repo.sensor(Math.floor(at / MINUTE), reading(historyC, at));
  }
  const command = addCommand(repo, c.now - age * MINUTE, "initial", "on");
  repo.mutate((r) => {
    r.lastCommand = command;
    r.commandGeneration = 1;
    r.events.temperatureSide = null;
    r.events.temperatureSince = null;
    r.lastWeatherAt = weather.fetchedAt;
    r.lastThermalTrainingHour = Math.floor(c.now / (60 * MINUTE));
  });
}
function addCommand(
  repo: Repository,
  at: number,
  id: string,
  power: "on" | "off",
): CommandRecord {
  const command: CommandRecord = {
    requestId: id,
    commandId: id,
    result: "api_accepted",
    messageJa: "受付",
    source: "manual",
    desiredState: { power, mode: "heat", setpointC: 24, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(at),
    dispatchedAt: iso(at),
    completedAt: iso(at),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: 1,
  };
  repo.insertCommand(id, id, command);
  return command;
}
const decisions = (repo: Repository) =>
  repo.storage.sql
    .exec<{ data_json: string; input_snapshot: string }>(
      "SELECT data_json,input_snapshot FROM decisions ORDER BY at",
    )
    .toArray()
    .map((row) => ({
      data: JSON.parse(row.data_json),
      input: JSON.parse(row.input_snapshot),
    }));

describe("optimizer service integration with an injected clock", () => {
  it("(a) sends heating -1 C for an AI weaker choice and records only template reasons", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        const run = vi.fn(async () => answer());
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).toHaveBeenCalledTimes(1);
        expect(p.ac.send).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ power: "on", setpointC: 23 }),
          expect.any(AbortSignal),
        );
        const decision = decisions(repo)[0]!;
        expect(decision.input.comparison).toMatchObject({
          policy: "ai",
          modelStatus: "ready",
          chosenCandidateId: "weaker",
        });
        expect(decision.data.reasonJa).toBe("設定温度を23℃に下げます。");
        expect(
          s.events({}, "events").items.find((e) => e.type === "decision")?.data,
        ).toMatchObject({ reasonJa: decision.data.reasonJa });
        expect(s.optimizer("metrics").daily[0]).toMatchObject({
          observedMinutes: 1,
          irSends: 1,
          aiDecisions: 1,
        });
        await s.tick(c.now);
        expect(s.optimizer("dedup").daily[0]).toMatchObject({
          observedMinutes: 1,
          irSends: 1,
          aiDecisions: 1,
        });
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(b) falls back to rulePolicy after AI failure", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        const run = vi.fn(async () => {
          throw new Error("provider_failed");
        });
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).toHaveBeenCalledTimes(1);
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        const d = decisions(repo)[0]!;
        expect(d.data.provider).toBe("rules");
        expect(d.input.comparison.chosenCandidateId).toBe(
          d.input.comparison.ruleCandidateId,
        );
        expect(s.optimizer("metrics").daily[0]?.aiDecisions).toBe(0);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(c) never calls AI in rules mode", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        const run = vi.fn(async () => answer());
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(decisions(repo)[0]?.input.comparison.policy).toBe("rules");
      },
      { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
    ));
  it("(d) executes out-of-band need without AI", () =>
    harness(
      async (s, p, c, repo) => {
        const run = vi.fn(async () => answer("hold"));
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(p.ac.send).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ power: "on" }),
          expect.any(AbortSignal),
        );
        expect(decisions(repo)[0]?.input.comparison.chosenCandidateId).toBe(
          "on",
        );
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(e) offers no optional OFF while the thermal model is learning", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo, "learning");
        const run = vi.fn(
          async (_model, payload: { messages: { content: string }[] }) => {
            const context = JSON.parse(payload.messages[1]!.content);
            expect(
              context.candidates.map(
                (candidate: { id: string }) => candidate.id,
              ),
            ).not.toContain("off");
            return answer("hold");
          },
        );
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).toHaveBeenCalledTimes(1);
        expect(p.ac.send).not.toHaveBeenCalled();
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(f) suppresses at four total ON/OFF sends per rolling hour", () =>
    harness(
      async (s, p, c, repo) => {
        for (const [i, power] of (
          ["on", "off", "on", "off"] as const
        ).entries())
          addCommand(repo, c.now - (55 - i * 10) * MINUTE, "limit" + i, power);
        const run = vi.fn();
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(p.ac.send).not.toHaveBeenCalled();
        expect(run).not.toHaveBeenCalled();
        expect(decisions(repo)[0]?.data.reasonJa).toContain("1時間の操作上限");
        expect(
          decisions(repo)[0]?.input.chosenCandidate.suppression.resumeAt,
        ).toBe(c.now + 5 * MINUTE);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(g) continues minute control after hourly training fails", () =>
    harness(
      async (s, p, c, repo) => {
        const train = vi
          .spyOn(thermalStore, "updateThermalModel")
          .mockImplementation(() => {
            throw new Error("training_failed");
          });
        await s.tick(c.now);
        c.now += MINUTE;
        await s.tick(c.now);
        expect(train).toHaveBeenCalledTimes(1);
        expect(p.sensor.read).toHaveBeenCalledTimes(2);
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(s.optimizer("metrics").daily[0]?.observedMinutes).toBe(2);
        expect(
          repo.storage.sql
            .exec(
              "SELECT id FROM jobs WHERE json_extract(data_json,'$.code')='thermal_training_failed'",
            )
            .toArray(),
        ).toHaveLength(1);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("(h) GET /v1/optimizer returns a valid model and daily metrics", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        await s.tick(c.now);
        const response = await createHomeApp(s).fetch(
          new Request("https://home/v1/optimizer"),
        );
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(V.OptimizerResponse(body)).toBe(true);
        expect(body).toMatchObject({
          mode: "ai",
          model: { status: "ready", readyModes: ["heat"] },
        });
        const archive = s.export(
          {
            from: iso(c.now - 60 * MINUTE),
            to: iso(c.now + MINUTE),
            format: "json",
          },
          "export",
        ).page;
        expect(V.ExportPage(archive)).toBe(true);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("limits AI requests to one per sixty minutes and retains pending review triggers", () =>
    harness(async (s, p, c, repo) => {
      seed(s, p, c, repo);
      const run = vi.fn(async () => answer("hold"));
      Object.assign(s.env, { AI: { run } });
      await s.tick(c.now);
      for (let minutes = 1; minutes <= 60; minutes++) {
        c.now = Date.parse("2026-12-15T01:00:00Z") + minutes * MINUTE;
        repo.mutate((r) => {
          r.lastReviewSlot = -1;
        });
        await s.tick(c.now);
        expect(run).toHaveBeenCalledTimes(minutes === 60 ? 2 : 1);
      }
    }));
  it("falls back to rules when the complete optimizer context is too large", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        vi.spyOn(contextBuilder, "buildOptimizerContext").mockImplementation(
          () => {
            throw new Error("optimizer_context_too_large");
          },
        );
        const run = vi.fn();
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(decisions(repo)[0]?.data.provider).toBe("rules");
      },
      { ACTUATION_MODE: "live" },
    ));
  it("limits sleep optional sends to one per hour using the persisted selected basis", () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        const settings = repo.settings().values;
        settings.comfortBands.heat.sleep = settings.comfortBands.heat.day;
        repo.updateSettings(
          {
            ...settings,
            sleep: {
              start: "10:00",
              end: "18:00",
              allowPresenceExtension: false,
            },
          },
          2,
        );
        markCurrentBand(repo, c.now);
        const run = vi.fn(async () => answer());
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        c.now += 20 * MINUTE;
        await s.tick(c.now);
        expect(run).toHaveBeenCalledTimes(1);
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(s.optimizer("metrics").daily[0]?.irSendsDuringSleep).toBe(1);
      },
      { ACTUATION_MODE: "live" },
    ));
  it.each([
    ["heat", true],
    ["cool", false],
  ] as const)(
    "counts the minimum ON duration from the last power or mode change (previous %s)",
    (previousMode, off) =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        const model = thermalStore.loadThermalModel(repo)!;
        model.coast = { leakPerMinute: 0.0042, usedMinutes: 120 };
        repo.put("optimizer_state", model.version, model.trainedAt, model);
        const weather = repo.latestWeather()!;
        weather.temperatureC = 22;
        weather.forecast = weather.forecast.map((point) => ({
          ...point,
          temperatureC: 22,
        }));
        repo.put("weather", "weather", weather.fetchedAt, weather);
        const latest = addCommand(
          repo,
          c.now - 21 * MINUTE,
          "setpoint-only",
          "on",
        );
        latest.source = "automatic";
        repo.updateCommand(latest);
        repo.mutate((r) => {
          r.lastCommand = latest;
        });
        const previous = repo.storage.sql
          .exec<{ data_json: string }>(
            "SELECT data_json FROM commands WHERE id<>? ORDER BY at DESC LIMIT 1",
            latest.commandId,
          )
          .one();
        const earlier = JSON.parse(previous.data_json) as CommandRecord;
        earlier.desiredState.mode = previousMode;
        repo.updateCommand(earlier);
        const run = vi.fn(async () => answer("off"));
        Object.assign(s.env, { AI: { run } });
        await s.tick(c.now);
        if (off) expect(run).not.toHaveBeenCalled();
        expect(
          vi
            .mocked(p.ac.send)
            .mock.calls.some(([, desired]) => desired.power === "off"),
        ).toBe(off);
      },
      { ACTUATION_MODE: "live" },
    ),
  );
});

it("strengthens only after a 15-minute nonwarming window and stops at band max +1", () =>
  harness(
    async (s, p, c, repo) => {
      seed(s, p, c, repo, "learning", undefined, 90, 0, 19);
      p.sensor.read = vi.fn(async () => reading(19, c.now));
      const start = c.now;
      const sends: [number, number][] = [];
      p.ac.send = vi.fn(async (_id, desired) => {
        sends.push([(c.now - start) / MINUTE, desired.setpointC]);
        return "api_accepted" as const;
      });
      for (let m = 0; m <= 76; m++) {
        c.now = start + m * MINUTE;
        await s.tick(c.now);
      }
      expect(sends).toEqual([
        [5, 25],
        [65, 25],
      ]);
      const atBound = decisions(repo).filter(
        (d) => Date.parse(d.data.at) >= start + 35 * MINUTE,
      );
      expect(atBound.some((d) => d.input.chosenCandidate?.id === "on")).toBe(
        true,
      );
      expect(
        atBound.some((d) => Date.parse(d.data.at) > start + 65 * MINUTE),
      ).toBe(true);
      for (const d of atBound) {
        expect(d.input.chosenCandidate?.suppression?.reason).toBe(
          "no_response",
        );
        expect(d.data.reasonJa).toContain("エアコンの反応を確認できない");
      }
      expect(
        s.events({}, "events").items.find((e) => e.type === "decision")?.data,
      ).toMatchObject({
        reasonJa: expect.stringContaining("エアコンの反応を確認できない"),
      });
    },
    { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
  ));

it("keeps accepted heating after a rejected OFF and retries only after 30 minutes", () =>
  harness(
    async (s, p, c, repo) => {
      seed(s, p, c, repo);
      p.sensor.read = vi.fn(async () => reading(25, c.now));
      repo.mutate((r) => {
        r.events.temperatureSide = "high";
        r.events.temperatureSince = c.now - 5 * MINUTE;
      });
      const accepted = repo.runtime().lastCommand!;
      accepted.desiredState.setpointC = 20;
      repo.updateCommand(accepted);
      repo.mutate((r) => {
        r.lastCommand = accepted;
      });
      const start = c.now;
      const sends: number[] = [];
      p.ac.send = vi.fn(async () => {
        sends.push((c.now - start) / MINUTE);
        return sends.length === 1
          ? ("failed_definite" as const)
          : ("api_accepted" as const);
      });
      await s.tick(c.now);
      expect(s.status("status").diagnostics.lastCommandResult).toBe(
        "failed_definite",
      );
      expect(s.status("status").acKnowledge).toMatchObject({
        lastCommand: { power: "on", setpointC: 20 },
        estimatedPower: "likely_on",
        lastCommandResult: "api_accepted",
      });
      for (let m = 1; m <= 40; m++) {
        c.now = start + m * MINUTE;
        await s.tick(c.now);
      }
      expect(sends).toEqual([0, 30]);
      expect(s.status("status").acKnowledge.estimatedPower).toBe("likely_off");
    },
    { ACTUATION_MODE: "live" },
  ));

it("counts a 23:59:40 AI choice dispatched at 00:00:10 against the sleep limit", () =>
  harness(
    async (s, p, c, repo) => {
      seed(s, p, c, repo, "learning", Date.parse("2026-12-15T14:59:40Z"));
      // Keep 24 C valid and steady across midnight so the optional choice survives revalidation.
      const settings = repo.settings().values;
      settings.comfortBands.heat.sleep = settings.comfortBands.heat.day;
      repo.updateSettings(settings, 2);
      const model = thermalStore.loadThermalModel(repo)!;
      model.steadyOffsetsC = { heat: 3, cool: -1 };
      repo.put("optimizer_state", model.version, model.trainedAt, model);
      const run = vi.fn(async () => {
        c.now += 30000;
        return answer();
      });
      Object.assign(s.env, { AI: { run } });
      await s.tick(c.now);
      expect(decisions(repo)[0]?.input.isSleep).toBe(true);
      c.now += 20 * MINUTE;
      await s.tick(c.now);
      expect(run).toHaveBeenCalledTimes(1);
      expect(p.ac.send).toHaveBeenCalledTimes(1);
      expect(s.optimizer("metrics").daily[0]?.irSendsDuringSleep).toBe(1);
    },
    { ACTUATION_MODE: "live" },
  ));

it.each(["shadow", "disarmed"] as const)(
  "reports only the decision under %s",
  (gate) =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo);
        repo.mutate((r) => {
          if (gate === "shadow") r.control.mode = "shadow";
          else r.control.actuationArmed = false;
        });
        Object.assign(s.env, { AI: { run: vi.fn(async () => answer()) } });
        await s.tick(c.now);
        expect(p.ac.send).not.toHaveBeenCalled();
        const expected = {
          gate,
          reasonJa: "設定温度を23℃に下げる判断をしました。",
        };
        expect(decisions(repo)[0]?.data).toMatchObject(expected);
        expect(
          s.events({}, "events").items.find((e) => e.type === "decision")?.data,
        ).toMatchObject(expected);
      },
      { ACTUATION_MODE: "live" },
    ),
);

it.each(["outcome_unknown", "issuing", "api_accepted"] as const)(
  "reconstructs %s ON after a rejected OFF despite the old v3 OFF cache",
  (result) =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo, "learning", undefined, 120);
        const old = addCommand(repo, c.now - 100 * MINUTE, "old-off", "off");
        const on = addCommand(repo, c.now - 70 * MINUTE, "v2-on", "on");
        on.result = result;
        repo.updateCommand(on);
        const failed = addCommand(repo, c.now - 31 * MINUTE, "v2-off", "off");
        failed.result = "failed_definite";
        repo.updateCommand(failed);
        repo.mutate((r) => {
          Object.assign(r, { lastAcceptedCommand: old });
          r.lastCommand = failed;
          r.events.temperatureSide = "high";
          r.events.temperatureSince = c.now - 6 * MINUTE;
        });
        expect(s.status("status").acKnowledge.estimatedPower).toBe(
          result === "api_accepted" ? "likely_on" : "unknown",
        );
        p.sensor.read = vi.fn(async () => reading(25, c.now));
        await s.tick(c.now);
        if (result === "api_accepted") {
          expect(p.ac.send).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ power: "on", setpointC: 22 }),
            expect.any(AbortSignal),
          );
          expect(s.status("status").acKnowledge.estimatedPower).toBe(
            "likely_on",
          );
        } else {
          expect(p.ac.send).not.toHaveBeenCalled();
          expect(s.status("status").acKnowledge.estimatedPower).toBe("unknown");
        }
      },
      { ACTUATION_MODE: "live" },
    ),
);

it("records the intent even when the automatic command is rejected", () =>
  harness(
    async (s, p, c, repo) => {
      p.ac.send = vi.fn(async () => "failed_definite" as const);
      await s.tick(c.now);
      expect(s.status("status").diagnostics.lastCommandResult).toBe(
        "failed_definite",
      );
      expect(decisions(repo)[0]?.data).toMatchObject({
        gate: "validated",
        reasonJa: "暖房を22℃で入れます。",
      });
    },
    { ACTUATION_MODE: "live" },
  ));

it(
  "avoids oscillation during six hours of heating with a weaker-first AI",
  () =>
    harness(
      async (s, p, c, repo) => {
        seed(s, p, c, repo, "learning", undefined, 90, 5);
        const start = c.now;
        let t = 23,
          setpoint = 24,
          below = 0;
        const sends: number[] = [];
        const run = vi.fn(
          async (
            _model: string,
            input: { messages: { content: string }[] },
          ) => {
            const context = JSON.parse(input.messages[1]!.content);
            return answer(
              context.candidates.some((v: { id: string }) => v.id === "weaker")
                ? "weaker"
                : "hold",
            );
          },
        );
        Object.assign(s.env, { AI: { run } });
        p.sensor.read = vi.fn(async () =>
          reading(Math.round(t * 10) / 10, c.now),
        );
        p.ac.send = vi.fn(async (_id, desired) => {
          expect(desired.power).toBe("on");
          setpoint = desired.setpointC;
          sends.push(setpoint);
          return "api_accepted" as const;
        });
        for (let m = 0; m < 360; m++) {
          c.now = start + m * MINUTE;
          if (m && m % 5 === 0) sync(s, "home", 2 + m, c.now);
          await s.tick(c.now);
          t += 0.1 * Math.max(setpoint - t, 0) + 0.003 * (5 - t);
          if (t < 20) below++;
        }
        expect(run).toHaveBeenCalled();
        expect(sends).toEqual([23, 22]);
        expect(sends.length).toBeLessThanOrEqual(6);
        expect(below).toBeLessThanOrEqual(15);
      },
      { ACTUATION_MODE: "live", OPTIMIZER_MODE: "ai" },
    ),
  20000,
);

it("keeps the optimizer contract valid after a degenerate SQL fit and on reading old oversized errors", () =>
  harness((s, _p, c, repo) => {
    const now = Math.floor(c.now / (5 * MINUTE)) * 5 * MINUTE;
    const start = now - 600 * MINUTE;
    addCommand(repo, start - 60 * MINUTE, "off", "off");
    for (let i = 0; i < 120; i++) {
      const at = start + i * 5 * MINUTE;
      const t = i % 2 ? 23 : 22;
      // Small outdoor differences imply leak ~1, then the holdout departs from that relation.
      const outdoor = i < 90 ? t + (i % 2 ? -0.2 : 0.2) : 5;
      for (let j = 0; j < 5; j++) {
        const time = at + j * MINUTE;
        repo.sensor(time / MINUTE, reading(t, time));
      }
      const weather: Weather = {
        fetchedAt: iso(at),
        sourceTime: iso(at),
        temperatureC: outdoor,
        relativeHumidityPct: 50,
        source: "open_meteo_model",
        forecast: [{ at: iso(at + 60 * MINUTE), temperatureC: outdoor }],
      };
      repo.put("weather", String(at), iso(at), weather);
    }
    const model = thermalStore.updateThermalModel(repo, now);
    expect(model.status).toBe("learning");
    expect(model.metrics.holdoutWindows).toBeGreaterThan(0);
    expect(thermalStore.loadThermalModel(repo)).toEqual(model);
    expect(V.OptimizerResponse(s.optimizer("request_test"))).toBe(true);
    model.metrics.p90At60C = model.metrics.byState.off.p90At60C = 31_800_000;
    repo.storage.sql.exec(
      "UPDATE optimizer_state SET data_json=? WHERE id=?",
      JSON.stringify(model),
      model.version,
    );
    const response = s.optimizer("request_test");
    expect(response.model.metrics?.p90At60C).toBeNull();
    expect(response.model.metrics?.byState.off.p90At60C).toBeNull();
    expect(V.OptimizerResponse(response)).toBe(true);
  }));

it("can return a stronger recovery setting to steady on excess before 60 minutes", () =>
  harness(
    async (s, p, c, repo) => {
      seed(s, p, c, repo, "learning", undefined, 180, 0, 19);
      const start = c.now;
      p.sensor.read = vi.fn(async () =>
        reading(c.now - start < 16 * MINUTE ? 19 : 25, c.now),
      );
      for (let m = 0; m <= 45; m++) {
        c.now = start + m * MINUTE;
        await s.tick(c.now);
      }
      const history = decisions(repo);
      const recovery = history.find(
        (d) => d.input.chosenCandidate?.basis === "need",
      );
      const steady = history.find(
        (d) => d.input.chosenCandidate?.id === "steady",
      );
      expect(recovery?.input.chosenCandidate.id).toBe("stronger");
      expect(steady?.input.chosenCandidate).toMatchObject({
        basis: "excess",
        desired: { power: "on", setpointC: 22 },
      });
      expect(Date.parse(steady!.data.at) - Date.parse(recovery!.data.at)).toBe(
        16 * MINUTE,
      );
      expect(p.ac.send).toHaveBeenCalledTimes(2);
    },
    { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
  ));

it.each([
  "api_accepted",
  "issuing",
  "outcome_unknown",
  "failed_definite",
] as const)(
  "counts %s sleep OFF through the end of the same night, even after six hours",
  (result) =>
    harness(
      async (s, p, c, repo) => {
        seed(
          s,
          p,
          c,
          repo,
          "learning",
          Date.parse("2026-12-15T22:00:00Z"),
          180,
          21,
          21.8,
        ); // 07:00 JST
        const values = repo.settings().values;
        values.comfortBands.heat.sleep = { minC: 18, maxC: 22 };
        repo.updateSettings(values, 2);
        markCurrentBand(repo, c.now);
        const model = thermalStore.loadThermalModel(repo)!;
        model.coast = { leakPerMinute: 0.0042, usedMinutes: 120 };
        repo.put("optimizer_state", model.version, model.trainedAt, model);
        p.sensor.read = vi.fn(async () => reading(21.8, c.now));
        const previousOff = addCommand(
          repo,
          c.now - 420 * MINUTE,
          "night-off",
          "off",
        );
        previousOff.source = "automatic";
        previousOff.result = result;
        repo.updateCommand(previousOff);
        await s.tick(c.now);
        const offs = vi
          .mocked(p.ac.send)
          .mock.calls.filter(([, desired]) => desired.power === "off");
        expect(offs).toHaveLength(result === "failed_definite" ? 1 : 0);
      },
      { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
    ),
);

it("a previous night's OFF does not spend the next night's allowance", () =>
  harness(
    async (s, p, c, repo) => {
      seed(
        s,
        p,
        c,
        repo,
        "learning",
        Date.parse("2026-12-15T16:00:00Z"),
        180,
        19,
        21.8,
      );
      const values = repo.settings().values;
      values.comfortBands.heat.sleep = { minC: 18, maxC: 22 };
      repo.updateSettings(values, 2);
      const model = thermalStore.loadThermalModel(repo)!;
      model.coast = { leakPerMinute: 0.0042, usedMinutes: 120 };
      repo.put("optimizer_state", model.version, model.trainedAt, model);
      p.sensor.read = vi.fn(async () => reading(21.8, c.now));
      const off = addCommand(
        repo,
        c.now - 1440 * MINUTE,
        "previous-night-off",
        "off",
      );
      off.source = "automatic";
      repo.updateCommand(off);
      await s.tick(c.now);
      expect(
        vi
          .mocked(p.ac.send)
          .mock.calls.some(([, desired]) => desired.power === "off"),
      ).toBe(true);
    },
    { ACTUATION_MODE: "live", OPTIMIZER_MODE: "rules" },
  ));
