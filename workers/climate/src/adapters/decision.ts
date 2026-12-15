import type { Decision, Clock } from "../domain/types";
import type { OptimizerContext } from "../domain/decision-context";
import { MAX_OPTIMIZER_CONTEXT_CHARS } from "../domain/decision-context";
import type { CommonHealth } from "../generated/contracts";
import type { Env } from "./ports";
import { deadline, boundedJson, object } from "./io";
import { candidateReasonTemplate } from "../domain/decision-reason";
const SYSTEM_PROMPT =
  "家庭用エアコンの運転計画者。今後60分を見通して、候補から次の一手を1つ選ぶ。優先順位は (1) 快適帯の維持 (2) 消費の小ささ（relativeEnergy）(3) 送信回数の少なさ（就寝中は特に）。安定運転を優先。室温が下がり続けている・下限に近いならhold（冷房は対称）。projectionがnullでもexpectedSteadyC（設定−offset）が帯内でtargetCに近づくならenergy_opportunityとして選んでよい。予測の差が不確かさより小さいときはholdを選ぶ。候補以外は禁止。candidateId、reasonCode、reasonJaをJSONで返す。reasonCodeはcomfort_risk、energy_opportunity、stable、insufficient_dataのいずれか。";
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
  context: Pick<OptimizerContext, "candidates">,
): Decision {
  const d = object(raw);
  if (
    Object.keys(d).sort().join(",") !== "candidateId,reasonCode,reasonJa" ||
    typeof d.candidateId !== "string" ||
    !context.candidates.some((c) => c.id === d.candidateId) ||
    typeof d.reasonCode !== "string" ||
    ![
      "comfort_risk",
      "energy_opportunity",
      "stable",
      "insufficient_data",
    ].includes(d.reasonCode) ||
    typeof d.reasonJa !== "string"
  )
    throw new Error("invalid_decision");
  return d as Decision;
}
export function decisionSchema(
  context: Pick<OptimizerContext, "candidates">,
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
export class ProviderChain {
  provider: "openai" | "workers_ai" | "rules" = "rules";
  model: string | null = null;
  attempted = false;
  constructor(
    private env: Env,
    private accounting: DecisionAccounting,
    private clock: Clock,
  ) {}
  async decide(
    context: OptimizerContext,
    signal: AbortSignal,
    fallback: () => Decision,
  ): Promise<Decision> {
    this.provider = "rules";
    this.model = null;
    this.attempted = false;
    if (
      context.candidates.every((c) => c.action === "hold") ||
      context.candidates.some(
        (c) => c.basis === "need" || c.basis === "excess" || c.basis === "band",
      )
    )
      return validateDecision(fallback(), context);
    const prompt = JSON.stringify(context);
    if (prompt.length > MAX_OPTIMIZER_CONTEXT_CHARS)
      return validateDecision(fallback(), context);
    const started = this.clock.now();
    const maxTokens = new TextEncoder().encode(prompt).length + 4096 + 1200;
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
                reasoning: { effort: "medium" },
                max_output_tokens: 1200,
                input: [
                  {
                    role: "system",
                    content: SYSTEM_PROMPT,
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
                    content: SYSTEM_PROMPT,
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
    return validateDecision(fallback(), context);
  }
  private withReason(decision: Decision, context: OptimizerContext): Decision {
    const candidate = context.candidates.find(
      (c) => c.id === decision.candidateId,
    )!;
    return {
      ...decision,
      reasonJa: candidateReasonTemplate({
        id: candidate.id,
        action: candidate.action,
        desired:
          candidate.setpointC === null
            ? null
            : {
                power: "on",
                mode: context.season,
                setpointC: candidate.setpointC,
                fan: "auto",
              },
        ...(candidate.basis === null ? {} : { basis: candidate.basis }),
        projection: candidate.projection,
      }),
    };
  }
}
class ProviderError extends Error {
  constructor(readonly auth: boolean) {
    super("provider_http");
  }
}
