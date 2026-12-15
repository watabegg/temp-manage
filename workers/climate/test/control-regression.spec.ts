import { it, expect, vi, afterEach } from "vitest";
import { harness, reading, predictiveChoice, sync } from "./harness";
import { MINUTE, iso, type DecisionContext } from "../src/domain/types";
import { ProviderChain } from "../src/adapters/decision";
import { CandidateBuilder } from "../src/domain/candidates";
import { DEFAULT_SETTINGS } from "../src/domain/types";
import { insufficient } from "../src/domain/prediction";
import { createHomeApp } from "../src/http/router";

const hold = {
  candidateId: "hold",
  reasonCode: "stable",
  reasonJa: "温庡の渐度が幸安です",
};
afterEach(() => vi.restoreAllMocks());

it.each([
  ["heat", 17.4, "on"],
  ["heat", 25, "off"],
  ["cool", 30, "on"],
  ["cool", 24, "off"],
] as const)(
  "observed %s discomfort at %s executes %s without consulting AI hold",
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
        p.sensor.read = vi.fn(async () => reading(temperature, c.now));
        const run = vi.fn(async () => ({ response: JSON.stringify(hold) }));
        Object.assign(s.env, { OPENAI_API_KEY: "fixture-only", AI: { run } });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(p.ac.send).toHaveBeenCalledTimes(1);
        expect(repo.runtime().lastCommand?.desiredState).toMatchObject({
          power,
          mode: season,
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
            action: power === "on" ? "set" : "off",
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
      for (let i = 0; i < 3; i++) {
        repo.mutate((r) => {
          r.lastReviewSlot = -1;
        });
        await s.tick(c.now);
        c.now += 4 * MINUTE;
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
    const context = {
      candidates: [{ id: "hold", action: "hold", desired: null }],
    } as DecisionContext;
    expect(
      await chain.decide(context, new AbortController().signal),
    ).toMatchObject({ candidateId: "hold" });
    expect(reserve).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  }));

it.each(["predictive", "energy"] as const)(
  "AI can still hold on optional %s choices",
  (basis) =>
    harness(async (s, p, c, repo) => {
      predictiveChoice(p, c, repo);
      const candidates = CandidateBuilder({
        now: c.now,
        allowed: true,
        paused: false,
        sensor: reading(20.2, c.now),
        sensorUsable: true,
        settings: DEFAULT_SETTINGS,
        capability: { verified: true, minC: 16, maxC: 30, stepC: 1 },
        lastCommand: null,
        commandsLastHour: 0,
        dwellMinutes: 0,
        trend:
          basis === "predictive"
            ? {
                ...insufficient(),
                status: "heuristic",
                windowMinutes: 25,
                coverage: 1,
                slopeCPerMinute: -0.03,
                sustainedMinutes: 5,
                prediction15C: 19.7,
              }
            : {
                ...insufficient(),
                kind: "off_response",
                status: "calibrated",
                confirmedOff: true,
                horizonMinutes: 30,
                intervalC: { minC: 20, maxC: 23 },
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
        { candidates } as DecisionContext,
        new AbortController().signal,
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
])("OpenAI reason is bounded and minimally Japanese: %s", (reasonJa) =>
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
                  candidateId: "set",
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
      reasonJa: reasonJa.startsWith("室温")
        ? reasonJa
        : "快適な温度を保つため、エアコンの設定変更を判断しました。",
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
    expect(text).toContain("省エネ");
    expect(text).toContain("設定変更");
    expect(text).toContain("維持");
    expect(
      repo.storage.sql
        .exec<{ data_json: string }>("SELECT data_json FROM decisions")
        .toArray()
        .every((r) => JSON.parse(r.data_json).reasonJa === hold.reasonJa),
    ).toBe(true);
  }));
