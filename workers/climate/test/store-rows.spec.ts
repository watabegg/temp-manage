import { expect, it, vi } from "vitest";
import { harness, markCurrentBand, sync, reading } from "./harness";
import type { Repository } from "../src/home/repository";
import { iso, MINUTE } from "../src/domain/types";

function seedHistory(repo: Repository, now: number) {
  const sql = repo.storage.sql;
  const day = 1440 * MINUTE;
  // Continuous ON is the worst case for a backwards search for the last OFF.
  for (let i = 1; i <= 2000; i++) {
    const at = iso(now - Math.floor(((2000 - i) * 365 * day) / 2000));
    const id = String(i);
    repo.insertCommand(id, id, {
      commandId: id,
      requestId: id,
      source: "automatic",
      result: "api_accepted",
      messageJa: "受付",
      desiredState: { power: "on", mode: "heat", setpointC: 22, fan: "auto" },
      decisionId: id,
      intentExpiresAt: null,
      preparedAt: at,
      dispatchedAt: at,
      completedAt: at,
      errorCode: null,
      controlRevision: 1,
      commandGeneration: i,
    });
  }
  sql.exec(
    `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<20000)
    INSERT INTO decisions(id,at,data_json,input_snapshot,provider,model,usage_json,result)
    SELECT i,strftime('%Y-%m-%dT%H:%M:%fZ',(? - i * ?)/1000.0,'unixepoch'),'{}','{}','rules',NULL,'{}','validated' FROM n`,
    now,
    (365 * day) / 20000,
  );
  for (let d = 0; d < 90; d++) {
    sql.exec(
      `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1440),
      samples AS (SELECT ?-i AS slot,strftime('%Y-%m-%dT%H:%M:%fZ',(?-i*60000)/1000.0,'unixepoch') AS at FROM n)
      INSERT INTO measurements(id,minute_slot,at,data_json,temperature_c,rh_pct,quality)
      SELECT slot,slot,at,json_set(?, '$.id',CAST(slot AS TEXT),'$.fetchedAt',at),21,45,'timestamp_unknown' FROM samples`,
      Math.floor(now / MINUTE) - d * 1440,
      now - d * day,
      JSON.stringify(reading(21, now)),
    );
  }
  markCurrentBand(repo, now);
  repo.mutate((r) => {
    r.commandGeneration = 2000;
    r.lastCommand = repo.command("2000");
    r.maintenance = {
      quarter: Math.floor(now / (15 * MINUTE)) - 1,
      hour: Math.floor(now / (60 * MINUTE)) - 1,
    };
  });
}

it.each([false, true])(
  "keeps ordinary ticks within the SQLite row budget after 120 warm-up ticks (long history %s)",
  async (long) => {
    const result = await harness(
      async (s, p, c, repo) => {
        if (long) seedHistory(repo, c.now);
        const storage = repo.storage;
        const log: {
          query: string;
          cursor: Pick<
            SqlStorageCursor<Record<string, SqlStorageValue>>,
            "rowsRead" | "rowsWritten"
          >;
        }[] = [];
        const sql = {
          exec: (query: string, ...args: SqlStorageValue[]) => {
            const cursor = storage.sql.exec(query, ...args);
            log.push({ query, cursor });
            return cursor;
          },
        };
        Object.defineProperty(repo, "storage", {
          value: {
            sql,
            transactionSync: <T>(fn: () => T) => storage.transactionSync(fn),
          },
        });
        p.sensor.read = vi.fn(async () =>
          reading(21 + Math.sin(c.now / 3e6), c.now),
        );
        p.weather.read = vi.fn(async () => ({
          fetchedAt: iso(c.now),
          sourceTime: iso(c.now),
          temperatureC: 2,
          relativeHumidityPct: 80,
          forecast: [],
          source: "open_meteo_model" as const,
        }));
        const totals = { read: 0, write: 0 };
        const training = {
          read: 0,
          write: 0,
          ticks: 0,
          expiryReads: 0,
          expiryWrites: 0,
        };
        for (let i = 0; i < (long ? 181 : 180); i++) {
          c.now += MINUTE;
          // Keep normal presence valid, but measure ticks only, excluding device reports.
          if (i % 15 === 0) sync(s, "home", 10 + i, c.now);
          log.length = 0;
          await s.tick(c.now);
          if (i < 120) continue;
          const learning = log.some(({ query }) =>
            query.includes("LIMIT 20160"),
          );
          if (learning) training.ticks++;
          for (const { query, cursor } of log) {
            if (learning) {
              if (query.startsWith("DELETE FROM")) {
                training.expiryReads += cursor.rowsRead;
                training.expiryWrites += cursor.rowsWritten;
              }
              training.read += cursor.rowsRead;
              training.write += cursor.rowsWritten;
              if (long) continue;
            }
            totals.read += cursor.rowsRead;
            totals.write += cursor.rowsWritten;
          }
        }
        const average = { read: totals.read / 60, write: totals.write / 60 };
        if (long) expect(training.ticks).toBe(1);

        expect(repo.jobs("diagnostic")).toEqual([]);
        expect(p.ac.send).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(
          repo.runtime().daily.openai + repo.runtime().daily.workersAi,
        ).toBe(0);
        expect(average.write).toBeLessThanOrEqual(10);
        expect(average.read).toBeLessThanOrEqual(250);
        expect(
          storage.sql.exec("SELECT id FROM jobs WHERE kind='tick'").toArray(),
        ).toEqual([]);
        expect(storage.sql.exec("SELECT id FROM forecasts").toArray()).toEqual(
          [],
        );
        return { long, average, training };
      },
      { OPTIMIZER_MODE: "rules" },
    );
    console.info("ordinary tick rows (60 ticks after 120 warm-up)", result);
  },
  120_000,
);

it("measures expiry writes for one day of ordinary retained data", async () => {
  const result = await harness((s, p, c, repo) => {
    const day = 86_400_000;
    const now = c.now;
    const old = now - 91 * day;
    repo.mutate((r) => {
      r.maintenance = {
        quarter: Math.floor(now / (15 * MINUTE)) - 1,
        hour: Math.floor(now / (60 * MINUTE)) - 1,
        cleanup: Math.floor(now / (6 * 60 * MINUTE)) - 1,
      };
    });
    for (let i = 0; i < 1440; i++)
      repo.sensor(Math.floor(old / MINUTE) + i, reading(21, old + i * MINUTE));
    for (let i = 0; i < 96; i++) {
      const at = old + i * 15 * MINUTE;
      repo.put("weather", `old_weather_${i}`, iso(at), {});
      repo.appendPresence(
        {
          eventId: `old_presence_${i}`,
          installEpoch: "old_epoch",
          sequence: i,
          presence: "home",
          source: "fresh_location",
          observedAt: iso(at),
          receivedAt: iso(at),
          observationAgeMs: 0,
          permissionsHealthy: true,
        },
        true,
      );
      repo.storage.sql.exec(
        "INSERT INTO aggregates_15m(bucket,count,expected_count,quality_counts) VALUES(?,15,15,'{}')",
        now - 366 * day + i * 15 * MINUTE,
      );
    }
    for (let i = 0; i < 24; i++)
      repo.storage.sql.exec(
        "INSERT INTO aggregates_1h(bucket,count,expected_count,quality_counts) VALUES(?,60,60,'{}')",
        now - 3 * 366 * day + i * 60 * MINUTE,
      );
    repo.put(
      "optimizer_state",
      `daily:${iso(now + 9 * 60 * MINUTE - 60 * day).slice(0, 10)}`,
      iso(now - 60 * day),
      {},
    );
    const storage = repo.storage;
    const cursors: Pick<
      SqlStorageCursor<Record<string, SqlStorageValue>>,
      "rowsRead" | "rowsWritten"
    >[] = [];
    Object.defineProperty(repo, "storage", {
      value: {
        sql: {
          exec: (query: string, ...args: SqlStorageValue[]) => {
            const cursor = storage.sql.exec(query, ...args);
            cursors.push(cursor);
            return cursor;
          },
        },
        transactionSync: <T>(fn: () => T) => storage.transactionSync(fn),
      },
    });
    repo.maintain(now);
    const totals = cursors.reduce(
      (sum, cursor) => ({
        read: sum.read + cursor.rowsRead,
        write: sum.write + cursor.rowsWritten,
      }),
      { read: 0, write: 0 },
    );
    expect(totals.write).toBeLessThanOrEqual(2000);
    expect(storage.sql.exec("SELECT id FROM measurements").toArray()).toEqual(
      [],
    );
    expect(storage.sql.exec("SELECT id FROM weather").toArray()).toEqual([]);
    expect(
      storage.sql
        .exec("SELECT id FROM presence_events WHERE epoch='old_epoch'")
        .toArray(),
    ).toEqual([]);
    expect(
      storage.sql.exec("SELECT bucket FROM aggregates_15m").toArray(),
    ).toEqual([]);
    expect(
      storage.sql.exec("SELECT bucket FROM aggregates_1h").toArray(),
    ).toEqual([]);
    return totals;
  });
  console.info("expiry rows per retained day", result);
});
