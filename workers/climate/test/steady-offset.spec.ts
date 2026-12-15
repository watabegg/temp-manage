import { expect, it } from "vitest";
import { learnSteadyOffsets } from "../src/domain/thermal";
import { iso, MINUTE, type CommandRecord } from "../src/domain/types";
import { reading, BASE } from "./harness";

function command(
  at: number,
  setpointC = 24,
  mode: "heat" | "cool" = "heat",
  result: CommandRecord["result"] = "api_accepted",
): CommandRecord {
  return {
    commandId: String(at),
    requestId: String(at),
    source: "automatic",
    result,
    messageJa: "受付",
    desiredState: { power: "on", mode, setpointC, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(at),
    dispatchedAt: iso(at),
    completedAt: iso(at),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: at,
  };
}
const measurements = (count: number, t = 22.5) =>
  Array.from({ length: count }, (_, index) =>
    reading(t, BASE - (count - 1 - index) * MINUTE),
  );
it("requires sixty minutes at the same setting and thirty distinct observed minutes", () => {
  const prior = { heat: 0.5, cool: -0.5 };
  expect(
    learnSteadyOffsets(
      measurements(30),
      [command(BASE - 89 * MINUTE)],
      BASE,
      prior,
    ).heat,
  ).toBe(1.5);
  expect(
    learnSteadyOffsets(
      measurements(29),
      [command(BASE - 89 * MINUTE)],
      BASE,
      prior,
    ),
  ).toEqual(prior);
  expect(
    learnSteadyOffsets(
      measurements(30),
      [command(BASE - 88 * MINUTE)],
      BASE,
      prior,
    ),
  ).toEqual(prior);
  expect(
    learnSteadyOffsets(
      [...measurements(29), ...measurements(29)],
      [command(BASE - 89 * MINUTE)],
      BASE,
      prior,
    ),
  ).toEqual(prior);
});
it("does not reset settling time for the same setting; mode/setting changes and uncertain commands do reset it", () => {
  const rows = measurements(30);
  expect(
    learnSteadyOffsets(
      rows,
      [command(BASE - 200 * MINUTE), command(BASE - 30 * MINUTE)],
      BASE,
    ).heat,
  ).toBe(1.5);
  expect(
    learnSteadyOffsets(
      rows,
      [command(BASE - 200 * MINUTE), command(BASE - 30 * MINUTE, 25)],
      BASE,
    ).heat,
  ).toBe(1);
  expect(
    learnSteadyOffsets(
      rows,
      [
        command(BASE - 200 * MINUTE),
        command(BASE - 30 * MINUTE, 24, "heat", "outcome_unknown"),
      ],
      BASE,
    ).heat,
  ).toBe(1);
  expect(
    learnSteadyOffsets(
      rows,
      [
        command(BASE - 200 * MINUTE),
        command(BASE - 30 * MINUTE, 24, "heat", "failed_definite"),
      ],
      BASE,
    ).heat,
  ).toBe(1.5);
});
it.each([
  ["heat", 10, 3],
  ["heat", 30, -2],
  ["cool", 40, -3],
  ["cool", 10, 2],
] as const)(
  "clamps the %s median symmetrically for room %s",
  (mode, temperature, expected) => {
    expect(
      learnSteadyOffsets(
        measurements(30, temperature),
        [command(BASE - 200 * MINUTE, 24, mode)],
        BASE,
      )[mode],
    ).toBe(expected);
  },
);
it("excludes invalid and older than 24-hour observations", () => {
  const rows = measurements(30).map((sensor) => ({
    ...sensor,
    quality: "invalid" as const,
  }));
  expect(
    learnSteadyOffsets(rows, [command(BASE - 200 * MINUTE)], BASE),
  ).toEqual({ heat: 1, cool: -1 });
  expect(
    learnSteadyOffsets(
      measurements(30).map((sensor) => ({
        ...sensor,
        fetchedAt: iso(Date.parse(sensor.fetchedAt) - 1441 * MINUTE),
      })),
      [command(BASE - 2000 * MINUTE)],
      BASE,
    ).heat,
  ).toBe(1);
});
