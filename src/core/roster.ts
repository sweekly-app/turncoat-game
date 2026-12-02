// Roster selection: votes decide which posted echoes carry the day's guards. Seat 0 (the Captain) and the
// seats below it go to echoes in rank order, the last seat to the freshest echo, and empty seats to the night watch.
// Every seat walks the same guard on the same dice whoever holds it, so every roster of a day has the day's par.
// Pure and deterministic: the same candidates in any order give byte-identical rosters.
import { FRESH_H, HORIZON, HOUR_MS, MIN_SCORE, ROUTE_MAX, ROUTE_OVER_BASE, SCAN, echoLimit } from "./tuning.ts";
import { buildWorld, seenBy, withLightBefore, type World } from "./sim.ts";
import { solve } from "./solver.ts";
import { isWellFormedEscape } from "./route.ts";
import type { Candidate, Day, DayBase, EchoSeat, NightSeat, RosterSpec, SeatSpec, Vault } from "./types.ts";

/** Eligible candidates in rank order: score desc → ticks asc → spots asc → createdAt asc → commentId asc.
 *  Drops score < MIN_SCORE, routes over `maxN` (the day's echo limit; without a par, min(ROUTE_MAX, base + 12)),
 *  non-escapes, and later echoes by the same uid. */
export function rankCandidates(v: Vault, cands: readonly Candidate[], maxN = Math.min(ROUTE_MAX, v.base + ROUTE_OVER_BASE)): Candidate[] {
  const ok = cands.filter((c) => c.score >= MIN_SCORE && c.moves.length <= maxN && isWellFormedEscape(v, c.moves));
  ok.sort((a, b) =>
    b.score - a.score || a.moves.length - b.moves.length || a.spots - b.spots || a.createdAt - b.createdAt ||
    (a.commentId < b.commentId ? -1 : a.commentId > b.commentId ? 1 : 0));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const c of ok) {
    if (seen.has(c.uid)) continue;
    seen.add(c.uid);
    out.push(c);
    if (out.length >= SCAN) break;
  }
  return out;
}

/** The world a roster version describes (its twist included). */
export function rosterWorld(v: Vault, r: RosterSpec): World {
  return buildWorld(v, r.walkers, r.guards, r.twist ?? null);
}

/** A stored roster that can still be served: written since the guards moved on dice (it carries the day's guards). */
export function isServable(r: unknown): r is RosterSpec {
  const g = (r as RosterSpec | null)?.guards;
  return !!g && typeof g.seed === "string" && Array.isArray(g.starts) && Array.isArray((r as RosterSpec).walkers) &&
    (r as RosterSpec).walkers.length === g.starts.length;
}

/** The step off the door onto the threshold at tick 0 is safe, so a new player is never forced to Wait first. */
export const firstStepSafe = (w: World): boolean => seenBy(w, 0, w.vault.door, w.vault.threshold) === null;

/**
 * Builds a roster from the day's candidates. `now` (ms) decides who is fresh (posted within FRESH_H hours).
 * Seat 0 is the Captain and only a player echo can hold it; the last seat goes to the best fresh echo first; seats
 * no echo fills go to the night watch. The guards, and so the par, are the day's.
 */
export function selectRoster(day: DayBase, candidates: readonly Candidate[], now: number): RosterSpec {
  const { vault, knobs, guards } = day;
  const k = guards.starts.length;
  // on a generated Day the seat limit is the echo limit, par + 15 (45 at most)
  const v0 = (day as Partial<Day>).v0;
  const ranked = rankCandidates(vault, candidates, v0 ? echoLimit(v0.par) : undefined);
  const picked: Candidate[] = ranked.slice(0, Math.max(0, k - 1));
  if (k >= 1 && picked.length === k - 1) {
    const rest = ranked.slice(k - 1);
    const fresh = rest.find((c) => now - c.createdAt <= FRESH_H * HOUR_MS) ?? rest[0];
    if (fresh) picked.push(fresh);
  }
  const walkers: SeatSpec[] = Array.from({ length: k }, (_, j): SeatSpec => {
    const c = picked[j];
    if (!c) return { kind: "night", seat: j, id: `nw:${j}`, beam: knobs.beam, captain: false } satisfies NightSeat;
    const captain = j === 0;
    return { kind: "echo", seat: j, id: c.commentId, uid: c.uid, moves: c.moves, beam: captain ? knobs.captainBeam : knobs.beam, captain } satisfies EchoSeat;
  });
  const built = buildWorld(vault, walkers, guards, knobs.twist);
  const sol = solve(day.lightBefore ? withLightBefore(built) : built);
  if (!sol) throw new Error("roster unsolvable"); // unreachable: the generator checked the day's guards
  const cap = walkers[0]?.kind === "echo" ? walkers[0].uid : null;
  return { P: HORIZON, par: sol.par, base: vault.base, captain: cap, walkers, ...(knobs.twist ? { twist: knobs.twist } : {}), guards };
}

/** Canonical bytes of a roster (key order fixed), for "write a new version only when it differs". */
export function rosterSignature(r: RosterSpec): string {
  return JSON.stringify({
    P: r.P, par: r.par, base: r.base, captain: r.captain, ...(r.twist ? { twist: r.twist } : {}),
    walkers: r.walkers.map((s) => s.kind === "echo"
      ? { kind: s.kind, seat: s.seat, id: s.id, uid: s.uid, moves: s.moves, beam: s.beam, captain: s.captain }
      : { kind: s.kind, seat: s.seat, id: s.id, beam: s.beam, captain: s.captain }),
    guards: { seed: r.guards.seed, starts: r.guards.starts.map((g) => ({ cell: g.cell, face: g.face })) },
  });
}
/** Whether the roster job should store `next`, and under which version number (0 for the first). */
export function planRosterWrite(last: { version: number; roster: RosterSpec } | null, next: RosterSpec): { write: boolean; version: number } {
  if (!last) return { write: true, version: 0 };
  if (rosterSignature(last.roster) === rosterSignature(next)) return { write: false, version: last.version };
  return { write: true, version: last.version + 1 };
}

/** The version a player is served: the one frozen on their first "Break in" today, else the latest. */
export function servedVersion(frozen: number | null | undefined, latest: number): number {
  return frozen ?? latest;
}
