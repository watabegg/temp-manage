import type { SettingsValues } from "./types";
const DAY = 86_400_000,
  JST = 9 * 3_600_000;
const minutes = (s: string): number =>
  Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
export function sleepWindow(
  now: number,
  settings: SettingsValues,
): {
  nightId: string;
  start: number;
  end: number;
  leaseEnd: number;
  active: boolean;
} {
  const startMinute = minutes(settings.sleep.start),
    endMinute = minutes(settings.sleep.end);
  const day = Math.floor((now + JST) / DAY) * DAY - JST;
  let start = day + startMinute * 60_000;
  let end = day + endMinute * 60_000 + (endMinute <= startMinute ? DAY : 0);
  if (now < start) {
    start -= DAY;
    end -= DAY;
  }
  return {
    nightId: new Date(start + JST).toISOString().slice(0, 10),
    start,
    end,
    leaseEnd: end + 3_600_000,
    active: now >= start && now < end,
  };
}
