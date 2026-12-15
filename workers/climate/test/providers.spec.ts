import { env } from "cloudflare:workers";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  ProviderChain,
  validateDecision,
  decisionSchema,
} from "../src/adapters/decision";
import type { Env } from "../src/adapters/ports";
import { deadline, DeadlineError } from "../src/adapters/io";
import {
  buildOptimizerContext,
  type OptimizerContext,
} from "../src/domain/decision-context";
import { DEFAULT_SETTINGS } from "../src/domain/types";
import { displayedDecisionReason } from "../src/domain/decision-reason";
import type { EventsDecision } from "../src/generated/contracts";

const now = Date.parse("2026-12-15T03:00:00Z");
const answer = {
  candidateId: "on",
  reasonCode: "comfort_risk" as const,
  reasonJa: "モデルが書いた理由をそのまま表示します。",
};
const context = buildOptimizerContext({
  now,
  settings: DEFAULT_SETTINGS,
  sensor: { temperatureC: 20.2, relativeHumidityPct: 45 },
  history: [],
  slopeCPerMinute: -0.03,
  weather: null,
  lastCommand: null,
  commandsLastHour: 0,
  model: null,
  candidates: [
    { id: "hold", action: "hold", desired: null, projection: null },
    {
      id: "on",
      action: "set",
      basis: "predictive",
      projection: null,
      desired: { power: "on", mode: "heat", fan: "auto", setpointC: 22 },
    },
  ],
});
const signal = () => new AbortController().signal;
const fallbackAnswer = {
  candidateId: "hold",
  reasonCode: "stable" as const,
  reasonJa: "現在の指示を維持します。",
};
const completed = (value: unknown = answer) =>
  Response.json({
    status: "completed",
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(value) }],
      },
    ],
    usage: { input_tokens: 100, output_tokens: 30 },
  });
function setup(options: { reserve?: boolean; openai?: boolean } = {}) {
  const accounting = {
    reserve: vi.fn(
      (_provider: string, _tokens: number) => options.reserve ?? true,
    ),
    success: vi.fn(),
    failure: vi.fn(),
  };
  const run = vi.fn(async (_model: string, _input: unknown) => ({
    response: JSON.stringify(answer),
  }));
  const chain = new ProviderChain(
    {
      ...env,
      OPENAI_API_KEY: options.openai === false ? "" : "fixture-only",
      AI: { run },
    } as unknown as Env,
    accounting,
    { now: () => now },
  );
  const fallback = vi.fn(() => fallbackAnswer);
  return { chain, accounting, run, fallback };
}
afterEach(() => vi.restoreAllMocks());

describe("provider validation and fallback", () => {
  it("enumerates exactly the offered candidate IDs", () => {
    expect(decisionSchema(context)).toMatchObject({
      additionalProperties: false,
      properties: { candidateId: { enum: ["hold", "on"] } },
    });
    expect(validateDecision(answer, context)).toEqual(answer);
  });
  it.each([
    { ...answer, candidateId: "off" },
    { ...answer, candidateId: "unknown" },
    { ...answer, reasonCode: "invented" },
    { ...answer, reasonCode: ["stable"] },
    { ...answer, reasonJa: null },
    { ...answer, confidence: "high" },
    { candidateId: "on", reasonCode: "comfort_risk" },
  ])("rejects unoffered IDs, unknown reasons and invalid shape: %j", (raw) => {
    expect(() => validateDecision(raw, context)).toThrow("invalid_decision");
  });

  it.each([
    "401",
    "429",
    "timeout",
    "refusal",
    "incomplete",
    "invalid_id",
    "invalid_reason",
  ])("OpenAI %s falls back to Workers AI exactly once", async (failure) => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => {
        if (failure === "timeout") throw new DeadlineError();
        if (failure === "401" || failure === "429")
          return new Response("{}", { status: Number(failure) });
        if (failure === "incomplete")
          return Response.json({ status: "incomplete", output: [] });
        if (failure === "invalid_id")
          return completed({ ...answer, candidateId: "off" });
        if (failure === "invalid_reason")
          return completed({ ...answer, reasonCode: "unknown" });
        return Response.json({
          status: "completed",
          output: [
            { type: "message", content: [{ type: "refusal", refusal: "no" }] },
          ],
        });
      });
    const { chain, accounting, run, fallback } = setup();
    const result = await chain.decide(context, signal(), fallback);
    expect(result.candidateId).toBe("on");
    expect(result.reasonJa).toBe(
      "室温が下がる見込みのため、暖房を22℃で入れました。",
    );
    expect(chain.provider).toBe("workers_ai");
    expect(chain.attempted).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(accounting.reserve.mock.calls.map((c) => c[0])).toEqual([
      "openai",
      "workersAi",
    ]);
    expect(accounting.failure).toHaveBeenCalledWith(
      "openai",
      failure === "401" || failure === "429",
    );
    expect(fallback).not.toHaveBeenCalled();
    const body = JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string);
    expect(body.store).toBe(false);
    expect(body.reasoning.effort).toBe("medium");
    expect(body.max_output_tokens).toBe(1200);
    expect(body.text.format.strict).toBe(true);
    expect(body.tools).toBeUndefined();
    expect(body.input[0].content).toContain(
      "予測の差が不確かさより小さいときはhold",
    );
    expect(run.mock.calls[0]![1]).toMatchObject({
      messages: [
        { role: "system", content: body.input[0].content },
        { role: "user", content: JSON.stringify(context) },
      ],
    });
    expect(accounting.reserve.mock.calls[0]![1]).toBe(
      new TextEncoder().encode(JSON.stringify(context)).length + 4096 + 1200,
    );
  });
  it.each([
    "{bad json",
    JSON.stringify({ ...answer, candidateId: "unknown" }),
    JSON.stringify({ ...answer, confidence: "high" }),
    JSON.stringify({ ...answer, reasonCode: "unknown" }),
  ])(
    "invalid Workers AI response invokes supplied rules: %s",
    async (response) => {
      const { chain, run, fallback } = setup({ openai: false });
      run.mockResolvedValue({ response });
      expect(await chain.decide(context, signal(), fallback)).toEqual(
        fallbackAnswer,
      );
      expect(fallback).toHaveBeenCalledTimes(1);
      expect(chain.provider).toBe("rules");
      expect(chain.model).toBeNull();
    },
  );
  it("both provider failures fall back in the order OpenAI, Workers AI, rules", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unavailable"));
    const { chain, run, fallback, accounting } = setup();
    run.mockRejectedValue(new Error("unavailable"));
    expect(await chain.decide(context, signal(), fallback)).toEqual(
      fallbackAnswer,
    );
    expect(accounting.failure.mock.calls).toEqual([
      ["openai", false],
      ["workersAi", false],
    ]);
    expect(fallback).toHaveBeenCalledTimes(1);
  });
  it("budget refusal preserves rules without a model attempt", async () => {
    const { chain, run, accounting, fallback } = setup({ reserve: false });
    expect(await chain.decide(context, signal(), fallback)).toEqual(
      fallbackAnswer,
    );
    expect(accounting.reserve).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(chain.attempted).toBe(false);
  });
  it.each(["hold_only", "need", "excess", "oversized"])(
    "%s contexts skip reservation and all models",
    async (kind) => {
      const c = structuredClone(context);
      if (kind === "hold_only") c.candidates = c.candidates.slice(0, 1);
      else if (kind === "oversized") c.objective = "あ".repeat(16001);
      else c.candidates[1]!.basis = kind as "need" | "excess";
      const { chain, accounting, run, fallback } = setup();
      expect(await chain.decide(c, signal(), fallback)).toEqual(fallbackAnswer);
      expect(accounting.reserve).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(chain.attempted).toBe(false);
    },
  );
  it.each([
    "English only",
    answer.reasonJa,
    "理由\nです。",
    "理由です。".repeat(100),
  ])("OpenAI reason text is always replaced: %s", async (reasonJa) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      completed({ ...answer, reasonJa }),
    );
    const { chain, run, fallback, accounting } = setup();
    expect(await chain.decide(context, signal(), fallback)).toEqual({
      ...answer,
      reasonJa: "室温が下がる見込みのため、暖房を22℃で入れました。",
    });
    expect(chain.provider).toBe("openai");
    expect(accounting.success).toHaveBeenCalledWith("openai", 100, 30);
    expect(run).not.toHaveBeenCalled();
  });
  it.each([
    ["heat", "stronger", "設定温度を22℃に上げました。"],
    ["heat", "weaker", "設定温度を22℃に下げました。"],
    ["cool", "stronger", "設定温度を22℃に下げました。"],
    ["cool", "weaker", "設定温度を22℃に上げました。"],
    ["cool", "on", "室温が上がる見込みのため、冷房を22℃で入れました。"],
  ] as const)(
    "renders %s %s from candidate facts",
    async (season, id, reasonJa) => {
      const c: OptimizerContext = structuredClone(context);
      c.season = season;
      c.candidates[1]!.id = id;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        completed({ ...answer, candidateId: id }),
      );
      const { chain, fallback } = setup();
      expect((await chain.decide(c, signal(), fallback)).reasonJa).toBe(
        reasonJa,
      );
    },
  );
  it("displayed OpenAI and rules reasons also ignore model free text", () => {
    for (const provider of ["openai", "workers_ai", "rules"] as const) {
      const event: EventsDecision = {
        decisionId: "decision",
        at: new Date(now).toISOString(),
        controlRevision: 1,
        reasonJa: answer.reasonJa,
        provider,
        action: "hold",
        reasonCode: "stable",
      };
      expect(displayedDecisionReason(event)).toBe("現在の指示を維持します。");
    }
  });
  it("a non-abortable binding is bounded by deadline", async () => {
    await expect(
      deadline(2, () => new Promise(() => {})),
    ).rejects.toBeInstanceOf(DeadlineError);
  });
});
