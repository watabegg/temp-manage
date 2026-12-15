import type {
  Decision,
  DecisionContext,
  DecisionProvider,
  Clock,
} from "../domain/types";
import type { CommonHealth } from "../generated/contracts";
import type { Env } from "./ports";
import { deadline, boundedJson, object } from "./io";
import {
  decisionReasonTemplate,
  usableJapaneseReason,
} from "../domain/decision-reason";
import { ruleDecision, rulesOnly } from "../domain/candidates";
export type ProviderName = "openai" | "workersAi";
export type DecisionAccounting = {
  reserve: (provider: ProviderName, maxTokens: number) => boolean;
  success: (
    provider: ProviderName,
    input: number | null,
    output: number | null,
  ) => void;
  failure: (provider: ProviderName, auth: boolean) => void;
};
export type ProviderState = {
  openUntil: number;
  failures: number;
  health: CommonHealth;
};
export function validateDecision(
  raw: unknown,
  context: DecisionContext,
): Decision {
  const d = object(raw);
  if (
    Object.keys(d).sort().join(",") !== "candidateId,reasonCode,reasonJa" ||
    typeof d.candidateId !== "string" ||
    !context.candidates.some((c) => c.id === d.candidateId) ||
    ![
      "comfort_risk",
      "energy_opportunity",
      "stable",
      "insufficient_data",
    ].includes(String(d.reasonCode)) ||
    typeof d.reasonJa !== "string"
  )
    throw new Error("invalid_decision");
  return d as Decision;
}
export function decisionSchema(
  context: DecisionContext,
): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      candidateId: {
        type: "string",
        enum: context.candidates.map((c) => c.id),
      },
      reasonCode: {
        type: "string",
        enum: [
          "comfort_risk",
          "energy_opportunity",
          "stable",
          "insufficient_data",
        ],
      },
      reasonJa: { type: "string" },
    },
    required: ["candidateId", "reasonCode", "reasonJa"],
  };
}
const usageNumber = (x: unknown): number | null =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : null;
export class ProviderChain implements DecisionProvider {
  provider: "openai" | "workers_ai" | "rules" = "rules";
  model: string | null = null;
  attempted = false;
  constructor(
    private env: Env,
    private accounting: DecisionAccounting,
    private clock: Clock,
  ) {}
  async decide(
    context: DecisionContext,
    signal: AbortSignal,
  ): Promise<Decision> {
    this.provider = "rules";
    this.model = null;
    this.attempted = false;
    if (rulesOnly(context.candidates)) return ruleDecision(context.candidates);
    const prompt = JSON.stringify(context);
    if (prompt.length > 16000) return ruleDecision(context.candidates);
    const started = this.clock.now();
    const maxTokens = new TextEncoder().encode(prompt).length + 4096 + 800;
    if (
      this.env.OPENAI_API_KEY &&
      this.accounting.reserve("openai", maxTokens)
    ) {
      this.attempted = true;
      try {
        const result = await deadline(
          20000,
          async (s) => {
            const r = await fetch("https://api.openai.com/v1/responses", {
              method: "POST",
              signal: s,
              headers: {
                authorization: `Bearer ${this.env.OPENAI_API_KEY}`,
                "content-type": "application/json",
              },
              body: JSON.stringify({
                model: this.env.OPENAI_MODEL,
                store: false,
                reasoning: { effort: "low" },
                max_output_tokens: 800,
                input: [
                  {
                    role: "system",
                    content:
                      "提示された候補から一つ選び、短い日本語の理由を返してください。候補以外の操作は禁止です。",
                  },
                  { role: "user", content: prompt },
                ],
                text: {
                  format: {
                    type: "json_schema",
                    name: "climate_decision",
                    strict: true,
                    schema: decisionSchema(context),
                  },
                },
              }),
            });
            if (!r.ok) {
              await r.body?.cancel();
              throw new ProviderError(
                r.status === 401 || r.status === 403 || r.status === 429,
              );
            }
            const body = object(await boundedJson(r));
            const u = body.usage ? object(body.usage) : {};
            this.accounting.success(
              "openai",
              usageNumber(u.input_tokens),
              usageNumber(u.output_tokens),
            );
            if (body.status !== "completed" || !Array.isArray(body.output))
              throw new Error("incomplete");
            const texts: string[] = [];
            for (const entry of body.output) {
              const e = object(entry);
              if (e.type === "message" && Array.isArray(e.content))
                for (const v of e.content) {
                  const c = object(v);
                  if (c.type === "refusal") throw new Error("refusal");
                  if (c.type === "output_text" && typeof c.text === "string")
                    texts.push(c.text);
                }
            }
            return validateDecision(JSON.parse(texts.join("")), context);
          },
          signal,
        );
        this.provider = "openai";
        this.model = this.env.OPENAI_MODEL;
        return this.withReason(result, context);
      } catch (e) {
        this.accounting.failure("openai", e instanceof ProviderError && e.auth);
      }
    }
    if (
      this.clock.now() - started < 30000 &&
      this.env.AI &&
      this.accounting.reserve("workersAi", maxTokens)
    ) {
      this.attempted = true;
      try {
        const result = await deadline(
          Math.min(10000, 40000 - (this.clock.now() - started)),
          async () => {
            const response = await this.env.AI.run(
              this.env.WORKERS_AI_MODEL as Parameters<Ai["run"]>[0],
              {
                messages: [
                  {
                    role: "system",
                    content:
                      "Choose only a provided candidate and return JSON with candidateId, reasonCode, reasonJa.",
                  },
                  { role: "user", content: prompt },
                ],
                response_format: {
                  type: "json_schema",
                  json_schema: decisionSchema(context),
                },
                max_tokens: 400,
              },
            );
            const r = object(response);
            const usage = r.usage ? object(r.usage) : {};
            this.accounting.success(
              "workersAi",
              usageNumber(usage.prompt_tokens),
              usageNumber(usage.completion_tokens),
            );
            return validateDecision(
              typeof r.response === "string"
                ? JSON.parse(r.response)
                : r.response,
              context,
            );
          },
          signal,
        );
        this.provider = "workers_ai";
        this.model = this.env.WORKERS_AI_MODEL;
        return this.withReason(result, context);
      } catch {
        this.accounting.failure("workersAi", false);
      }
    }
    this.provider = "rules";
    this.model = null;
    return validateDecision(ruleDecision(context.candidates), context);
  }
  private withReason(decision: Decision, context: DecisionContext): Decision {
    const action = context.candidates.find(
      (c) => c.id === decision.candidateId,
    )!.action;
    return {
      ...decision,
      reasonJa:
        this.provider === "openai" && usableJapaneseReason(decision.reasonJa)
          ? decision.reasonJa
          : decisionReasonTemplate(decision.reasonCode, action),
    };
  }
}
class ProviderError extends Error {
  constructor(readonly auth: boolean) {
    super("provider_http");
  }
}
