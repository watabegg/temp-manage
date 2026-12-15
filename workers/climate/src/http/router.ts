import { Hono } from "hono";
import type { HomeService } from "../home/service";
import * as V from "../generated/validators";
import { ApiError, errorResponse, invalid } from "./errors";
import { boundedJson } from "../adapters/io";
export const routes: Record<string, string> = {
  "GET /v1/status": "getStatus",
  "GET /v1/optimizer": "getOptimizer",
  "GET /v1/settings": "getSettings",
  "PUT /v1/settings": "updateSettings",
  "POST /v1/device/register": "registerDevice",
  "POST /v1/presence/sync": "syncPresence",
  "POST /v1/control/session": "updateControlSession",
  "POST /v1/commands": "createCommand",
  "GET /v1/series": "getSeries",
  "GET /v1/events": "getEvents",
  "POST /v1/evaluate": "enqueueEvaluation",
  "POST /v1/notifications/receipt": "recordNotificationReceipt",
  "POST /v1/notifications/test": "testNotification",
  "POST /v1/feedback": "createFeedback",
  "GET /v1/export": "exportData",
};
export function knownRoute(method: string, path: string): boolean {
  return (
    !!routes[method + " " + path] ||
    (method === "GET" && /^\/v1\/commands\/[A-Za-z0-9_-]{1,128}$/.test(path))
  );
}
export function invariants(operation: string, body: unknown): boolean {
  if (operation === "updateSettings" && V.SettingsUpdateRequest(body)) {
    const location = body.settings.weatherLocation;
    if (
      location &&
      [location.latitude, location.longitude].some(
        (v) => Number(v.toFixed(2)) !== v,
      )
    )
      return false;
    if (body.settings.sleep.start === body.settings.sleep.end) return false;
    for (const season of ["heat", "cool"] as const)
      for (const period of ["day", "sleep"] as const) {
        const b = body.settings.comfortBands[season][period];
        if (b.minC >= b.maxC) return false;
      }
  }
  if (operation === "syncPresence" && V.PresenceSyncRequest(body)) {
    if (body.snapshot.pendingHistoryCount < body.history.length) return false;
    if (
      [
        ...body.history,
        ...(body.snapshot.observation ? [body.snapshot.observation] : []),
      ].some((e) => e.installEpoch !== body.installEpoch)
    )
      return false;
  }
  return true;
}
export function createHomeApp(home: HomeService) {
  const app = new Hono();
  app.all("*", async (c) => {
    const requestId = crypto.randomUUID(),
      path = new URL(c.req.url).pathname,
      operation = routes[c.req.method + " " + path];
    try {
      if (!knownRoute(c.req.method, path))
        throw new ApiError(404, "not_found", "見つかりません。");
      if (c.req.method === "GET" && /^\/v1\/commands\//.test(path)) {
        if (new URL(c.req.url).search) invalid();
        const commandId = path.split("/").at(-1)!;
        if (!V.CommonId(commandId)) invalid();
        return Response.json(home.getCommand(commandId));
      }
      if (c.req.method === "GET") {
        const query: Record<string, unknown> = {};
        for (const [k, v] of new URL(c.req.url).searchParams) {
          if (k in query) invalid();
          query[k] = k === "limit" ? Number(v) : v;
        }
        if (operation === "getStatus") {
          if (Object.keys(query).length) invalid();
          const response = Response.json(home.status(requestId));
          const failure = home.repo.runtime().sensorFailure;
          if (failure) response.headers.set("X-Sensor-Failure", failure.reason);
          return response;
        }
        if (operation === "getOptimizer") {
          if (Object.keys(query).length) invalid();
          return Response.json(home.optimizer(requestId));
        }
        if (operation === "getSettings") {
          if (Object.keys(query).length) invalid();
          return Response.json(home.settings(requestId));
        }
        if (operation === "getSeries") {
          if (!V.SeriesQuery(query)) invalid();
          return Response.json(home.series(query, requestId));
        }
        if (operation === "getEvents") {
          if (!V.EventsQuery(query)) invalid();
          return Response.json(home.events(query, requestId));
        }
        if (operation === "exportData") {
          if (!V.ExportQuery(query)) invalid();
          const { page, csv } = home.export(query, requestId);
          return query.format === "csv"
            ? new Response(csv, {
                headers: {
                  "content-type": "text/csv; charset=utf-8",
                  ...(page.nextCursor
                    ? { "X-Next-Cursor": page.nextCursor }
                    : {}),
                },
              })
            : Response.json(page);
        }
      }
      if (
        c.req.header("content-type")?.split(";")[0]?.trim() !==
        "application/json"
      )
        invalid();
      let body: unknown;
      try {
        body = await boundedJson(c.req.raw);
      } catch {
        invalid();
      }
      if (!invariants(operation!, body)) invalid();
      if (operation === "registerDevice") {
        if (!V.DeviceRegisterRequest(body)) invalid();
        return Response.json(home.register(body, requestId));
      }
      if (operation === "syncPresence") {
        if (!V.PresenceSyncRequest(body)) invalid();
        return Response.json(home.sync(body, requestId));
      }
      if (operation === "updateSettings") {
        if (!V.SettingsUpdateRequest(body)) invalid();
        return Response.json(await home.updateSettings(body));
      }
      if (operation === "updateControlSession") {
        if (!V.SessionRequest(body)) invalid();
        return Response.json(await home.session(body));
      }
      if (operation === "createCommand") {
        if (!V.CommandRequest(body)) invalid();
        const key = c.req.header("Idempotency-Key");
        if (!V.CommonId(key)) invalid();
        return Response.json(await home.manual(body, key, requestId));
      }
      if (
        operation === "enqueueEvaluation" ||
        operation === "testNotification"
      ) {
        if (!V.JobsEvaluateRequest(body)) invalid();
        return Response.json(
          await home.enqueue(
            operation === "enqueueEvaluation" ? "evaluate" : "notification",
            body,
          ),
          { status: 202 },
        );
      }
      if (operation === "recordNotificationReceipt") {
        if (!V.JobsReceiptRequest(body)) invalid();
        return Response.json(home.receipt(body));
      }
      if (operation === "createFeedback") {
        if (!V.FeedbackRequest(body)) invalid();
        return Response.json(await home.feedback(body));
      }
      throw new ApiError(404, "not_found", "見つかりません。");
    } catch (e) {
      return errorResponse(e, requestId);
    }
  });
  return app;
}
