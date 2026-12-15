import type { EventsDecision, CommonReasonCode } from "../generated/contracts";

export const MAX_REASON_LENGTH = 120;
// This is a minimal character/length check, not a semantic language validator.
export function usableJapaneseReason(text: string): boolean {
  return (
    text.length >= 4 &&
    text.length <= MAX_REASON_LENGTH &&
    !/[\p{Cc}\p{Cf}\uFFFD]/u.test(text) &&
    (text.match(/[ぁ-んァ-ヶ]/g)?.length ?? 0) >= 2 &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Common}]+$/u.test(
      text,
    )
  );
}
export function decisionReasonTemplate(
  code: CommonReasonCode,
  action: EventsDecision["action"],
  gate?: EventsDecision["gate"],
): string {
  if (gate === "cancelled")
    return "判断中に実行条件を確認できなくなったため見送りました。";
  if (gate === "cooldown") return "前回の判断から10分以内のため見送りました。";
  if (gate === "paused") return "一時停止中のため見送りました。";
  if (gate === "monitor") return "観測のみのため見送りました。";
  if (gate === "permission") return "在宅を確認できないため見送りました。";
  if (action === "set")
    return "快適な温度を保つため、エアコンの設定変更を判断しました。";
  if (action === "off")
    return code === "energy_opportunity"
      ? "快適帯を保てる予測のため、省エネの停止を判断しました。"
      : "過剰な冷暖房を抑えるため、停止を判断しました。";
  return code === "insufficient_data"
    ? "判断に必要な条件がそろわないため、現在の指示を維持します。"
    : "現在の指示を維持します。";
}
export function displayedDecisionReason(d: EventsDecision): string {
  return d.provider === "workers_ai" || !usableJapaneseReason(d.reasonJa)
    ? decisionReasonTemplate(d.reasonCode, d.action, d.gate)
    : d.reasonJa;
}
