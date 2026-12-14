import { describe, it, expect, vi, afterEach } from "vitest";
import { harness, sync, observation, reading, BASE } from "./harness";
import { iso, MINUTE } from "../src/domain/types";
import { permission } from "../src/domain/presence";
import { createHomeApp } from "../src/http/router";
import * as V from "../src/generated/validators";
import { HomeService } from "../src/home/service";
import { Repository } from "../src/home/repository";
import { weatherPort, type Env } from "../src/adapters/ports";
import { DeadlineError } from "../src/adapters/io";
const on = {
  power: "on" as const,
  mode: "heat" as const,
  setpointC: 22,
  fan: "auto" as const,
};
const off = { ...on, power: "off" as const };
const pending = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
afterEach(() => vi.restoreAllMocks());
describe("persistent executor and scheduler faults", () => {
  it.each([
    [new Error("gateway_unconfigured"), "gateway_unconfigured"],
    [new Error("gateway_rejected"), "gateway_rejected"],
    [new DeadlineError(), "timeout"],
    [new Error("invalid_sensor"), "invalid_sensor"],
    [new Error("arbitrary upstream text must not be stored"), "rpc_error"],
  ])(
    "sensor failure records a safe reason in jobs and GET /v1/events: %s",
    (error, reason) =>
      harness(async (s, p, c, repo) => {
        p.sensor.read = vi.fn(async () => {
          throw error;
        });
        await s.tick(c.now);
        const job = repo
          .jobs("diagnostic")
          .map((row) => JSON.parse(row.data_json))
          .find((row) => row.code === "sensor_fetch_failed");
        expect(job.reason).toBe(reason);
        const response = await createHomeApp(s).fetch(
          new Request("https://home/v1/events"),
        );
        const events = (await response.json()) as {
          items: Array<{ data: unknown }>;
        };
        expect(V.EventsResponse(events)).toBe(true);
        expect(events.items).toContainEqual({
          type: "notification",
          data: expect.objectContaining({
            kind: "dependency_failure",
            status: "expired",
            messageJa: `sensor_fetch_failed: ${reason}`,
          }),
        });
        expect(JSON.stringify(events)).not.toContain("arbitrary upstream text");
        expect(p.notifier.send).not.toHaveBeenCalled();
      }),
  );
  it("unconfigured weather produces one completed diagnostic and no failure jobs across ticks", () =>
    harness(async (s, p, c, repo) => {
      p.weather = weatherPort({
        WEATHER_LATITUDE: "",
        WEATHER_LONGITUDE: "",
      } as Env);
      for (let i = 0; i < 3; i++) {
        await s.tick(c.now);
        c.now += MINUTE;
      }
      const diagnostics = repo.storage.sql
        .exec<{ data_json: string; status: string }>(
          "SELECT data_json,status FROM jobs WHERE kind='diagnostic'",
        )
        .toArray();
      expect(diagnostics).toEqual([
        {
          data_json: JSON.stringify({ code: "weather_unconfigured" }),
          status: "completed",
        },
      ]);
      expect(p.sensor.read).toHaveBeenCalledTimes(3);
      expect(repo.latestSensor()).not.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    }));
  it("T04 T05 Cron duplicate and threshold/review coalesce into one decision", () =>
    harness(async (s, p, c, repo) => {
      await s.tick(c.now);
      await s.tick(c.now);
      expect(p.sensor.read).toHaveBeenCalledTimes(1);
      const rows = repo.storage.sql
        .exec<{ input_snapshot: string }>(
          "SELECT input_snapshot FROM decisions",
        )
        .toArray();
      expect(rows).toHaveLength(1);
      expect(JSON.parse(rows[0]!.input_snapshot).triggers).toEqual(
        expect.arrayContaining(["periodic_review", "temperature_dwell"]),
      );
      expect(p.ac.send).not.toHaveBeenCalled();
    }));
  it("T03 sensor collection does not change control revision", () =>
    harness(async (s, p, c, repo) => {
      const revision = repo.runtime().revision;
      await s.tick(c.now);
      expect(repo.runtime().revision).toBe(revision);
      expect(repo.latestSensor()?.measuredAt).toBeNull();
    }));
  it("T07 T20 T27 accepted replay precedes intent expiry; changed payload is 409", () =>
    harness(async (s, p, c) => {
      const body = {
        installEpoch: "epoch_test",
        clientCreatedAt: iso(c.now),
        desiredState: off,
      };
      const first = await s.manual(body, "key_replay", "r");
      c.now += 2 * MINUTE;
      expect(await s.manual(body, "key_replay", "r2")).toEqual(first);
      expect(p.ac.send).toHaveBeenCalledTimes(1);
      await expect(
        s.manual({ ...body, desiredState: on }, "key_replay", "r3"),
      ).rejects.toMatchObject({ code: "idempotency_conflict" });
      await expect(s.manual(body, "new_old_key", "r4")).rejects.toMatchObject({
        code: "intent_expired",
      });
      expect(p.ac.send).toHaveBeenCalledTimes(1);
    }));
  it("T25 common reservation returns busy without accepting second request", () =>
    harness(async (s, p, c, repo) => {
      const deferred = pending<"api_accepted">();
      p.ac.send = vi.fn(() => deferred.promise);
      const body = {
        installEpoch: "epoch_test",
        clientCreatedAt: iso(c.now),
        desiredState: on,
      };
      const first = s.manual(body, "first", "r");
      await vi.waitFor(() => expect(p.ac.send).toHaveBeenCalledTimes(1));
      await expect(
        s.manual({ ...body, desiredState: off }, "second", "r2"),
      ).rejects.toMatchObject({ code: "command_busy" });
      expect(repo.saved("epoch_test:commands:second")).toBeNull();
      await s.session({
        requestId: "pause",
        action: "pause",
        pausedUntil: null,
        clientCreatedAt: iso(c.now),
      });
      expect(repo.runtime().control.paused).toBe(true);
      deferred.resolve("api_accepted");
      await first;
      expect(p.ac.send).toHaveBeenCalledTimes(1);
    }));
  it("T07 T08 T25 recovery fences late ON completion from newer OFF summary", () =>
    harness(async (s, p, c, repo) => {
      const deferred = pending<"api_accepted">();
      let count = 0;
      p.ac.send = vi.fn(() =>
        ++count === 1
          ? deferred.promise
          : Promise.resolve("api_accepted" as const),
      );
      const first = s.manual(
        {
          installEpoch: "epoch_test",
          clientCreatedAt: iso(c.now),
          desiredState: on,
        },
        "old",
        "r",
      );
      await vi.waitFor(() => expect(p.ac.send).toHaveBeenCalledTimes(1));
      c.now += 16000;
      s.status("status");
      const oldId = repo.runtime().lastCommand!.commandId;
      expect(s.getCommand(oldId).result).toBe("outcome_unknown");
      const second = await s.manual(
        {
          installEpoch: "epoch_test",
          clientCreatedAt: iso(c.now),
          desiredState: off,
        },
        "new",
        "r2",
      );
      deferred.resolve("api_accepted");
      expect((await first).result).toBe("outcome_unknown");
      expect(repo.runtime().lastCommand?.commandId).toBe(second.commandId);
      expect(repo.runtime().lastCommand?.desiredState.power).toBe("off");
    }));
  it("T11 fetch failure preserves old reading but blocks control", () =>
    harness(async (s, p, c, repo) => {
      await s.tick(c.now);
      const original = repo.latestSensor();
      c.now += MINUTE;
      p.sensor.read = vi.fn(async () => {
        throw new Error("offline");
      });
      await s.tick(c.now);
      expect(repo.latestSensor()).toEqual(original);
      expect(repo.runtime().sensorHealthy).toBe(false);
      expect(repo.latestSensor()?.temperatureC).toBe(19);
    }));
  it("T19 competing settings updates use expectedVersion, ACK is replayable after expiry", () =>
    harness(async (s, p, c) => {
      const settings = s.settings("get"),
        request = {
          requestId: "setting_1",
          clientCreatedAt: iso(c.now),
          expectedVersion: settings.version,
          settings: settings.settings,
        };
      const first = await s.updateSettings(request);
      await expect(
        s.updateSettings({ ...request, requestId: "setting_2" }),
      ).rejects.toMatchObject({ code: "version_conflict" });
      c.now += MINUTE;
      expect(await s.updateSettings(request)).toEqual(first);
    }));
  it("T24 shadow, monitor, pause and staging never auto-dispatch", () =>
    harness(async (s, p, c, repo) => {
      for (const mode of ["shadow", "monitor", "auto"] as const) {
        repo.mutate((r) => {
          r.control.mode = mode;
          r.control.paused = mode === "auto";
          r.lastDecisionAt = null;
          r.lastReviewSlot = -1;
        });
        c.now += MINUTE;
        await s.tick(c.now);
      }
      expect(p.ac.send).not.toHaveBeenCalled();
    }));
  it("T28 core DB reservation failure sends no command", () =>
    harness(async (s, p, c, repo) => {
      vi.spyOn(repo, "insertCommand").mockImplementation(() => {
        throw new Error("storage full");
      });
      await expect(
        s.manual(
          {
            installEpoch: "epoch_test",
            clientCreatedAt: iso(c.now),
            desiredState: off,
          },
          "key",
          "r",
        ),
      ).rejects.toThrow("storage full");
      expect(p.ac.send).not.toHaveBeenCalled();
      expect(repo.runtime().activeCommandId).toBeNull();
    }));
  it("T28 notification and retention errors do not cancel indoor collection", () =>
    harness(async (s, p, c, repo) => {
      p.notifier.send = vi.fn(async () => {
        throw new Error("FCM unavailable");
      });
      vi.spyOn(repo, "maintain").mockImplementation(() => {
        throw new Error("cleanup failed");
      });
      await s.enqueue("notification", { requestId: "notify" });
      await s.tick(c.now);
      expect(repo.latestSensor()?.temperatureC).toBe(19);
      expect(
        repo.storage.sql
          .exec<{ count: number }>("SELECT count(*) AS count FROM decisions")
          .one().count,
      ).toBe(1);
    }));
  it("T22 migrations are repeatable and export JSON/CSV preserve contract DTOs without targets", () =>
    harness(async (s, p, c, repo) => {
      await s.tick(c.now);
      new Repository(repo.storage, p.clock);
      const query = {
        from: iso(BASE - MINUTE),
        to: iso(c.now + MINUTE),
        format: "json" as const,
      };
      const archive = s.export(query, "export");
      expect(V.ExportPage(archive.page)).toBe(true);
      expect(archive.csv).toContain('"schemaVersion","type","at","dataJson"');
      expect(archive.csv).not.toContain("fid_test");
      expect(archive.csv).not.toContain("APP_TOKEN");
    }));
  it("T30 session ACK replay is stable and expired resume cannot change pause", () =>
    harness(async (s, p, c, repo) => {
      const request = {
        requestId: "pause",
        clientCreatedAt: iso(c.now),
        action: "pause" as const,
        pausedUntil: null,
      };
      const ack = await s.session(request);
      c.now += MINUTE;
      expect(await s.session(request)).toEqual(ack);
      await expect(
        s.session({
          requestId: "stale_resume",
          clientCreatedAt: request.clientCreatedAt,
          action: "resume",
        }),
      ).rejects.toMatchObject({ code: "intent_expired" });
      expect(repo.runtime().control.paused).toBe(true);
    }));
  it("T26 collection lease discards a late result from an expired owner", () =>
    harness(async (s, p, c, repo) => {
      const deferred = pending<ReturnType<typeof reading>>();
      p.sensor.read = vi.fn(() => deferred.promise);
      const first = s.tick(c.now);
      await vi.waitFor(() => expect(p.sensor.read).toHaveBeenCalled());
      c.now += MINUTE;
      p.sensor.read = vi.fn(async () => reading(23, c.now));
      await s.tick(c.now);
      deferred.resolve(reading(19, BASE));
      await first;
      expect(repo.latestSensor()?.temperatureC).toBe(23);
      expect(
        repo.storage.sql
          .exec<{ count: number }>("SELECT count(*) AS count FROM measurements")
          .one().count,
      ).toBe(1);
    }));
});
describe("presence, sleep and notifications", () => {
  it("T13 latest snapshot applies once, old histories cannot replay HOME", () =>
    harness((s, p, c, repo) => {
      sync(s, "away", 3, c.now);
      const result = s.sync(
        {
          installEpoch: "epoch_test",
          snapshot: {
            observation: observation("home", 2, c.now),
            permissionsHealthy: true,
            pendingHistoryCount: 1,
          },
          history: [observation("home", 1, c.now)],
        },
        "sync",
      );
      expect(result.appliedSnapshotEventId).toBeNull();
      expect(result.automationPermission.allowed).toBe(false);
      s.register(
        { installEpoch: "epoch_new", notificationDestination: null },
        "register",
      );
      expect(() => sync(s, "home", 5, c.now)).toThrow("端末を再登録");
      expect(repo.runtime().presence.state.observedState).toBe("unknown");
    }));
  it("T14 old HOME with a future device wall-clock cannot extend server permission", () =>
    harness((s, p, c, repo) => {
      const e = observation("home", 2, c.now, 121 * MINUTE);
      e.observedAt = "2099-01-01T00:00:00Z";
      s.sync(
        {
          installEpoch: "epoch_test",
          snapshot: {
            observation: e,
            permissionsHealthy: true,
            pendingHistoryCount: 0,
          },
          history: [],
        },
        "r",
      );
      expect(permission(repo.runtime().presence, c.now).allowed).toBe(false);
    }));
  it("T15 T29 00:03 catch-up has fixed wake+60 deadline; away revokes and new episode can renew", () =>
    harness((s, p, c, repo) => {
      const values = repo.settings().values;
      values.sleep.allowPresenceExtension = true;
      repo.updateSettings(values, 2);
      c.now++;
      sync(s, "home", 2, c.now);
      const first = repo.runtime().presence.sleepLease!;
      expect(first.expiresAt).toBe(Date.parse("2026-12-15T00:00:00Z"));
      c.now += MINUTE;
      sync(s, "home", 3, c.now);
      expect(repo.runtime().presence.sleepLease?.expiresAt).toBe(
        first.expiresAt,
      );
      sync(s, "away", 4, c.now);
      expect(repo.runtime().presence.sleepLease).toBeNull();
      c.now++;
      sync(s, "home", 5, c.now);
      expect(repo.runtime().presence.sleepLease?.expiresAt).toBe(
        first.expiresAt,
      );
    }));
  it("T15 heartbeat and explicit permission loss revoke without creating HOME evidence", () =>
    harness((s, p, c, repo) => {
      const prior = repo.runtime().presence.state.lastPresenceEvidenceAt;
      c.now += 3 * 60 * MINUTE;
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
        "heartbeat",
      );
      expect(repo.runtime().presence.state.lastPresenceEvidenceAt).toBe(prior);
      expect(s.status("s").automationPermission.allowed).toBe(false);
      s.sync(
        {
          installEpoch: "epoch_test",
          snapshot: {
            observation: null,
            permissionsHealthy: false,
            pendingHistoryCount: 0,
          },
          history: [],
        },
        "bad_permissions",
      );
      expect(repo.runtime().presence.state.observedState).toBe("unknown");
    }));
  it("T16 return just before 60min prevents reminder", () =>
    harness(async (s, p, c) => {
      sync(s, "leaving", 2, c.now);
      c.now += 59 * MINUTE;
      sync(s, "home", 3, c.now);
      c.now += MINUTE;
      await s.tick(c.now);
      expect(p.notifier.send).not.toHaveBeenCalled();
    }));
  it("T17 away episode is notified once, unregistered target is removed", () =>
    harness(async (s, p, c, repo) => {
      p.notifier.send = vi.fn(async () => "unregistered" as const);
      sync(s, "leaving", 2, c.now);
      c.now += 60 * MINUTE;
      await s.tick(c.now);
      c.now += MINUTE;
      await s.tick(c.now);
      expect(p.notifier.send).toHaveBeenCalledTimes(1);
      expect(repo.registration()?.destination).toBeNull();
      expect(p.ac.send).not.toHaveBeenCalled();
    }));
  it("T29 pause persists after returning home and resume needs newer evidence", () =>
    harness(async (s, p, c, repo) => {
      await s.session({
        requestId: "p",
        clientCreatedAt: iso(c.now),
        action: "pause",
        pausedUntil: null,
      });
      c.now++;
      sync(s, "away", 2, c.now);
      c.now++;
      sync(s, "home", 3, c.now);
      expect(repo.runtime().control.paused).toBe(true);
    }));
});
it("F16 forecast created before a command is evaluated as intervened, never in the uncontaminated MAE", () =>
  harness(async (s, p, c, repo) => {
    // Independent expected counts: one non-null 15-minute prediction, one intervened evaluation, zero uncontaminated samples.
    for (let i = 0; i <= 25; i++) {
      const at = c.now - (25 - i) * MINUTE;
      repo.sensor(Math.floor(at / MINUTE), reading(20.5 - i * 0.02, at));
    }
    repo.mutate((r) => {
      r.sensorHealthy = true;
    });
    await s.tick(c.now);
    await s.manual(
      {
        installEpoch: "epoch_test",
        clientCreatedAt: iso(c.now),
        desiredState: off,
      },
      "intervention",
      "r",
    );
    c.now += 15 * MINUTE;
    await s.tick(c.now);
    const rows = repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM forecasts WHERE evaluated_at IS NOT NULL",
      )
      .toArray();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.data_json)).toMatchObject({
      intervened: true,
      horizonMinutes: 15,
    });
    const clean = repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM forecast_metrics WHERE id='15_unintervened'",
      )
      .one();
    expect(JSON.parse(clean.data_json).sampleCount).toBe(0);
    const mixed = repo.storage.sql
      .exec<{ data_json: string }>(
        "SELECT data_json FROM forecast_metrics WHERE id='15_intervened'",
      )
      .one();
    expect(JSON.parse(mixed.data_json).sampleCount).toBe(1);
  }));
it("T15 the same night/episode cannot extend a 12-hour grant by repeated catch-up", () =>
  harness((s, p, c, repo) => {
    const settings = repo.settings().values;
    settings.sleep = {
      start: "00:00",
      end: "23:00",
      allowPresenceExtension: true,
    };
    repo.updateSettings(settings, 2);
    c.now++;
    sync(s, "home", 2, c.now);
    const first = repo.runtime().presence.sleepLease!.expiresAt;
    // A fresh HOME after 12 hours grants normal presence only; the original nightly cap remains fixed.
    c.now += 12 * 60 * MINUTE + 1;
    sync(s, "home", 3, c.now);
    expect(repo.runtime().presence.sleepLease?.expiresAt ?? first).toBe(first);
    expect(s.status("s").automationPermission.basis).toBe("normal");
  }));

it("T22 exact UTC boundaries and equivalent second/millisecond timestamps retain observations", () =>
  harness((s, p, c, repo) => {
    const at = Math.floor(c.now / MINUTE) * MINUTE;
    repo.sensor(Math.floor(at / MINUTE), reading(21, at));
    const series = s.series(
      {
        from: iso(at).replace(".000Z", "Z"),
        to: iso(at + MINUTE).replace(".000Z", "Z"),
        resolution: "1m",
      },
      "s",
    );
    expect(series.points[0]?.temperatureC).toEqual({
      min: 21,
      max: 21,
      avg: 21,
      count: 1,
      gap: false,
    });
    const archive = s.export(
      {
        from: iso(at).replace(".000Z", "Z"),
        to: iso(at + MINUTE).replace(".000Z", "Z"),
        format: "json",
      },
      "e",
    );
    expect(
      archive.page.records.filter((record) => record.type === "sensor"),
    ).toHaveLength(1);
  }));
it("T04 T17 recovery fails stale tick leases and expires old diagnostic notifications", () =>
  harness(async (s, p, c, repo) => {
    repo.job("stale_tick", "tick_old", "tick", {});
    repo.setJob("stale_tick", "running", c.now + 1000);
    await s.enqueue("notification", { requestId: "stale_notification" });
    c.now += 31 * MINUTE;
    await s.tick(c.now);
    expect(
      repo.storage.sql
        .exec<{ status: string }>(
          "SELECT status FROM jobs WHERE id='stale_tick'",
        )
        .one().status,
    ).toBe("failed");
    expect(p.notifier.send).not.toHaveBeenCalled();
    expect(repo.latestSensor()).not.toBeNull();
  }));
it("T15 T30 pause revokes permission while keeping a fresh HOME observation distinct", () =>
  harness(async (s, p, c) => {
    await s.session({
      requestId: "separate_permission",
      clientCreatedAt: iso(c.now),
      action: "pause",
      pausedUntil: null,
    });
    const status = s.status("status");
    expect(status.presence.observedState).toBe("home");
    expect(status.automationPermission.allowed).toBe(false);
    expect(status.control.paused).toBe(true);
  }));
