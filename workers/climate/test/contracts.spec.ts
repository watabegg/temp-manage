import { describe, it, expect } from "vitest";
import * as V from "../src/generated/validators";
import { invariants, createHomeApp } from "../src/http/router";
import { parseArchiveCsv, restoreArchive } from "../src/home/archive";
import { harness, BASE } from "./harness";
import { iso, MINUTE } from "../src/domain/types";
import worker, { authorized } from "../src";
import { env } from "cloudflare:workers";
import type { Env } from "../src/adapters/ports";
const fixtures = import.meta.glob("../../../contracts/fixtures/**/*.json", {
  eager: true,
  import: "default",
}) as Record<
  string,
  {
    operationId: string;
    request: {
      headers: Record<string, string>;
      query: Record<string, unknown>;
      path: Record<string, unknown>;
      body?: unknown;
    };
    requestValid: boolean;
    response: { status: number; mediaType: string; body: unknown };
    responseValid: boolean;
  }
>;
const validators = V as unknown as Record<string, (v: unknown) => boolean>;
function staticValid(
  operation: string,
  request: { query: Record<string, unknown>; body?: unknown },
): boolean {
  if (!invariants(operation, request.body)) return false;
  if (operation === "getSeries" || operation === "exportData") {
    const q = request.query,
      duration = Date.parse(String(q.to)) - Date.parse(String(q.from));
    if (!(
      duration > 0 &&
      duration <= (operation === "getSeries" ? 7 : 90) * 86400000
    ))
      return false;
    if (operation === "getSeries") {
      const step = (
        { "1m": 60000, "15m": 900000, "1h": 3600000 } as Record<string, number>
      )[String(q.resolution)]!;
      if (
        Date.parse(String(q.from)) % step ||
        Date.parse(String(q.to)) % step ||
        duration / step > 1000
      )
        return false;
    }
  }
  return true;
}
describe("contract fixtures", () => {
  for (const [file, f] of Object.entries(fixtures))
    it(file.split("/").at(-1)!, () => {
      const request = structuredClone(f.request);
      request.headers = Object.fromEntries(
        Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      const valid =
        validators[f.operationId + "_request"]!(request) &&
        staticValid(f.operationId, request);
      expect(valid).toBe(f.requestValid);
      let responseValid: boolean;
      if (f.response.mediaType === "text/csv") {
        try {
          parseArchiveCsv(String(f.response.body));
          responseValid = true;
        } catch {
          responseValid = false;
        }
      } else
        responseValid = validators[
          f.operationId + "_response_" + f.response.status
        ]!(f.response.body);
      expect(responseValid).toBe(f.responseValid);
    });
});
describe("HTTP and archive integration", () => {
  it("T18 wrong bearer is rejected before touching DO; health is constant", async () => {
    const r = await worker.fetch(
      new Request("https://climate.test/v1/status", {
        headers: { Authorization: "Bearer incorrect-test-token" },
      }),
      env as Env,
      {} as ExecutionContext,
    );
    expect(r.status).toBe(401);
    const h = await worker.fetch(
      new Request("https://climate.test/healthz"),
      env as Env,
      {} as ExecutionContext,
    );
    expect(await h.json()).toEqual({ status: "ok" });
    expect(
      await authorized(
        "Bearer fixture-only-not-a-real-token",
        "fixture-only-not-a-real-token",
      ),
    ).toBe(true);
  });
  it("T18 oversized stream, extra deviceId and invalid setpoint never dispatch", () =>
    harness(async (s, p, c) => {
      const app = createHomeApp(s);
      for (const body of [
        "x".repeat(131073),
        JSON.stringify({
          installEpoch: "epoch_test",
          clientCreatedAt: iso(c.now),
          desiredState: {
            power: "on",
            mode: "heat",
            setpointC: 22,
            fan: "auto",
          },
          deviceId: "arbitrary",
        }),
        JSON.stringify({
          installEpoch: "epoch_test",
          clientCreatedAt: iso(c.now),
          desiredState: {
            power: "on",
            mode: "heat",
            setpointC: 22.2,
            fan: "auto",
          },
        }),
      ]) {
        const response = await app.fetch(
          new Request("https://climate.test/v1/commands", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "Idempotency-Key": "key",
            },
            body,
          }),
        );
        expect(response.status).toBe(400);
      }
      expect(p.ac.send).not.toHaveBeenCalled();
    }));
  it("T22 JSON/CSV readback validates and restore never replays old issuing commands", () =>
    harness(async (s, p, c, repo) => {
      await s.tick(c.now);
      const archive = s.export(
        { from: iso(BASE - MINUTE), to: iso(c.now + MINUTE), format: "json" },
        "export",
      );
      expect(archive.page.predictionModels).toEqual([]);
      expect(
        archive.page.records.some(
          (r) => r.type === "forecast_metrics" && "dateLocal" in r.data,
        ),
      ).toBe(false);
      expect(parseArchiveCsv(archive.csv).length).toBeGreaterThan(1);
      const command = {
        requestId: "r",
        commandId: "restored_old",
        result: "issuing" as const,
        messageJa: "送信中",
        source: "manual" as const,
        desiredState: {
          power: "on" as const,
          mode: "heat" as const,
          setpointC: 22,
          fan: "auto" as const,
        },
        decisionId: null,
        intentExpiresAt: iso(c.now + 30000),
        preparedAt: iso(c.now),
        dispatchedAt: iso(c.now),
        completedAt: null,
        errorCode: null,
        controlRevision: 1,
        commandGeneration: 1,
      };
      archive.page.records.push({ type: "command", data: command });
      const dailyBefore = s.optimizer("before").daily;
      restoreArchive(repo, archive.page, c.now);
      expect(s.optimizer("after").daily).toEqual(dailyBefore);
      expect(
        repo.storage.sql
          .exec("SELECT id FROM optimizer_state WHERE id GLOB 'daily:*'")
          .toArray(),
      ).toHaveLength(1);
      expect(repo.command(command.commandId)?.result).toBe("outcome_unknown");
      expect(repo.runtime().control).toMatchObject({
        mode: "shadow",
        actuationArmed: false,
      });
      c.now += MINUTE;
      await s.tick(c.now);
      expect(p.ac.send).not.toHaveBeenCalled();
      expect(repo.runtime().presence.epoch).toBeNull();
    }));
  it("status, empty series, settings, events are valid live contract DTOs", () =>
    harness((s, p, c) => {
      expect(V.Status(s.status("status"))).toBe(true);
      expect(V.SettingsResponse(s.settings("settings"))).toBe(true);
      expect(V.EventsResponse(s.events({}, "events"))).toBe(true);
      const from = Math.floor(c.now / MINUTE) * MINUTE;
      const series = s.series(
        { from: iso(from), to: iso(from + MINUTE), resolution: "1m" },
        "series",
      );
      expect(V.SeriesResponse(series)).toBe(true);
      expect(series.points[0]?.temperatureC).toEqual({
        min: null,
        max: null,
        avg: null,
        count: 0,
        gap: true,
      });
    }));
});
