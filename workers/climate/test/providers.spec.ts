import { describe, it, expect, vi, afterEach } from "vitest";
import { ProviderChain, validateDecision } from "../src/adapters/decision";
import { deadline, DeadlineError } from "../src/adapters/io";
import { harness, sync, reading, predictiveChoice } from "./harness";
import { MINUTE, DEFAULT_SETTINGS } from "../src/domain/types";
import { insufficient } from "../src/domain/prediction";
import type { DecisionContext } from "../src/domain/types";
const answer = {
  candidateId: "set",
  reasonCode: "comfort_risk",
  reasonJa: "室温が低いため調整します。",
};
const context: DecisionContext = {
  triggers: ["periodic_review"],
  candidates: [
    { id: "hold", action: "hold", desired: null },
    {
      id: "set",
      action: "set",
      basis: "predictive",
      desired: { power: "on", mode: "heat", fan: "auto", setpointC: 22 },
    },
  ],
  temperatureC: 19,
  history: [],
  weather: null,
  forecast: insufficient(),
  permission: {
    allowed: true,
    basis: "normal",
    expiresAt: "2026-12-16T00:00:00Z",
    evidenceEventId: "e",
  },
  lastCommand: null,
  controlRevision: 1,
  settings: DEFAULT_SETTINGS,
};
afterEach(() => vi.restoreAllMocks());
const pending = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
describe("inference fencing", () => {
  it("T02 LEAVING during AI rejects unissued ON and OFF", () =>
    harness(
      async (s, p, c, repo) => {
        predictiveChoice(p, c, repo);
        const deferred = pending<unknown>(),
          run = vi.fn(() => deferred.promise);
        Object.assign(s.env, { AI: { run } });
        const tick = s.tick(c.now);
        await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
        sync(s, "leaving", 2, c.now);
        deferred.resolve({ response: JSON.stringify(answer) });
        await tick;
        expect(p.ac.send).not.toHaveBeenCalled();
        expect(repo.runtime().lastCommand).toBeNull();
      },
      { ACTUATION_MODE: "live" },
    ));
  it("T03 new healthy minute sample does not invalidate same candidate", () =>
    harness(
      async (s, p, c, repo) => {
        predictiveChoice(p, c, repo);
        const deferred = pending<unknown>(),
          run = vi.fn(() => deferred.promise);
        Object.assign(s.env, { AI: { run } });
        const revision = repo.runtime().revision,
          tick = s.tick(c.now);
        await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
        c.now += MINUTE;
        repo.sensor(Math.floor(c.now / MINUTE), reading(20.19, c.now));
        expect(repo.runtime().revision).toBe(revision);
        deferred.resolve({ response: JSON.stringify(answer) });
        await tick;
        expect(p.ac.send).toHaveBeenCalledTimes(1);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("T08 old inference generation cannot dispatch or clear current owner", () =>
    harness(
      async (s, p, c, repo) => {
        predictiveChoice(p, c, repo);
        const deferred = pending<unknown>(),
          run = vi.fn(() => deferred.promise);
        Object.assign(s.env, { AI: { run } });
        const tick = s.tick(c.now);
        await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
        repo.mutate((r) => {
          r.inference = {
            ownerRunId: "new_owner",
            fencingGeneration: ++r.inferenceGeneration,
            expiresAt: c.now + 90000,
          };
        });
        deferred.resolve({ response: JSON.stringify(answer) });
        await tick;
        expect(p.ac.send).not.toHaveBeenCalled();
        expect(repo.runtime().inference?.ownerRunId).toBe("new_owner");
      },
      { ACTUATION_MODE: "live" },
    ));
});
describe("provider validation and fallback", () => {
  for (const failure of [
    "401",
    "429",
    "timeout",
    "refusal",
    "incomplete",
  ] as const)
    it("T09 OpenAI " + failure + " falls back exactly once", () =>
      harness(async (s, p, c) => {
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockImplementation(async () => {
            if (failure === "timeout") throw new DeadlineError();
            if (failure === "401" || failure === "429")
              return new Response("{}", { status: Number(failure) });
            return Response.json(
              failure === "incomplete"
                ? { status: "incomplete", output: [] }
                : {
                    status: "completed",
                    output: [
                      {
                        type: "message",
                        content: [{ type: "refusal", refusal: "no" }],
                      },
                    ],
                  },
            );
          });
        const run = vi.fn(async () => ({ response: JSON.stringify(answer) }));
        Object.assign(s.env, { OPENAI_API_KEY: "fake-key", AI: { run } });
        const accounting = {
          reserve: vi.fn(() => true),
          success: vi.fn(),
          failure: vi.fn(),
        };
        const chain = new ProviderChain(s.env, accounting, p.clock);
        expect(
          (await chain.decide(context, new AbortController().signal))
            .candidateId,
        ).toBe("set");
        expect(chain.provider).toBe("workers_ai");
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(run).toHaveBeenCalledTimes(1);
        const body = JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string);
        expect(body.store).toBe(false);
        expect(body.reasoning.effort).toBe("low");
        expect(body.text.format.strict).toBe(true);
        expect(body.tools).toBeUndefined();
      }),
    );
  for (const response of [
    "{bad json",
    JSON.stringify({ ...answer, candidateId: "unknown" }),
    JSON.stringify({ ...answer, confidence: "high" }),
  ])
    it(
      "T10 invalid Workers AI output falls back to rules: " +
        response.slice(0, 20),
      () =>
        harness(async (s, p) => {
          Object.assign(s.env, {
            AI: { run: vi.fn(async () => ({ response })) },
          });
          const chain = new ProviderChain(
            s.env,
            { reserve: () => true, success: () => {}, failure: () => {} },
            p.clock,
          );
          expect(
            await chain.decide(context, new AbortController().signal),
          ).toMatchObject({ candidateId: "set" });
          expect(chain.provider).toBe("rules");
        }),
    );
  it("T23 daily cycles and token budget preserve rules without API attempts", () =>
    harness(
      async (s, p, c, repo) => {
        const run = vi.fn(async () => ({ response: JSON.stringify(answer) }));
        Object.assign(s.env, { AI: { run } });
        repo.mutate((r) => {
          r.daily.decisionCycles = 100;
          r.daily.inputTokens = 100000;
        });
        await s.tick(c.now);
        expect(run).not.toHaveBeenCalled();
        expect(
          repo.storage.sql
            .exec<{ provider: string }>("SELECT provider FROM decisions")
            .one().provider,
        ).toBe("rules");
        expect(p.ac.send).toHaveBeenCalledTimes(1);
      },
      { ACTUATION_MODE: "live" },
    ));
  it("T23 persistent breaker suppresses repeated auth failures until sparse probe time", () =>
    harness(async (s, p, c, repo) => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("{}", { status: 401 }));
      predictiveChoice(p, c, repo);
      Object.assign(s.env, { OPENAI_API_KEY: "fake-key" });
      await s.tick(c.now);
      c.now += 11 * MINUTE;
      repo.mutate((r) => {
        r.lastReviewSlot = -1;
      });
      await s.tick(c.now);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(repo.runtime().providers.openai.openUntil).toBeGreaterThan(c.now);
    }));
  it("T26 non-abortable binding is bounded by deadline", async () => {
    await expect(
      deadline(2, () => new Promise(() => {})),
    ).rejects.toBeInstanceOf(DeadlineError);
  });
});
it("T23 missing usage retains token reservation and stops the next AI attempt within budget", () =>
  harness(
    async (s, p, c, repo) => {
      const run = vi.fn(async () => ({ response: JSON.stringify(answer) }));
      predictiveChoice(p, c, repo);
      Object.assign(s.env, { AI: { run } });
      await s.tick(c.now);
      const charged = repo.runtime().daily.reservedTokens;
      expect(charged).toBeGreaterThan(0);
      c.now += 11 * MINUTE;
      repo.mutate((r) => {
        r.lastReviewSlot = -1;
      });
      await s.tick(c.now);
      expect(run).toHaveBeenCalledTimes(1);
      expect(repo.runtime().daily.reservedTokens).toBe(charged);
    },
    { DAILY_TOKEN_LIMIT: "10000" },
  ));
