import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Repository } from "../src/home/repository";
import {
  aggregateDecision,
  aggregateMinute,
  aggregateSend,
  dateLocal,
  emptyDaily,
  pruneDaily,
  recentDaily,
  recordDecision,
  recordMinute,
  recordSend,
  type MinuteMetricsInput,
} from "../src/home/metrics";
import type { Env } from "../src/adapters/ports";
import * as V from "../src/generated/validators";

const NOW = Date.parse("2026-12-15T14:59:00Z");
const DAY = 86_400_000;
const minute: MinuteMetricsInput = {
  now: NOW,
  policy: "ai",
  automationPermitted: true,
  temperatureC: 19,
  band: { minC: 20, maxC: 24 },
  estimatedAc: { power: "on", mode: "heat", setpointC: 24, fan: "auto" },
  outdoorC: 6,
};

describe("daily metric aggregation", () => {
  it("integrates degree minutes, maximum deviation, estimated ON time and outdoor difference without mutating input", () => {
    const initial = emptyDaily(NOW, "ai");
    const first = aggregateMinute(initial, minute);
    const second = aggregateMinute(first, { ...minute, temperatureC: 26 });
    const third = aggregateMinute(second, { ...minute, temperatureC: 22 });
    expect(initial.observedMinutes).toBe(0);
    expect(third).toMatchObject({
      observedMinutes: 3,
      outOfBandDegreeMinutes: 3,
      maxDeviationC: 2,
      estimatedOnMinutes: 3,
    });
    expect(third.setpointOutdoorDegreeHours).toBeCloseTo(0.9);
    expect(V.OptimizerDailyControlMetrics(third)).toBe(true);
  });

  it("excludes unusable and unpermitted room readings but counts estimated manual operation", () => {
    let daily = emptyDaily(NOW, "ai");
    for (const input of [
      { ...minute, temperatureC: null },
      { ...minute, temperatureC: NaN },
      { ...minute, automationPermitted: false },
    ])
      daily = aggregateMinute(daily, input);
    expect(daily).toMatchObject({
      observedMinutes: 0,
      maxDeviationC: 0,
      outOfBandDegreeMinutes: 0,
      estimatedOnMinutes: 3,
    });
    expect(daily.setpointOutdoorDegreeHours).toBeCloseTo(0.9);
  });

  it("does not invent energy for unknown outdoor temperature or an OFF/unknown instruction", () => {
    let daily = emptyDaily(NOW, "ai");
    daily = aggregateMinute(daily, { ...minute, outdoorC: null });
    daily = aggregateMinute(daily, { ...minute, estimatedAc: null });
    daily = aggregateMinute(daily, {
      ...minute,
      estimatedAc: { ...minute.estimatedAc!, power: "off" },
    });
    expect(daily).toMatchObject({
      estimatedOnMinutes: 1,
      setpointOutdoorDegreeHours: 0,
    });
    const cool = aggregateMinute(emptyDaily(NOW, "ai"), {
      ...minute,
      estimatedAc: { power: "on", mode: "cool", setpointC: 26, fan: "auto" },
      outdoorC: 32,
    });
    expect(cool.setpointOutdoorDegreeHours).toBeCloseTo(0.1);
  });

  it("counts sends, sleep sends and manual commands and preserves mixed policies", () => {
    let daily = aggregateSend(emptyDaily(NOW, "ai"), {
      now: NOW,
      policy: "ai",
      duringSleep: true,
      manual: true,
    });
    daily = aggregateSend(daily, {
      now: NOW,
      policy: "rules",
      duringSleep: false,
      manual: false,
    });
    daily = aggregateMinute(daily, minute);
    expect(daily).toMatchObject({
      policy: "mixed",
      irSends: 2,
      irSendsDuringSleep: 1,
      manualCommands: 1,
    });
  });

  it("counts successful AI decisions and disagreements, excluding rule fallback", () => {
    const comparison = {
      ruleCandidateId: "hold",
      chosenCandidateId: "weaker",
      policy: "ai" as const,
      modelStatus: "ready" as const,
    };
    let daily = aggregateDecision(emptyDaily(NOW, "ai"), {
      now: NOW,
      comparison,
      aiUsed: true,
    });
    daily = aggregateDecision(daily, {
      now: NOW,
      comparison: { ...comparison, chosenCandidateId: "hold" },
      aiUsed: true,
    });
    daily = aggregateDecision(daily, { now: NOW, comparison, aiUsed: false });
    expect(daily).toMatchObject({ aiDecisions: 2, aiDisagreedWithRule: 1 });
  });
});

describe("daily metric persistence in SQLite", () => {
  it("separates JST midnight, reads only the requested calendar days and prunes only expired daily rows", async () => {
    await runInDurableObject(
      (env as Env).HOME.getByName(crypto.randomUUID()),
      async (_home, state) => {
        const repo = new Repository(state.storage, { now: () => NOW });
        expect(dateLocal(NOW)).toBe("2026-12-15");
        const tomorrow = NOW + 60_000;
        expect(dateLocal(tomorrow)).toBe("2026-12-16");
        recordMinute(repo, minute);
        recordSend(repo, {
          now: NOW,
          policy: "ai",
          duringSleep: true,
          manual: true,
        });
        recordDecision(repo, {
          now: NOW,
          aiUsed: true,
          comparison: {
            ruleCandidateId: "hold",
            chosenCandidateId: "off",
            policy: "ai",
            modelStatus: "ready",
          },
        });
        recordMinute(repo, { ...minute, now: tomorrow, policy: "rules" });
        expect(recentDaily(repo, 2, tomorrow).map((d) => d.dateLocal)).toEqual([
          "2026-12-16",
          "2026-12-15",
        ]);
        expect(recentDaily(repo, 1, NOW)[0]).toMatchObject({
          observedMinutes: 1,
          irSends: 1,
          irSendsDuringSleep: 1,
          manualCommands: 1,
          aiDecisions: 1,
          aiDisagreedWithRule: 1,
        });
        recordMinute(repo, { ...minute, now: tomorrow - 14 * DAY });
        expect(recentDaily(repo, 14, tomorrow)).toHaveLength(2);
        recordMinute(repo, { ...minute, now: tomorrow - 59 * DAY });
        recordMinute(repo, { ...minute, now: tomorrow - 60 * DAY });
        repo.put(
          "forecast_metrics",
          "legacy",
          new Date(tomorrow - 100 * DAY).toISOString(),
          {},
        );
        pruneDaily(repo, tomorrow);
        expect(recentDaily(repo, 60, tomorrow)).toHaveLength(4);
        expect(
          state.storage.sql
            .exec(
              "SELECT id FROM optimizer_state WHERE id=?",
              `daily:${dateLocal(tomorrow - 60 * DAY)}`,
            )
            .toArray(),
        ).toHaveLength(0);
        expect(
          state.storage.sql
            .exec("SELECT id FROM forecast_metrics WHERE id='legacy'")
            .toArray(),
        ).toHaveLength(1);
        expect(() => recentDaily(repo, 0, NOW)).toThrow(RangeError);
        expect(() => recentDaily(repo, 61, NOW)).toThrow(RangeError);
      },
    );
  });
});
