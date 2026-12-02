// Result, share and comment text. The share line is spoiler-free; the route glyph only ever appears inside
// a Reddit spoiler (>!…!<) in the comment that nominates the echo.
// Score = ticks + seen: every time a guard sees you costs one tick on your score (review round 1, "par teeth").
// Par is unchanged: the solver's clean escape, so a run is on par only when it is that short and never seen.
import { routeGlyph } from "./route.ts";

export interface ResultInfo {
  readonly ticks: number;
  readonly par: number;
  readonly spots: number;
}

/** The score: ticks plus one per time you were seen. Lower is better; par is the best possible score. */
export const scoreOf = (r: Pick<ResultInfo, "ticks" | "spots">): number => r.ticks + r.spots;

/** True when `a` is a better result than `b`: a lower score, then fewer times seen. */
export const betterResult = (a: Pick<ResultInfo, "ticks" | "spots">, b: Pick<ResultInfo, "ticks" | "spots">): boolean =>
  scoreOf(a) < scoreOf(b) || (scoreOf(a) === scoreOf(b) && a.spots < b.spots);

/** "17 ticks + 2 caught = 19 · par 16", "17 ticks · never caught · par 16" or "16 ticks · never caught · On par". */
export function resultLine(r: ResultInfo): string {
  const s = scoreOf(r);
  if (r.spots) return `${r.ticks} ticks + ${r.spots} caught = ${s} · par ${r.par}`;
  return `${r.ticks} ticks · never caught · ${s === r.par ? "On par" : `par ${r.par}`}`;
}

/** Par label on the score: "On par" or "+d". */
export const parLabel = (r: ResultInfo): string => {
  const d = scoreOf(r) - r.par;
  return d <= 0 ? "On par" : `+${d}`;
};

/** Spoiler-free share line: "Turncoat #12 · 17 ticks + 2 caught = 19 · par 16". */
export function shareLine(r: ResultInfo & { readonly post: number }): string {
  return `Turncoat #${r.post} · ${resultLine(r)}`;
}

/** The "Post my echo" comment: result line, the route glyph in a spoiler, and the echo code. */
export function commentText(r: ResultInfo & { readonly post: number; readonly moves: string; readonly code: string }): string {
  return `Escaped #${r.post} · ${resultLine(r)}\n\n>!${routeGlyph(r.moves)}!<\n\necho ${r.code}`;
}

/**
 * Where a result ranks among this post's other stored results (each {ticks, spots, par}): the share of them it
 * beats on score over par (players can face different roster versions, so par is the fair baseline). Null when
 * there are no other results or it beats none of them: the end card then shows nothing, never an invented number.
 */
export function rankAmong(mine: ResultInfo, others: readonly ResultInfo[]): { beaten: number; of: number; pct: number } | null {
  if (!others.length) return null;
  const key = (r: ResultInfo) => scoreOf(r) - r.par;
  const k = key(mine);
  const beaten = others.filter((o) => key(o) > k).length;
  if (!beaten) return null;
  return { beaten, of: others.length, pct: Math.floor((100 * beaten) / others.length) };
}

/** "Faster than 62% of today's thieves" (or "of #12's thieves" on an archive post). */
export function rankLine(rank: { pct: number } | null, archivePost?: number): string | null {
  if (!rank) return null;
  if (rank.pct >= 100) return `Best score ${archivePost ? `on #${archivePost}` : "today"} so far`;
  return `Faster than ${rank.pct}% of ${archivePost ? `#${archivePost}'s` : "today's"} thieves`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The live catch record on an echo comment: "No thieves caught yet", or
 * "Caught 7 thieves so far · on watch since 14:05 UTC". `since` is when the echo first joined the watch (ms);
 * the date is added ("on watch since 4 Dec 09:10 UTC") when that is not the post's own date (ISO "YYYY-MM-DD").
 * It states a count; it never asks for votes.
 */
export function catchLine(caught: number, since: number | null, postDate: string): string {
  if (caught <= 0) return "No thieves caught yet";
  let line = `Caught ${caught} ${caught === 1 ? "thief" : "thieves"} so far`;
  if (since !== null && Number.isFinite(since)) {
    const d = new Date(since);
    const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
    const sameDay = d.toISOString().slice(0, 10) === postDate;
    line += ` · on watch since ${sameDay ? time : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${time}`}`;
  }
  return line;
}
