import { expect, it } from "vitest";
import {
  candidateReasonTemplate,
  decisionReasonTemplate,
  displayedDecisionReason,
  suppressionReasonTemplate,
  usableJapaneseReason,
} from "../src/domain/decision-reason";
import type { Candidate } from "../src/domain/types";
import type { EventsDecision } from "../src/generated/contracts";

it.each([
  ["on", "heat", "室温が下がる見込みのため、暖房を23℃で入れました。"],
  ["on", "cool", "室温が上がる見込みのため、冷房を23℃で入れました。"],
  ["stronger", "heat", "設定温度を23℃に上げました。"],
  ["stronger", "cool", "設定温度を23℃に下げました。"],
  ["weaker", "heat", "設定温度を23℃に下げました。"],
  ["weaker", "cool", "設定温度を23℃に上げました。"],
] as const)("renders %s for %s from candidate facts", (id, mode, reason) => {
  const candidate: Candidate = {
    id,
    action: "set",
    desired: { power: "on", mode, setpointC: 23, fan: "auto" },
    projection: null,
  };
  expect(candidateReasonTemplate(candidate)).toBe(reason);
  expect(usableJapaneseReason(reason)).toBe(true);
});
it("distinguishes energy-saving OFF from observed excess", () => {
  const c: Candidate = {
    id: "off",
    action: "off",
    desired: { power: "off", mode: "heat", setpointC: 22, fan: "auto" },
    projection: null,
    basis: "energy",
  };
  expect(candidateReasonTemplate(c)).toBe(
    "止めても快適な温度を保てる見込みのため、停止しました。",
  );
  c.basis = "excess";
  expect(candidateReasonTemplate(c)).toBe(
    decisionReasonTemplate("comfort_risk", "off"),
  );
});
it("renders no_response without a misleading resume condition", () => {
  const suppression = { reason: "no_response" as const, resumeAt: null };
  const expected = "エアコンの反応を確認できないため、これ以上は強めません。";
  expect(suppressionReasonTemplate(suppression)).toBe(expected);
  expect(
    candidateReasonTemplate({
      id: "hold",
      action: "hold",
      desired: null,
      projection: null,
      suppression,
    }),
  ).toBe(expected);
  const event: EventsDecision = {
    decisionId: "d",
    at: "2026-12-15T00:00:00Z",
    provider: "rules",
    reasonCode: "insufficient_data",
    reasonJa: "使わない自由文",
    action: "hold",
    controlRevision: 1,
  };
  expect(
    displayedDecisionReason(event, {
      id: "hold",
      action: "hold",
      desired: null,
      projection: null,
      suppression,
    }),
  ).toBe(expected);
  event.gate = "cancelled";
  expect(
    displayedDecisionReason(event, {
      id: "hold",
      action: "hold",
      desired: null,
      projection: null,
      suppression,
    }),
  ).toBe("判断中に実行条件を確認できなくなったため見送りました。");
});
it.each(["openai", "workers_ai", "rules"] as const)(
  "does not display %s free text",
  (provider) => {
    const event: EventsDecision = {
      decisionId: "d",
      at: "2026-12-15T00:00:00Z",
      provider,
      reasonCode: "stable",
      reasonJa: "モデルが自由に作った理由です。",
      action: "hold",
      controlRevision: 1,
    };
    expect(displayedDecisionReason(event)).toBe(
      decisionReasonTemplate("stable", "hold"),
    );
    event.gate = "cancelled";
    expect(displayedDecisionReason(event)).toBe(
      "判断中に実行条件を確認できなくなったため見送りました。",
    );
  },
);
