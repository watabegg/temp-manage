import { expect, it, vi } from "vitest";
import { harness, observation, reading, sync } from "./harness";
import { Repository } from "../src/home/repository";
import { HomeService } from "../src/home/service";
import {
  recordMinute,
  recordSend,
  recordDecision,
  recentDaily,
} from "../src/home/metrics";
import { iso, MINUTE } from "../src/domain/types";
import { permission } from "../src/domain/presence";

it("does not rewrite identical runtime or execute DDL on an initialized database", () =>
  harness((s, p, c, repo) => {
    const sql = repo.storage.sql;
    const statements: {
      query: string;
      cursor: Pick<
        SqlStorageCursor<Record<string, SqlStorageValue>>,
        "rowsWritten"
      >;
    }[] = [];
    const storage = {
      sql: {
        exec: (query: string, ...args: SqlStorageValue[]) => {
          const cursor = sql.exec(query, ...args);
          statements.push({ query, cursor });
          return cursor;
        },
      },
      transactionSync: <T>(fn: () => T) => repo.storage.transactionSync(fn),
    } as DurableObjectStorage;
    const reopened = new Repository(storage, p.clock);
    expect(
      statements.every(({ query }) => !/^\s*(CREATE|ALTER|INSERT)/.test(query)),
    ).toBe(true);
    statements.length = 0;
    reopened.save(reopened.runtime());
    reopened.mutate(() => {});
    expect(
      statements.reduce((sum, { cursor }) => sum + cursor.rowsWritten, 0),
    ).toBe(0);
    expect(() =>
      reopened.mutate((r) => {
        r.revision++;
        throw new Error("rollback");
      }),
    ).toThrow("rollback");
    expect(reopened.runtime().revision).toBe(repo.runtime().revision);
  }));

it("an interrupted tick retains diagnostics, deduplicates its slot and permits the next minute after reopening", () =>
  harness(async (s, p, c, repo) => {
    const fault = vi.spyOn(repo, "sensor").mockImplementationOnce(() => {
      throw new Error("DB failure");
    });
    await s.tick(c.now);
    expect(
      repo.storage.sql.exec("SELECT id FROM jobs WHERE kind='tick'").toArray(),
    ).toEqual([]);
    expect(
      repo.jobs("diagnostic").map((row) => JSON.parse(row.data_json)),
    ).toContainEqual(expect.objectContaining({ code: "tick_failed" }));
    const reopened = new HomeService(
      new Repository(repo.storage, p.clock),
      s.env,
      p,
    );
    await reopened.tick(c.now);
    expect(p.sensor.read).toHaveBeenCalledTimes(1);
    c.now += MINUTE;
    await reopened.tick(c.now);
    expect(p.sensor.read).toHaveBeenCalledTimes(2);
    expect(repo.latestSensor()?.fetchedAt).toBe(iso(c.now));
    fault.mockRestore();
  }));

it("marks a reading unavailable only after it is older than five minutes even with fewer failures", () =>
  harness(async (s, p, c, repo) => {
    await s.tick(c.now);
    const at = c.now;
    p.sensor.read = vi.fn(async () => {
      throw new Error("sensor_upstream_unavailable");
    });
    c.now = at + 5 * MINUTE;
    await s.tick(c.now);
    expect(repo.runtime().sensorHealthy).toBe(true);
    c.now++;
    s.status("stale");
    expect(repo.runtime().sensorHealthy).toBe(false);
    expect(repo.runtime().sensorFailure?.count).toBe(1);
  }));

it("backfills aggregation boundaries missed by Cron and runs cleanup only once per six-hour slot", () =>
  harness((s, p, c, repo) => {
    const start = Math.floor(c.now / (60 * MINUTE)) * 60 * MINUTE;
    for (let i = 0; i < 60; i++)
      repo.sensor(
        Math.floor(start / MINUTE) + i,
        reading(20 + i / 60, start + i * MINUTE),
      );
    repo.maintain(start + 14 * MINUTE);
    repo.maintain(start + 61 * MINUTE);
    const quarters = repo.storage.sql
      .exec<{ bucket: number; count: number }>(
        "SELECT bucket,count FROM aggregates_15m ORDER BY bucket",
      )
      .toArray();
    expect(quarters).toEqual(
      [0, 1, 2, 3].map((i) => ({ bucket: start + i * 15 * MINUTE, count: 15 })),
    );
    expect(
      repo.storage.sql
        .exec<{ count: number }>(
          "SELECT count FROM aggregates_1h WHERE bucket=?",
          start,
        )
        .one().count,
    ).toBe(60);
    repo.saveRequest("expired", "hash", {}, iso(start - 366 * 86_400_000));
    repo.maintain(start + 62 * MINUTE);
    expect(repo.saved("expired")).not.toBeNull();
    repo.maintain(start + 6 * 60 * MINUTE + MINUTE);
    expect(repo.saved("expired")).toBeNull();
  }));

it("persists minute metrics in runtime, flushes at missed quarter-hours, decisions, sends and JST midnight", () =>
  harness((s, p, c, repo) => {
    c.now = Date.parse("2026-12-15T14:01:00Z");
    const minute = {
      now: c.now,
      policy: "rules" as const,
      automationPermitted: true,
      temperatureC: 19,
      band: { minC: 20, maxC: 24 },
      estimatedAc: null,
      outdoorC: null,
    };
    recordMinute(repo, minute);
    expect(
      repo.storage.sql
        .exec("SELECT id FROM optimizer_state WHERE id LIKE 'daily:%'")
        .toArray(),
    ).toEqual([]);
    expect(s.optimizer("pending").daily[0]?.observedMinutes).toBe(1);
    const reopened = new Repository(repo.storage, p.clock);
    expect(recentDaily(reopened, 1, c.now)[0]?.observedMinutes).toBe(1);
    recordMinute(repo, { ...minute, now: c.now + 17 * MINUTE });
    const persisted = () =>
      JSON.parse(
        repo.storage.sql
          .exec<{ data_json: string }>(
            "SELECT data_json FROM optimizer_state WHERE id='daily:2026-12-15'",
          )
          .one().data_json,
      );
    expect(persisted().observedMinutes).toBe(2);
    recordMinute(repo, { ...minute, now: c.now + 18 * MINUTE });
    expect(persisted().observedMinutes).toBe(2);
    recordDecision(repo, {
      now: c.now + 18 * MINUTE,
      aiUsed: true,
      comparison: {
        policy: "rules",
        ruleCandidateId: "hold",
        chosenCandidateId: "hold",
        modelStatus: "learning",
      },
    });
    expect(persisted()).toMatchObject({ observedMinutes: 3, aiDecisions: 1 });
    recordSend(repo, {
      now: c.now + 18 * MINUTE,
      policy: "rules",
      duringSleep: true,
      manual: false,
    });
    expect(persisted().irSends).toBe(1);
    recordMinute(repo, { ...minute, now: c.now + 19 * MINUTE });
    recordMinute(repo, { ...minute, now: Date.parse("2026-12-15T15:00:00Z") });
    expect(persisted().observedMinutes).toBe(4);
    expect(recentDaily(repo, 2, Date.parse("2026-12-15T15:00:00Z"))).toEqual([
      expect.objectContaining({ dateLocal: "2026-12-16", observedMinutes: 1 }),
      expect.objectContaining({ dateLocal: "2026-12-15", observedMinutes: 4 }),
    ]);
  }));

it("tick metrics and dispatched-send metrics survive the surrounding runtime mutation", () =>
  harness(async (s, p, c) => {
    p.sensor.read = vi.fn(async () => reading(21, c.now));
    await s.tick(c.now);
    expect(s.optimizer("tick").daily[0]?.observedMinutes).toBe(1);
    await s.manual(
      {
        installEpoch: "epoch_test",
        clientCreatedAt: iso(c.now),
        desiredState: {
          power: "off",
          mode: "heat",
          setpointC: 22,
          fan: "auto",
        },
      },
      "metrics_send",
      "send",
    );
    expect(s.optimizer("send").daily[0]).toMatchObject({
      observedMinutes: 1,
      irSends: 1,
      manualCommands: 1,
    });
  }));

it("grants sleep permission from a Doze-silenced home report after normal expiry, until wake plus one hour", () =>
  harness(async (s, p, c, repo) => {
    const settings = repo.settings().values;
    settings.sleep = {
      start: "00:00",
      end: "07:00",
      allowPresenceExtension: true,
    };
    repo.updateSettings(settings, 2);
    c.now = Date.parse("2026-12-15T12:51:00Z"); // 21:51 JST
    sync(s, "home", 2, c.now);
    c.now = Date.parse("2026-12-15T14:52:00Z");
    expect(s.status("expired").presence.observedState).toBe("unknown");
    c.now = Date.parse("2026-12-15T15:01:00Z");
    await s.tick(c.now);
    expect(s.status("sleep").automationPermission).toMatchObject({
      allowed: true,
      basis: "sleep",
      expiresAt: "2026-12-15T23:00:00.000Z",
      evidenceEventId: "event_2",
    });
    c.now = Date.parse("2026-12-15T21:30:00Z");
    expect(s.status("doze").automationPermission.basis).toBe("sleep");
    c.now = Date.parse("2026-12-15T23:00:00Z");
    expect(s.status("wake").automationPermission.allowed).toBe(false);
  }));

it.each(["old", "leaving", "away", "permissions", "pause", "pending"])(
  "does not regrant sleep permission after %s",
  (reason) =>
    harness(async (s, p, c, repo) => {
      const settings = repo.settings().values;
      settings.sleep = {
        start: "00:00",
        end: "07:00",
        allowPresenceExtension: true,
      };
      repo.updateSettings(settings, 2);
      c.now = Date.parse(
        reason === "old" ? "2026-12-15T10:59:00Z" : "2026-12-15T12:51:00Z",
      );
      sync(s, "home", 2, c.now);
      c.now += MINUTE;
      if (reason === "leaving" || reason === "away") sync(s, reason, 3, c.now);
      if (reason === "permissions" || reason === "pending")
        s.sync(
          {
            installEpoch: "epoch_test",
            snapshot: {
              observation: null,
              permissionsHealthy: reason !== "permissions",
              pendingHistoryCount: reason === "pending" ? 1 : 0,
            },
            history: [],
          },
          "health",
        );
      if (reason === "permissions") {
        c.now++;
        s.sync(
          {
            installEpoch: "epoch_test",
            snapshot: {
              observation: null,
              permissionsHealthy: true,
              pendingHistoryCount: 0,
            },
            history: [],
          },
          "permissions_restored_without_home",
        );
      }
      if (reason === "pause") {
        await s.session({
          action: "pause",
          requestId: "pause_sleep",
          clientCreatedAt: iso(c.now),
          pausedUntil: null,
        });
        c.now++;
        await s.session({
          action: "resume",
          requestId: "resume_sleep",
          clientCreatedAt: iso(c.now),
        });
      }
      c.now = Date.parse("2026-12-15T15:01:00Z");
      await s.tick(c.now);
      expect(permission(repo.runtime().presence, c.now).allowed).toBe(false);
      expect(repo.runtime().presence.sleepLease).toBeNull();
    }),
);

it("reads existing v2 data while adding optimizer storage, and preserves existing v3 metric totals", () =>
  harness((s, p, c, repo) => {
    const prior = repo.runtime();
    repo.sensor(Math.floor(c.now / MINUTE), reading(21, c.now));
    repo.storage.sql.exec("DROP TABLE optimizer_state");
    repo.storage.sql.exec("DELETE FROM schema_migrations WHERE version>=3");
    const reopened = new Repository(repo.storage, p.clock);
    expect(reopened.runtime()).toEqual(prior);
    expect(reopened.latestSensor()?.temperatureC).toBe(21);
    expect(
      reopened.storage.sql
        .exec("SELECT version FROM schema_migrations WHERE version=3")
        .toArray(),
    ).toHaveLength(1);
    const input = {
      now: c.now,
      policy: "rules" as const,
      automationPermitted: true,
      temperatureC: 21,
      band: { minC: 20, maxC: 24 },
      estimatedAc: null,
      outdoorC: null,
    };
    recordMinute(reopened, input);
    recordSend(reopened, {
      now: c.now,
      policy: "rules",
      duringSleep: false,
      manual: false,
    });
    // A pre-existing v3 database has the daily table but no metrics buffer in runtime.
    reopened.mutate((r) => {
      delete r.controlMetrics;
    });
    recordMinute(reopened, input);
    expect(recentDaily(reopened, 1, c.now)[0]).toMatchObject({
      observedMinutes: 2,
      irSends: 1,
    });
  }));

it("uses the four-hour sleep-start limit for a delayed HOME snapshot, without extending daytime permission", () =>
  harness((s, p, c, repo) => {
    const settings = repo.settings().values;
    settings.sleep = {
      start: "00:00",
      end: "07:00",
      allowPresenceExtension: true,
    };
    repo.updateSettings(settings, 2);
    c.now = Date.parse("2026-12-15T15:01:00Z");
    const result = sync(s, "home", 2, c.now, 241 * MINUTE); // exactly four hours before sleep start
    expect(result.automationPermission).toMatchObject({
      allowed: true,
      basis: "sleep",
    });
    expect(repo.runtime().presence.normalUntil).toBe(
      Date.parse("2026-12-15T13:00:00Z"),
    );
    const expiresAt = result.automationPermission.expiresAt;
    c.now += 60 * MINUTE;
    expect(
      sync(s, "home", 3, c.now, 301 * MINUTE).automationPermission,
    ).toMatchObject({ allowed: true, basis: "sleep", expiresAt });
    c.now += MINUTE;
    sync(s, "away", 4, c.now);
    c.now++;
    expect(
      sync(s, "home", 5, c.now, 302 * MINUTE + 2).automationPermission.allowed,
    ).toBe(false);
  }));

it.each(["leaving", "away", "permissions"] as const)(
  "rejects a sleep grant when a higher sequence reports %s",
  (kind) =>
    harness(async (s, p, c, repo) => {
      const settings = repo.settings().values;
      settings.sleep.allowPresenceExtension = true;
      repo.updateSettings(settings, 2);
      const home = observation("home", 2, c.now, 180 * MINUTE);
      const newer = observation(
        kind === "permissions" ? "home" : kind,
        3,
        c.now,
        190 * MINUTE,
      );
      newer.permissionsHealthy = kind !== "permissions";
      const result = s.sync(
        {
          installEpoch: "epoch_test",
          snapshot: {
            observation: home,
            permissionsHealthy: true,
            pendingHistoryCount: 2,
          },
          history: [newer],
        },
        "offline",
      );
      expect(result.automationPermission.allowed).toBe(false);
      await s.tick(c.now);
      expect(repo.runtime().presence.sleepLease).toBeNull();
    }),
);

it("adds only the state command index to v3 without changing runtime", () =>
  harness((s, p, c, repo) => {
    const prior = repo.runtime();
    repo.storage.sql.exec("DROP INDEX commands_state");
    repo.storage.sql.exec("DELETE FROM schema_migrations WHERE version=4");
    const reopened = new Repository(repo.storage, p.clock);
    expect(reopened.runtime()).toEqual(prior);
    expect(
      repo.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE name='commands_state'")
        .toArray(),
    ).toHaveLength(1);
    expect(
      repo.storage.sql
        .exec("SELECT version FROM schema_migrations WHERE version=4")
        .toArray(),
    ).toHaveLength(1);
  }));
