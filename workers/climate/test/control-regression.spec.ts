import { it, expect, vi, afterEach } from "vitest";
import { harness, reading, predictiveChoice, sync } from "./harness";
import { MINUTE, iso, type CommandRecord } from "../src/domain/types";
import { ProviderChain } from "../src/adapters/decision";
import { CandidateBuilder } from "../src/domain/candidates";
import { DEFAULT_SETTINGS } from "../src/domain/types";
import { insufficient } from "../src/domain/prediction";
import { createHomeApp } from "../src/http/router";
import * as V from "../src/generated/validators";
import { buildOptimizerContext } from "../src/domain/decision-context";
import { rulePolicy } from "../src/domain/candidates";
import { usableJapaneseReason } from "../src/domain/decision-reason";

const hold = {
  candidateId: "hold",
  reasonCode: "stable",
  reasonJa: "温庡の渐度が幸安です",
} as const;
afterEach(() => vi.restoreAllMocks());

function acceptedOn(
  repo: import("../src/home/repository").Repository,
  now: number,
  mode: "heat" | "cool" = "heat",
  setpointC = mode === "heat" ? 22 : 27,
) {
  const command: CommandRecord = {
    requestId: "initial",
    commandId: "initial",
    source: "manual",
    result: "api_accepted",
    messageJa: "受付",
    desiredState: {
      power: "on",
      mode,
      setpointC,
      fan: "auto",
    },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(now - 90 * MINUTE),
    dispatchedAt: iso(now - 90 * MINUTE),
    completedAt: iso(now - 90 * MINUTE),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: 1,
  };
  repo.insertCommand("initial", "initial", command);
  repo.mutate((r) => {
    r.lastCommand = command;
    r.commandGeneration = 1;
  });
}

it("persistent daytime excess stops an accepted ON once and leaves accepted OFF alone", () =>
  harness(
    async (s, p, c, repo) => {
      c.now = Date.parse("2026-12-15T01:00:00Z");
      sync(s, "home", 2, c.now);
      const start = c.now;
      acceptedOn(repo, c.now, "heat", 20);
      repo.mutate((r) => {
        r.events.temperatureSide = "high";
        r.events.temperatureSince = start - 5 * MINUTE;
      });
      p.sensor.read = vi.fn(async () => reading(25, c.now));
      const sent: number[] = [];
      p.ac.send = vi.fn(async () => {
        sent.push((c.now - start) / MINUTE);
        return "api_accepted" as const;
      });
      for (let minute = 0; minute < 61; minute++) {
        c.now = start + minute * MINUTE;
        await s.tick(c.now);
      }
      expect(sent).toEqual([0]);
      expect(repo.commandsSince(start - 1, "on")).toBe(0);
      expect(repo.commandsSince(start - 1, "off")).toBe(1);
      expect(repo.runtime().lastCommand?.desiredState.power).toBe("off");
      expect(fetch).not.toHaveBeenCalled();
    },
    { ACTUATION_MODE: "live" },
  ));

it("accepted excess OFF permits recovery ON after observed need and then 20-minute strengthening", () =>
  harness(
    async (s, p, c, repo) => {
      c.now = Date.parse("2026-12-15T01:00:00Z");
      sync(s, "home", 2, c.now);
      const start = c.now;
      acceptedOn(repo, c.now, "heat", 20);
      repo.mutate((r) => {
        r.events.temperatureSide = "high";
        r.events.temperatureSince = start - 5 * MINUTE;
      });
      p.sensor.read = vi.fn(async () =>
        reading(c.now - start <= 30 * MINUTE ? 25 : 17.4, c.now),
      );
      const sent: Array<[number, string]> = [];
      p.ac.send = vi.fn(async (_id, desired) => {
        sent.push([(c.now - start) / MINUTE, desired.power]);
        return "api_accepted" as const;
      });
      for (let minute = 0; minute < 61; minute++) {
        c.now = start + minute * MINUTE;
        await s.tick(c.now);
      }
      expect(sent).toEqual([
        [0, "off"],
        [36, "on"],
        [56, "on"],
      ]);
      expect(repo.runtime().lastCommand?.desiredState.setpointC).toBe(23);
    },
    { ACTUATION_MODE: "live" },
  ));

it("persistent daytime need records interval and no-response transitions once with release time", () =>
  harness(
    async (s, p, c, repo) => {
      c.now = Date.parse("2026-12-15T01:00:00Z");
      sync(s, "home", 2, c.now);
      const start = c.now;
      p.sensor.read = vi.fn(async () => reading(17.4, c.now));
      for (let minute = 0; minute < 100; minute++) {
        c.now = start + minute * MINUTE;
        await s.tick(c.now);
      }
      expect(p.ac.send).toHaveBeenCalledTimes(4);
      const response = await createHomeApp(s).request("/v1/events?limit=100");
      const page = await response.json();
      expect(V.EventsResponse(page)).toBe(true);
      const decisions = s
        .events({ limit: 100 }, "suppression")
        .items.filter((e) => e.type === "decision")
        .map((e) => e.data);
      expect(
        decisions
          .filter((d) => d.action === "set")
          .sort((a, b) => a.at.localeCompare(b.at))
          .map((d) => [d.at, d.reasonCode]),
      ).toEqual([
        [iso(start), "comfort_risk"],
        [iso(start + 20 * MINUTE), "comfort_risk"],
        [iso(start + 40 * MINUTE), "comfort_risk"],
        [iso(start + 60 * MINUTE), "comfort_risk"],
      ]);
      const limited = decisions.filter((d) =>
        d.reasonJa.includes("これ以上は強めません"),
      );
      expect(limited).toHaveLength(1);
      expect(limited[0]).toMatchObject({
        action: "hold",
        reasonCode: "insufficient_data",
        gate: "validated",
        reasonJa: "エアコンの反応を確認できないため、これ以上は強めません。",
      });
      expect(
        decisions.some(
          (d) => d.reasonJa === "指示間隔のため待機中（10:20 再開）",
        ),
      ).toBe(true);
      expect(
        decisions
          .filter((d) => d.action === "hold")
          .every((d) => d.reasonCode !== "stable"),
      ).toBe(true);
      expect(decisions.every((d) => usableJapaneseReason(d.reasonJa))).toBe(
        true,
      );
    },
    { ACTUATION_MODE: "live" },
  ));

it("sensor unavailable and recovery are recorded once each even during judgment cooldown", () =>
  harness(
    async (s, p, c, repo) => {
      p.sensor.read = vi.fn(async () => {
        throw new Error("fixture sensor failure");
      });
      for (let minute = 0; minute < 3; minute++) {
        await s.tick(c.now);
        c.now += MINUTE;
      }
      let decisions = s
        .events({ limit: 100 }, "missing")
        .items.filter((e) => e.type === "decision");
      expect(decisions).toHaveLength(1);
      expect(decisions[0]!.data).toMatchObject({
        gate: "validated",
        reasonCode: "insufficient_data",
        action: "hold",
        reasonJa: "センサー利用不可のため待機中（有効な取得後に再開）",
      });
      p.sensor.read = vi.fn(async () => reading(22, c.now));
      await s.tick(c.now);
      decisions = s
        .events({ limit: 100 }, "recovered")
        .items.filter((e) => e.type === "decision");
      expect(decisions).toHaveLength(2);
      expect(decisions[0]!.data).toMatchObject({
        reasonCode: "stable",
        action: "hold",
      });
      expect(p.ac.send).not.toHaveBeenCalled();
      expect(repo.runtime().sensorHealthy).toBe(true);
    },
    { ACTUATION_MODE: "live" },
  ));

it.each([
  ["heat", 17.4, "on"],
  ["heat", 25, "off"],
  ["cool", 30, "on"],
  ["cool", 24, "off"],
] as const)(
  "observed %s discomfort at %s (%s scenario) adjusts settings without consulting AI hold",
  (season, temperature, power) =>
    harness(
      async (s, p, c, repo) => {
        // Daytime: specifically exercise the production heating band 20–24.
        c.now = Date.parse("2026-12-15T01:00:00Z");
        sync(s, "home", 2, c.now);
        repo.updateSettings({ ...repo.settings().values, season }, 2);
        repo.mutate((r) => {
          r.events.temperatureSide =
            temperature < 20 || (season === "cool" && temperature < 25)
              ? "low"
              : "high";
          r.events.temperatureSince = c.now - 5 * MINUTE;
        });
        if (power === "off") acceptedOn(repo, c.now, season);
        p.sensor.read = vi.fn(async () => reading(temperature, c.now));
        const run = vi.fn(async () => ({ response: JSON.stringify(hold) }));
        Object.assign(s.env, { OPENAI_API_KEY: "fixture-only", AI: { run } });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(repo.runtime().lastCommand?.desiredState).toMatchObject({
          power: "on",
          mode: season,
          setpointC:
            season === "heat"
              ? power === "on"
                ? 22
                : 21
              : power === "on"
                ? 26
                : 28,
        });
        expect(repo.runtime().daily).toMatchObject({
          decisionCycles: 0,
          reservedTokens: 0,
          inputTokens: 0,
          outputTokens: 0,
        });
        expect(s.events({}, "events").items).toContainEqual({
          type: "decision",
          data: expect.objectContaining({
            provider: "rules",
            reasonCode: "comfort_risk",
            action: "set",
          }),
        });
      },
      { ACTUATION_MODE: "live" },
    ),
);

it("five minute need following an initial hold runs without waiting for judgment cooldown", () =>
  harness(
    async (s, p, c, repo) => {
      repo.mutate((r) => {
        r.events.temperatureSince = null;
        r.events.temperatureSide = null;
      });
      p.sensor.read = vi.fn(async () => reading(17.4, c.now));
      await s.tick(c.now);
      expect(p.ac.send).not.toHaveBeenCalled();
      for (let i = 0; i < 5; i++) {
        c.now += MINUTE;
        await s.tick(c.now);
      }
      expect(repo.runtime().lastCommand?.desiredState).toMatchObject({
        power: "on",
        mode: "heat",
      });
      expect(p.ac.send).toHaveBeenCalledTimes(1);
    },
    { ACTUATION_MODE: "live" },
  ));

it.each(["monitor", "paused", "stable", "cooldown", "shadow", "disarmed"])(
  "unchanged non-AI %s skips do not fill event pages",
  (mode) =>
    harness(async (s, p, c, repo) => {
      p.sensor.read = vi.fn(async () =>
        reading(mode === "shadow" || mode === "disarmed" ? 19 : 22, c.now),
      );
      repo.mutate((r) => {
        if (mode === "monitor") r.control.mode = "monitor";
        if (mode === "shadow") r.control.mode = "shadow";
        if (mode === "paused") r.control.paused = true;
        if (mode === "cooldown") {
          r.lastDecisionAt = iso(c.now);
          r.lastDecisionRevision = r.revision;
        }
      });
      const run = vi.fn(async () => ({ response: JSON.stringify(hold) }));
      Object.assign(s.env, { AI: { run } });
      // Fresh minute observations keep dwell continuous while skips are repeated.
      for (let i = 0; i < 9; i++) {
        repo.mutate((r) => {
          r.lastReviewSlot = -1;
        });
        await s.tick(c.now);
        c.now += MINUTE;
      }
      expect(run).not.toHaveBeenCalled();
      expect(
        s.events({}, "events").items.filter((e) => e.type === "decision"),
      ).toHaveLength(mode === "cooldown" ? 0 : 1);
      expect(
        repo.storage.sql.exec("SELECT id FROM decisions").toArray(),
      ).toHaveLength(mode === "cooldown" ? 0 : 1);
      if (mode === "monitor") {
        repo.mutate((r) => {
          r.control.paused = true;
          r.lastReviewSlot = -1;
        });
        await s.tick(c.now);
        expect(
          s.events({}, "changed").items.filter((e) => e.type === "decision"),
        ).toHaveLength(2);
      }
    }),
);

it("hold-only provider calls reserve no tokens and make no model request", () =>
  harness(async (s, p) => {
    const run = vi.fn(async () => ({ response: JSON.stringify(hold) }));
    Object.assign(s.env, { OPENAI_API_KEY: "fixture-only", AI: { run } });
    const reserve = vi.fn(() => true);
    const chain = new ProviderChain(
      s.env,
      { reserve, success: vi.fn(), failure: vi.fn() },
      p.clock,
    );
    const context = buildOptimizerContext({
      now: p.clock.now(),
      settings: DEFAULT_SETTINGS,
      sensor: null,
      history: [],
      slopeCPerMinute: null,
      weather: null,
      lastCommand: null,
      commandsLastHour: 0,
      model: null,
      candidates: [
        { id: "hold", action: "hold", desired: null, projection: null },
      ],
    });
    expect(
      await chain.decide(context, new AbortController().signal, () => hold),
    ).toMatchObject({ candidateId: "hold" });
    expect(reserve).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  }));

it.each(["predictive"] as const)(
  "AI can still hold on optional %s choices",
  (basis) =>
    harness(async (s, p, c, repo) => {
      predictiveChoice(p, c, repo);
      const candidates = CandidateBuilder({
        projector: {
          status: "learning",
          project: () => null,
          setpointFor: () => null,
        },
        isSleep: true,
        sleepOptionalCommandsLastHour: 0,
        now: c.now,
        allowed: true,
        paused: false,
        sensor: reading(20.2, c.now),
        sensorUsable: true,
        settings: DEFAULT_SETTINGS,
        capability: { verified: true, minC: 16, maxC: 32, stepC: 1 },
        lastCommand: null,
        commandsLastHour: 0,
        dwellMinutes: 0,
        trend: {
          ...insufficient(),
          status: "heuristic",
          windowMinutes: 25,
          coverage: 1,
          slopeCPerMinute: -0.03,
          sustainedMinutes: 5,
          prediction15C: 19.7,
        },
      });
      expect(candidates.at(-1)?.basis).toBe(basis);
      const run = vi.fn(async () => ({ response: JSON.stringify(hold) }));
      Object.assign(s.env, { AI: { run } });
      const chain = new ProviderChain(
        s.env,
        { reserve: () => true, success: vi.fn(), failure: vi.fn() },
        p.clock,
      );
      const decision = await chain.decide(
        buildOptimizerContext({
          now: c.now,
          settings: DEFAULT_SETTINGS,
          sensor: reading(20.2, c.now),
          history: [],
          slopeCPerMinute: -0.03,
          weather: null,
          lastCommand: null,
          commandsLastHour: 0,
          model: null,
          candidates,
        }),
        new AbortController().signal,
        () =>
          rulePolicy(candidates, {
            season: "heat",
            band: DEFAULT_SETTINGS.comfortBands.heat.sleep,
            temperatureC: 20.2,
            estimatedOn: false,
            trend: insufficient(),
          }),
      );
      expect(decision.candidateId).toBe("hold");
      expect(run).toHaveBeenCalledTimes(1);
      expect(decision.reasonJa).toBe("現在の指示を維持します。");
    }),
);

it.each([
  "室温が下がる予測のため暖房を提案します。",
  "温庡漸度幸安",
  "English only",
  "あ\uFFFDです",
  "理由です。".repeat(40),
  "理由\nです。",
])("OpenAI free text is replaced by a template: %s", (reasonJa) =>
  harness(async (s, p, c, repo) => {
    predictiveChoice(p, c, repo);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  candidateId: "on",
                  reasonCode: "comfort_risk",
                  reasonJa,
                }),
              },
            ],
          },
        ],
      }),
    );
    Object.assign(s.env, { OPENAI_API_KEY: "fixture-only" });
    await s.tick(c.now);
    const decision = s
      .events({}, "events")
      .items.find((e) => e.type === "decision")!;
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(decision.data).toMatchObject({
      provider: "openai",
      reasonJa: "暖房を22℃で入れる判断をしました。",
    });
  }),
);

it("events translate stored Workers AI reasons without changing original data", () =>
  harness(async (s, _p, c, repo) => {
    for (const action of ["hold", "set", "off"] as const)
      repo.decision(
        {
          decisionId: action,
          at: iso(c.now),
          provider: "workers_ai",
          action,
          reasonCode: action === "off" ? "energy_opportunity" : "comfort_risk",
          reasonJa: hold.reasonJa,
          controlRevision: 1,
        },
        {},
        null,
        "validated",
        {},
      );
    const response = await createHomeApp(s).request("/v1/events?limit=2");
    const first = (await response.json()) as {
      items: unknown[];
      nextCursor: string;
    };
    const second = s.events({ cursor: first.nextCursor, limit: 2 }, "next");
    const text = JSON.stringify([...first.items, ...second.items]);
    expect(text).not.toContain(hold.reasonJa);
    expect(text).toContain("帯内に収まる見込み");
    expect(text).toContain("設定変更");
    expect(text).toContain("維持");
    expect(
      repo.storage.sql
        .exec<{ data_json: string }>("SELECT data_json FROM decisions")
        .toArray()
        .every((r) => JSON.parse(r.data_json).reasonJa === hold.reasonJa),
    ).toBe(true);
  }));
