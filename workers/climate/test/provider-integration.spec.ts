// Service-level regressions kept separate from the pure provider contract tests.
import { describe, it, expect, vi, afterEach } from "vitest";
import { harness, sync, reading, predictiveChoice } from "./harness";
import { MINUTE } from "../src/domain/types";
const answer = {
  candidateId: "on",
  reasonCode: "comfort_risk",
  reasonJa: "室温が低いため調整します。",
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
describe("service provider budgets", () => {
  it.each(["cycles", "tokens"])(
    "T23 daily %s limit rejects an eligible predictive choice",
    (limit) =>
      harness(
        async (s, p, c, repo) => {
          const run = vi.fn(async () => ({ response: JSON.stringify(answer) }));
          Object.assign(s.env, { AI: { run } });
          repo.mutate((r) => {
            r.lastAiAt = c.now - 60 * MINUTE;
            if (limit === "cycles") r.daily.decisionCycles = 100;
            else r.daily.inputTokens = 100000;
          });
          predictiveChoice(p, c, repo);
          await s.tick(c.now);
          expect(repo.runtime().daily).toMatchObject({
            decisionCycles: limit === "cycles" ? 100 : 1,
            workersAi: 0,
            reservedTokens: 0,
          });
          expect(run).not.toHaveBeenCalled();
          expect(
            repo.storage.sql
              .exec<{ provider: string }>("SELECT provider FROM decisions")
              .one().provider,
          ).toBe("rules");
          expect(p.ac.send).toHaveBeenCalledTimes(1);
        },
        { ACTUATION_MODE: "live" },
      ),
  );
  it("T23 persistent breaker suppresses repeated auth failures until sparse probe time", () =>
    harness(async (s, p, c, repo) => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("{}", { status: 401 }));
      predictiveChoice(p, c, repo);
      Object.assign(s.env, { OPENAI_API_KEY: "fake-key" });
      await s.tick(c.now);
      c.now += 30 * MINUTE;
      predictiveChoice(p, c, repo);
      repo.mutate((r) => {
        r.lastReviewSlot = -1;
        delete r.lastAiAt; // Isolate the provider breaker from the hourly decision throttle.
      });
      await s.tick(c.now);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(repo.runtime().providers.openai.openUntil).toBeGreaterThan(c.now);
    }));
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
      c.now += 60 * MINUTE;
      predictiveChoice(p, c, repo);
      repo.mutate((r) => {
        r.lastReviewSlot = -1;
      });
      await s.tick(c.now);
      expect(run).toHaveBeenCalledTimes(1);
      expect(repo.runtime().daily).toMatchObject({
        decisionCycles: 2,
        workersAi: 1,
        reservedTokens: charged,
      });
      expect(charged * 2).toBeGreaterThan(10000);
      // With room for the pending reservation the same predictive choice reaches AI.
      Object.assign(s.env, { DAILY_TOKEN_LIMIT: "20000" });
      c.now += 60 * MINUTE;
      sync(s, "home", 2, c.now);
      predictiveChoice(p, c, repo);
      await s.tick(c.now);
      expect(run).toHaveBeenCalledTimes(2);
    },
    { DAILY_TOKEN_LIMIT: "10000" },
  ));
