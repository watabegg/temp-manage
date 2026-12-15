import type { EventsDecision, CommonReasonCode } from "../generated/contracts";
import type { Candidate, Suppression } from "./types";
import { MINUTE } from "./types";

export function suppressionReasonTemplate(s: Suppression): string {
  if (s.reason === "no_response")
    return "エアコンの反応を確認できないため、これ以上は強めません。";
  const reasons: Record<Suppression["reason"], string> = {
    sleep_off: "就寝中の停止条件がそろわないため待機中",
    permission: "在宅確認待ち",
    paused: "一時停止中",
    monitor: "観測のみ",
    sensor_unavailable: "センサー利用不可のため待機中",
    capability_unverified: "機器条件の確認待ち",
    dwell: "帯外の継続確認のため待機中",
    outcome_unknown: "前回の操作結果が不明のため待機中",
    command_interval: "指示間隔のため待機中",
    off_reassert_interval: "停止の再送間隔のため待機中",
    setpoint_limit: "快適帯内に設定できる温度がないため待機中",
    on_limit: "1時間の操作上限のため待機中",
    off_limit: "1時間の停止上限のため待機中",
    no_response: "エアコンの反応を確認できないため、これ以上は強めません。",
  };
  const conditions: Partial<Record<Suppression["reason"], string>> = {
    setpoint_limit: "快適帯の見直し後に再開",
    permission: "在宅確認後に再開",
    paused: "一時停止の解除後に再開",
    monitor: "自動運転への変更後に再開",
    sensor_unavailable: "有効な取得後に再開",
    capability_unverified: "機器条件の確認後に再開",
  };
  const release =
    s.resumeAt === null
      ? (conditions[s.reason] ?? "条件成立後に再開")
      : new Date(s.resumeAt + 9 * 60 * MINUTE).toISOString().slice(11, 16) +
        " 再開";
  return `${reasons[s.reason]}（${release}）`;
}

/** Render only deterministic candidate facts; never render model free text. */
export function candidateReasonTemplate(
  candidate: Candidate,
  gate?: EventsDecision["gate"],
): string {
  if (candidate.suppression)
    return suppressionReasonTemplate(candidate.suppression);
  const desired = candidate.desired;
  const planned = gate && gate !== "validated";
  if (candidate.id === "off" && candidate.basis === "energy")
    return planned
      ? "しばらく帯内に収まる見込みのため停止する判断です。"
      : "しばらく帯内に収まる見込みのため停止します。";
  if (planned && candidate.id === "off") return "停止する判断です。";
  if (planned && candidate.id === "on" && desired)
    return `${desired.mode === "heat" ? "暖房" : "冷房"}を${desired.setpointC}℃で入れる判断をしました。`;
  if (desired && candidate.id === "on")
    return `${desired.mode === "heat" ? "暖房" : "冷房"}を${desired.setpointC}℃で入れます。`;
  if (desired && candidate.id === "steady")
    return planned
      ? `設定温度を${desired.setpointC}℃に整える判断をしました。`
      : `設定温度を${desired.setpointC}℃に整えます。`;
  if (desired && (candidate.id === "stronger" || candidate.id === "weaker")) {
    const up = (candidate.id === "stronger") === (desired.mode === "heat");
    const change = `設定温度を${desired.setpointC}℃に${up ? "上げ" : "下げ"}`;
    return planned ? `${change}る判断をしました。` : `${change}ます。`;
  }
  if (candidate.id === "off") return "停止します。";
  return decisionReasonTemplate("stable", "hold");
}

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
      ? "しばらく帯内に収まる見込みのため停止します。"
      : "過剰な冷暖房を抑えるため、停止を判断しました。";
  return code === "insufficient_data"
    ? "判断に必要な条件がそろわないため、現在の指示を維持します。"
    : "現在の指示を維持します。";
}
export function displayedDecisionReason(
  d: EventsDecision,
  candidate?: Candidate,
): string {
  if (
    candidate &&
    (!d.gate ||
      d.gate === "validated" ||
      d.gate === "shadow" ||
      d.gate === "disarmed" ||
      d.gate === "busy")
  )
    return candidateReasonTemplate(candidate, d.gate);
  return decisionReasonTemplate(d.reasonCode, d.action, d.gate);
}
