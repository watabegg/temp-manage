import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import worker from "../src";
import { createHomeApp, knownRoute } from "../src/http/router";
import type { HomeService } from "../src/home/service";
import type { Env } from "../src/adapters/ports";
import type { OptimizerResponse } from "../src/generated/contracts";
import * as V from "../src/generated/validators";

it("routes the optimizer GET to the service with a request id and rejects unexpected queries", async () => {
  const optimizer = vi.fn((requestId: string): OptimizerResponse => ({
    requestId,
    mode: "ai",
    model: {
      status: "learning",
      readyModes: [],
      trainedAt: null,
      metrics: null,
      params: null,
    },
    coast: null,
    daily: [],
  }));
  const app = createHomeApp({ optimizer } as unknown as HomeService);
  expect(knownRoute("GET", "/v1/optimizer")).toBe(true);
  const response = await app.fetch(new Request("https://home/v1/optimizer"));
  expect(response.status).toBe(200);
  expect(V.OptimizerResponse(await response.json())).toBe(true);
  expect(optimizer).toHaveBeenCalledWith(expect.any(String));
  for (const query of ["?days=14", "?days=14&days=7"]) {
    expect(
      (await app.fetch(new Request(`https://home/v1/optimizer${query}`)))
        .status,
    ).toBe(400);
  }
  expect(optimizer).toHaveBeenCalledTimes(1);
});

it("requires the same bearer authentication as other GET routes", async () => {
  const response = await worker.fetch(
    new Request("https://climate.test/v1/optimizer"),
    env as Env,
    {} as ExecutionContext,
  );
  expect(response.status).toBe(401);
});
