// The preview's ?day= parameter (local preview only): a post number, or a weekday name. Shared by the preview
// server and the preview client stub, so both resolve a day to the same post.
import { weekdayOf } from "../src/core/daily.ts";

/** The post number the preview treats as today. */
export const TODAY_N = 12;
const NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** ISO date (UTC) of a day `d` days after `iso`. */
const addDays = (iso: string, d: number): string => new Date(Date.parse(iso + "T00:00:00Z") + d * 86_400_000).toISOString().slice(0, 10);
export const todayIso = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);
/** The date of preview post n: today is post TODAY_N, post n is n - TODAY_N days away. */
export const previewDate = (n: number, today = todayIso()): string => addDays(today, n - TODAY_N);

/**
 * "7" -> 7; "monday", "Mon", "mon." -> the latest post up to today that falls on that weekday; anything else ->
 * TODAY_N. Numbers are clamped to 1..999.
 */
export function resolveDay(q: string | null | undefined, today = todayIso()): number {
  const s = (q ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (/^\d+$/.test(s)) return Math.max(1, Math.min(999, Number(s)));
  if (s.length >= 2) {
    const wd = NAMES.findIndex((n) => n.startsWith(s));
    if (wd >= 0) for (let n = TODAY_N; n > TODAY_N - 7 && n >= 1; n--) if (weekdayOf(previewDate(n, today)) === wd) return n;
  }
  return TODAY_N;
}
