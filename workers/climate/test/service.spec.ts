import { describe, it, expect, vi, afterEach } from "vitest";
import {
  harness,
  sync,
  observation,
  reading,
  BASE,
  predictiveChoice,
} from "./harness";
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
    "sensor failure records a safe reason only in diagnostic jobs: %s",
    (error, reason) =>
      harness(async (s, p, c, repo) => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        p.sensor.read = vi.fn(async () => {
          throw error;
        });
        await s.tick(c.now);
        const job = repo
          .jobs("diagnostic")
          .map((row) => JSON.parse(row.data_json))
          .find((row) => row.code === "sensor_fetch_failed");
        expect(job.reason).toBe(reason);
        const status = await createHomeApp(s).request("/v1/status");
        expect(status.headers.get("X-Sensor-Failure")).toBe(reason);
        expect(log).toHaveBeenCalledTimes(reason === "rpc_error" ? 1 : 0);
        expect(JSON.stringify(log.mock.calls)).not.toContain(
          "arbitrary upstream",
        );
        const response = await createHomeApp(s).fetch(
          new Request("https://home/v1/events"),
        );
        const events = (await response.json()) as {
          items: Array<{ data: unknown }>;
        };
        expect(V.EventsResponse(events)).toBe(true);
        expect(events.items).not.toContainEqual(
          expect.objectContaining({ type: "notification" }),
        );
        expect(JSON.stringify(events)).not.toContain("arbitrary upstream text");
        expect(p.notifier.send).not.toHaveBeenCalled();
      }),
  );
  it("notifies once per outage and cancels retries on recovery", () =>
    harness(async (s, p, c) => {
      const read = p.sensor.read;
      const fail = vi.fn(async () => {
        throw new DeadlineError();
      });
      const tick = async () => {
        await s.tick(c.now);
        c.now += MINUTE;
      };
      p.sensor.read = fail;
      p.notifier.send = vi.fn(async () => {
        throw new Error("offline");
      });
      for (let i = 0; i < 4; i++) await tick();
      expect(
        s.events({}, "events").items.filter((x) => x.type === "notification"),
      ).toHaveLength(0);
      await tick();
      const first = vi.mocked(p.notifier.send).mock.calls[0]![1];
      expect(first).toMatchObject({
        kind: "dependency_failure",
        messageJa: "温湿度計に接続できません",
      });
      p.sensor.read = read;
      await tick();
      expect(s.notificationCurrent(first)).toBe(false);
      const status = await createHomeApp(s).request("/v1/status");
      expect(status.headers.has("X-Sensor-Failure")).toBe(false);
      p.sensor.read = fail;
      await tick();
      expect(p.notifier.send).toHaveBeenCalledTimes(1);
      c.now += 9 * MINUTE;
      p.notifier.send = vi.fn(async () => "accepted" as const);
      await tick();
      expect(p.notifier.send).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 5; i++) await tick();
      expect(p.notifier.send).toHaveBeenCalledTimes(1);
      expect(
        s.events({}, "events").items.filter((x) => x.type === "notification"),
      ).toHaveLength(2);
    }));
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
  it.each([16, 31, 32])("accepts whole AC setpoints at %i°C", (setpointC) =>
    harness(async (s, p, c) => {
      const desiredState = { ...off, setpointC };
      expect(V.DesiredAcState(desiredState)).toBe(true);
      const ack = await s.manual(
        { installEpoch: "epoch_test", clientCreatedAt: iso(c.now), desiredState },
        "key_setpoint",
        "r",
      );
      expect(ack.result).toBe("api_accepted");
    }),
  );
  it.each([15, 22.5, 33])("rejects invalid AC setpoint %s°C", (setpointC) => {
    expect(V.DesiredAcState({ ...on, setpointC })).toBe(false);
  });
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
  it("offline HOME between two exits cannot restore permission after AWAY", () =>
    harness((s, p, c, repo) => {
      c.now += 700_000;
      const result = s.sync(
        {
          installEpoch: "epoch_test",
          snapshot: {
            observation: observation("home", 5, c.now, 20_000),
            permissionsHealthy: true,
            pendingHistoryCount: 4,
          },
          history: [
            observation("leaving", 2, c.now, 600_000),
            observation("leaving", 3, c.now, 10_000),
            observation("away", 4, c.now, 600_000),
          ],
        },
        "sync",
      );
      expect(result.automationPermission.allowed).toBe(false);
      expect(repo.runtime().presence.state.observedState).not.toBe("home");
    }));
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

it("A-06 C-03 lost response: replay age changes but evidence and expiry stay fixed", () =>
  harness((s, p, c) => {
    const before = s.status("a");
    c.now += 1000;
    const replay = sync(s, "home", 1, c.now, 1000);
    expect(replay.recordedEventIds).toContain("event_1");
    expect(replay.presence.lastEvidence).toEqual(before.presence.lastEvidence);
    expect(replay.automationPermission).toEqual(before.automationPermission);
    expect(() => sync(s, "away", 1, c.now, 1000)).toThrow();
  }));
it("B-01 expired backlog cannot block fresh forecasts", () =>
  harness(async (s, p, c, repo) => {
    for (let i = 0; i < 12; i++) {
      await s.tick(c.now);
      c.now += MINUTE;
    }
    c.now += 120 * MINUTE;
    await s.tick(c.now);
    c.now += 15 * MINUTE;
    await s.tick(c.now);
    expect(
      repo.storage.sql
        .exec("SELECT id FROM forecasts WHERE actual_c IS NOT NULL")
        .toArray(),
    ).toHaveLength(1);
  }));
it("B-03 indexed lease recovery avoids reading completed jobs", () =>
  harness((s, p, c, repo) => {
    for (let i = 0; i < 100; i++) {
      repo.job(String(i), String(i), "tick", {});
      repo.setJob(String(i), "completed");
    }
    expect(
      repo.storage.sql.exec(
        "UPDATE jobs SET status='failed' WHERE status='running' AND lease_until>0 AND lease_until<=?",
        c.now,
      ).rowsRead,
    ).toBeLessThan(5);
  }));
it("B-04 expire saved responses while preserving recent replays", () =>
  harness((s, p, c, repo) => {
    repo.saveRequest("old", "hash", { result: "api_accepted" });
    c.now += 400 * 86400000;
    repo.saveRequest("new", "hash", { result: "api_accepted" });
    repo.maintain(c.now);
    expect(repo.saved("old")).toBeNull();
    expect(repo.saved("new")).toBeTruthy();
  }));
it("B-02 another tick finishes B while A is pending", () =>
  harness(async (s, p, c, repo) => {
    const started = pending<void>(),
      done = pending<"accepted">();
    p.notifier.send = vi
      .fn(async () => "accepted" as const)
      .mockImplementationOnce(() => {
        started.resolve();
        return done.promise;
      });
    await s.enqueue("notification", { requestId: "one" });
    c.now += 2 * MINUTE - 1000;
    await s.enqueue("notification", { requestId: "two" });
    const tick = s.tick(c.now);
    await started.promise;
    c.now += 1000;
    await s.tick(c.now);
    done.resolve("accepted");
    await tick;
    expect(p.notifier.send).toHaveBeenCalledTimes(2);
    expect(
      repo.storage.sql
        .exec(
          "SELECT id FROM notifications WHERE status='accepted' AND attempts=1",
        )
        .toArray(),
    ).toHaveLength(2);
  }));
it("QA-05 receipt is epoch bound, idempotent and visible in events", () =>
  harness(async (s, p, c) => {
    await s.enqueue("notification", { requestId: "test" });
    await s.tick(c.now);
    const { notificationId, messageJa } = vi.mocked(p.notifier.send).mock
      .calls[0]![1];
    expect(messageJa).toBe("Temp Manage のテスト通知です。");
    const post = (installEpoch = "epoch_test") =>
      createHomeApp(s).request("/v1/notifications/receipt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notificationId, installEpoch }),
      });
    expect((await post("other")).status).toBe(409);
    const ackAt = iso(c.now);
    expect(await (await post()).json()).toEqual({ notificationId, ackAt });
    c.now += MINUTE;
    expect(await (await post()).json()).toEqual({ notificationId, ackAt });
    expect(s.events({}, "events").items).toContainEqual({
      type: "notification",
      data: expect.objectContaining({
        notificationId,
        status: "acknowledged",
        ackAt,
      }),
    });
    s.register({ installEpoch: "new", notificationDestination: null }, "new");
    expect((await post("new")).status).toBe(409);
  }));
it("QA-06 only coarse location is accepted and supplied to weather, never to AI", () =>
  harness(async (s, p, c, repo) => {
    const put = (latitude: number | null) =>
      createHomeApp(s).request("/v1/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          expectedVersion: repo.settings().version,
          clientCreatedAt: iso(c.now),
          settings: {
            ...repo.settings().values,
            weatherLocation:
              latitude === null ? null : { latitude, longitude: 139.76 },
          },
        }),
      });
    expect((await put(35.681)).status).toBe(400);
    expect((await put(35.68)).status).toBe(200);
    await s.tick(c.now);
    expect(p.weather.read).toHaveBeenCalledWith(expect.anything(), {
      latitude: 35.68,
      longitude: 139.76,
    });
    expect(
      repo.storage.sql.exec("SELECT input_snapshot FROM decisions").one()
        .input_snapshot,
    ).not.toContain("weatherLocation");
    expect((await put(null)).status).toBe(200);
    c.now += MINUTE;
    await s.tick(c.now);
    expect(p.weather.read).toHaveBeenLastCalledWith(expect.anything(), null);
  }));
it("GAP-009 paused review includes evidence and gate", () =>
  harness(async (s, p, c, repo) => {
    repo.mutate((r) => {
      r.control.paused = true;
    });
    await s.tick(c.now);
    expect(s.events({}, "events").items).toContainEqual({
      type: "decision",
      data: expect.objectContaining({
        gate: "paused",
        executable: false,
        temperatureC: 19,
        sensorAgeMs: 0,
        band: { minC: 20, maxC: 23 },
      }),
    });
  }));
it("GAP-010 repeated away retains episode start", () =>
  harness((s, p, c) => {
    sync(s, "away", 2, c.now);
    const startedAt = iso(c.now);
    c.now += MINUTE;
    sync(s, "away", 3, c.now);
    expect(s.status("status").presence.awayEpisode).toEqual({
      id: "event_2",
      startedAt,
    });
  }));
it("GAP-012 latest provider", () =>
  harness(async (s, p, c) => {
    await s.tick(c.now);
    expect(s.status("status").diagnostics.lastDecisionProvider).toBe("rules");
  }));
it.each(["heat", "cool"] as const)(
  "GAP-007 persistent %s need after accepted ON strengthens once",
  (season) =>
    harness(
      async (s, p, c, repo) => {
        const cool = season === "cool";
        repo.updateSettings({ ...repo.settings().values, season }, 2);
        repo.mutate((r) => {
          r.events.temperatureSide = cool ? "high" : "low";
        });
        p.sensor.read = async () => reading(cool ? 28 : 19, c.now);
        await s.tick(c.now);
        for (let i = 0; i < 10; i++) {
          c.now += MINUTE;
          if (i === 9) await s.enqueue("evaluate", { requestId: "again" });
          await s.tick(c.now);
        }
        expect(
          vi.mocked(p.ac.send).mock.calls.map((call) => call[1].setpointC),
        ).toEqual(cool ? [27, 26] : [22, 23]);
      },
      { ACTUATION_MODE: "live" },
    ),
);
it.each([true, false])("GAP-019 real usage available=%s", (known) =>
  harness(async (s, p, c, repo) => {
    predictiveChoice(p, c, repo);
    Object.assign(s.env, {
      OPENAI_API_KEY: "fake",
      OPENAI_OUTPUT_MICRO_USD_PER_MILLION: "2000000",
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        usage: known ? { input_tokens: 10, output_tokens: 4 } : undefined,
        status: "incomplete",
      }),
    );
    await s.tick(c.now);
    const d = repo.runtime().daily;
    expect(d.costMicroUsd).toBe(known ? 18 : 0);
    if (known) expect(d.reservedCostMicroUsd).toBe(0);
    else expect(d.reservedCostMicroUsd).toBeGreaterThan(0);
    c.now += 86400000;
    s.status("next");
    expect(repo.runtime().daily.reservedCostMicroUsd).toBe(0);
  }),
);

it.each(["valid", "overlap", "poor", "intervention", "two nights"])(
  "GAP-008 30-minute temporal holdout: %s",
  (variant) =>
    harness(async (s, p, c, repo) => {
      for (let i = 0; i < 60; i++) {
        const issued =
          BASE -
          (6 - Math.floor(i / 10)) * 86400000 +
          (i % 10) * (variant === "overlap" ? 5 : 35) * MINUTE;
        const at = iso(issued),
          due = iso(issued + 30 * MINUTE),
          slope = (i % 2 ? 1 : -1) * 0.02;
        const nightId =
          variant === "two nights" ? String(i % 2) : at.slice(0, 10);
        const f = {
          id: "point_" + i,
          issuedAt: at,
          dueAt: due,
          horizonMinutes: 30,
          kind: "trend_continuation",
          status: "heuristic",
          temperatureC: 20 + slope * 30,
          intervened: variant === "intervention" && i >= 30,
          evaluatedAt: due,
        };
        repo.storage.sql.exec(
          "INSERT INTO forecasts(id,at,due_at,data_json,input_snapshot,baseline_c,actual_c,evaluated_at) VALUES(?,?,?,?,?,?,?,?)",
          f.id,
          at,
          due,
          JSON.stringify(f),
          JSON.stringify({ nightId, trend: { slopeCPerMinute: slope } }),
          20,
          variant === "poor" && i >= 30 ? 20 : 20 + slope * 20,
          due,
        );
      }
      for (let i = 25; i > 0; i--) {
        const at = c.now - i * MINUTE;
        repo.sensor(Math.floor(at / MINUTE), reading(19 + i * 0.02, at));
      }
      await s.tick(c.now);
      const models = repo.storage.sql
        .exec<{ data_json: string }>("SELECT data_json FROM prediction_models")
        .toArray();
      expect(models).toHaveLength(variant === "valid" ? 1 : 0);
      if (variant !== "valid") return;
      expect(V.PredictionModel(JSON.parse(models[0]!.data_json))).toBe(true);
      const f = JSON.parse(
        repo.storage.sql
          .exec<{ data_json: string }>(
            "SELECT data_json FROM forecasts ORDER BY due_at DESC LIMIT 1",
          )
          .one().data_json,
      );
      expect(f.status).toBe("calibrated");
      expect(f.temperatureC).toBeCloseTo(18.6);
      expect(f.intervalC).not.toBeNull();
      expect(V.Forecast(f)).toBe(true);
      expect(
        repo.storage.sql
          .exec(
            "SELECT * FROM forecast_metrics WHERE json_extract(data_json,'$.calibrationVersion') IS NOT NULL",
          )
          .toArray(),
      ).toHaveLength(1);
    }),
);

it("GAP-009 cancelled inference cannot describe a dispatched action", () =>
  harness(async (s, p, c, repo) => {
    predictiveChoice(p, c, repo);
    Object.assign(s.env, {
      AI: {
        run: async () => {
          repo.mutate((r) => {
            r.revision++;
            r.control.paused = true;
          });
          return {
            response: JSON.stringify({
              candidateId: "set",
              reasonCode: "comfort_risk",
              reasonJa: "暖房を開始します。",
            }),
          };
        },
      },
    });
    await s.tick(c.now);
    expect(s.events({}, "evt").items).toContainEqual({
      type: "decision",
      data: expect.objectContaining({
        gate: "cancelled",
        action: "hold",
        executable: false,
        reasonJa: expect.stringContaining("見送り"),
      }),
    });
    expect(p.ac.send).not.toHaveBeenCalled();
  }));
it("QA-05 receipt before send completion survives the late FCM response", () =>
  harness(async (s, p, c) => {
    await s.enqueue("notification", { requestId: "test" });
    p.notifier.send = async (_, n) => {
      s.receipt({
        installEpoch: "epoch_test",
        notificationId: n.notificationId,
      });
      return "accepted";
    };
    await s.tick(c.now);
    expect(s.events({}, "test").items).toContainEqual({
      type: "notification",
      data: expect.objectContaining({
        status: "acknowledged",
        sentAt: iso(c.now),
        ackAt: iso(c.now),
      }),
    });
  }));
it("QA-06 weather URL uses coarse settings only, null suppresses even legacy fallback", () =>
  harness(async (s, p, c) => {
    const port = weatherPort(s.env),
      signal = new AbortController().signal;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        current: {
          time: "2026-12-14T15:00",
          temperature_2m: 4,
          relative_humidity_2m: 41,
        },
        hourly: { time: ["2026-12-14T16:00"], temperature_2m: [5] },
      }),
    );
    expect(
      (await port.read(signal, { latitude: 35.68, longitude: 139.76 }))
        ?.temperatureC,
    ).toBe(4);
    const url = new URL(String(fetchSpy.mock.calls[0]![0]));
    expect(url.searchParams.get("latitude")).toBe("35.68");
    expect(url.searchParams.get("longitude")).toBe("139.76");
    Object.assign(s.env, { WEATHER_LATITUDE: "35", WEATHER_LONGITUDE: "139" });
    expect(await port.read(signal, null)).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  }));
it("B-04 saved result expires with preparation even if completion was delayed", () =>
  harness(async (s, p, c, repo) => {
    const prepared = c.now;
    p.ac.send = async () => {
      c.now += 1000;
      return "api_accepted";
    };
    const cmd = await s.manual(
      {
        installEpoch: "epoch_test",
        clientCreatedAt: iso(c.now),
        desiredState: off,
      },
      "ttl",
      "req",
    );
    repo.maintain(prepared + 365 * 86400000 + 1);
    expect(repo.command(cmd.commandId)).toBeNull();
    expect(repo.saved("epoch_test:commands:ttl")).toBeNull();
  }));
it("GAP-011 1001 records resume after throttling; GAP-013 events cursor crosses 50", () =>
  harness((s, p, c, repo) => {
    // The harness already recorded one presence event.
    for (let i = 0; i < 1000; i++)
      repo.decision(
        {
          decisionId: "d" + i,
          at: iso(c.now - i),
          provider: "rules",
          reasonCode: "stable",
          reasonJa: "維持",
          action: "hold",
          controlRevision: 1,
        },
        {},
        null,
        "validated",
        {},
      );
    const page1 = s.events({}, "e"),
      page2 = s.events({ cursor: page1.nextCursor! }, "e");
    expect(page2.items[0]?.data).toMatchObject({ decisionId: "d50" });
    const query = {
      from: iso(c.now - 2000),
      to: iso(c.now + 1),
      format: "json" as const,
    };
    const first = s.export(query, "x").page;
    expect(first.records).toHaveLength(1000);
    const next = { ...query, cursor: first.nextCursor! };
    expect(() => s.export(next, "y")).toThrow();
    c.now += 1000;
    const last = s.export(next, "z").page;
    expect(last.records).toHaveLength(1);
    expect(last.nextCursor).toBeNull();
  }));

it("GAP-019 late usage cannot consume a new UTC day's reservation", () =>
  harness(async (s, p, c, repo) => {
    predictiveChoice(p, c, repo);
    Object.assign(s.env, { OPENAI_API_KEY: "fake" });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      c.now += 86400000;
      s.status("new_day");
      repo.mutate((r) => {
        r.daily.reservedCostMicroUsd = 700;
        r.daily.reservedTokens = 700;
      });
      return Response.json({
        usage: { input_tokens: 10, output_tokens: 5 },
        status: "incomplete",
      });
    });
    await s.tick(c.now);
    expect(repo.runtime().daily).toMatchObject({
      reservedCostMicroUsd: 700,
      reservedTokens: 700,
      costMicroUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
    });
  }));
