import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS, MINUTE } from "../src/domain/types";
import { predict, intervention } from "../src/domain/prediction";
import { sleepWindow } from "../src/domain/time";
import { detectEvents, emptyEvents } from "../src/domain/events";
import { BASE, reading } from "./harness";

// Candidate generation and policy cases live in candidates.spec.ts.
describe("prediction and event boundaries", () => {
  it("F16 intervention excludes uncontrolled metrics", () => {
    expect(intervention(1, 2, false)).toBe(true);
  });
  it("T14 Tokyo crossing midnight uses the previous night start", () => {
    const s = structuredClone(DEFAULT_SETTINGS);
    s.sleep.start = "23:00";
    s.sleep.end = "07:00";
    expect(sleepWindow(BASE, s)).toMatchObject({
      nightId: "2026-12-14",
      end: Date.parse("2026-12-14T22:00:00Z"),
      leaseEnd: Date.parse("2026-12-14T23:00:00Z"),
      active: true,
    });
  });
  it("T21 gaps/outliers are not zero measurements or calibrated predictions", () => {
    expect(predict([reading(20)], BASE, null).status).toBe("insufficient");
    const rows = Array.from({ length: 26 }, (_, i) =>
      reading(21 - i * 0.02, BASE - (25 - i) * MINUTE),
    );
    rows[12]!.temperatureC = 59;
    const trend = predict(rows, BASE, null);
    expect(trend.status).toBe("heuristic");
    expect(trend.intervalC).toBeNull();
    expect(trend.prediction15C).toBeCloseTo(20.2, 1);
  });
  it("F13 humidity event is recorded without repeat events", () => {
    const state = emptyEvents();
    state.humiditySince = BASE - 15 * MINUTE;
    const sensor = reading(22);
    sensor.relativeHumidityPct = 75;
    expect(
      detectEvents(state, sensor, [], BASE, DEFAULT_SETTINGS).triggers,
    ).toContain("humidity");
    expect(
      detectEvents(state, sensor, [], BASE + MINUTE, DEFAULT_SETTINGS).triggers,
    ).not.toContain("humidity");
  });
});
