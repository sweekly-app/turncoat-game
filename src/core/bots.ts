// Reference players for the generator guarantees and dev/stats.ts.
import { CAUTIOUS_MAX_TICKS } from "./tuning.ts";
import { MOVES, WAIT, bfsDist, stepCell } from "./grid.ts";
import { walkCells } from "./walkers.ts";
import { seenBy, isLit, newRun, stepRun, type Spot, type World } from "./sim.ts";
import { threatened } from "./guards.ts";
import type { Vault } from "./types.ts";

/** One fixed shortest leg a -> b (first shortest step in U R D L order). */
function leg(v: Vault, a: number, b: number): string {
  const d = bfsDist(v.walls, b);
  let cur = a, s = "";
  while (cur !== b) {
    for (let m = 0; m < 4; m++) {
      const j = stepCell(v.walls, cur, m);
      if (j >= 0 && d[j] === d[cur] - 1) { cur = j; s += MOVES[m]; break; }
    }
  }
  return s;
}

/** The naive player's route: the shortest way to the gem and straight back, ignoring every walker. */
export function naiveRoute(v: Vault): string {
  return leg(v, v.door, v.gem) + leg(v, v.gem, v.door);
}

/** Plays a route blindly. `at` = the 1-based move on which the player is first seen. */
export function playRoute(w: World, moves: string): { seen: boolean; at: number; spot: Spot | null } {
  const cells = walkCells(w.vault, moves);
  if (!cells) throw new Error("route not walkable");
  for (let t = 0; t < moves.length; t++) {
    const spot = seenBy(w, t, cells[t], cells[t + 1]);
    if (spot) return { seen: true, at: t + 1, spot };
  }
  return { seen: false, at: 0, spot: null };
}

export interface BotResult {
  readonly escaped: boolean;
  readonly ticks: number;
  readonly moves: string;
  readonly reason: "escaped" | "timeout";
  /** Times caught on the way. */
  readonly seen: number;
}

/**
 * The reasoning player: it sees only the light of now, as a player does, and reads which tiles a guard could
 * light next round (threatened). It takes a move whose tile is out of every guard's reach next round when one
 * exists (only the light after the move catches); among equals, closer to the gem (then the door) beats
 * waiting beats backing off, ties in U R D L W order. When caught it starts again from the door, as a player does.
 * It fails after `maxTicks` ticks in all.
 */
export function cautiousBot(w: World, maxTicks = CAUTIOUS_MAX_TICKS): BotResult {
  const v = w.vault;
  const dG = bfsDist(v.walls, v.gem), dD = bfsDist(v.walls, v.door);
  let r = newRun(w);
  for (let n = 0; n < maxTicks; n++) {
    const d = r.gem ? dD : dG;
    const th = threatened(w, r.t);
    let best = -1, bestV = Infinity;
    for (let m = 0; m <= WAIT; m++) {
      const j = stepCell(v.walls, r.pos, m);
      if (j < 0) continue;
      const lightNow = w.lightBefore === true && j !== r.pos && j !== v.door && isLit(w, r.t, j); // generator 1–5 only
      const risk = j === v.door ? 0 : lightNow ? 2 : th.has(j) ? 1 : 0;
      const val = risk * 1000 + d[j] * 10 + (m === WAIT ? 5 : 0);
      if (val < bestV) { bestV = val; best = m; }
    }
    const res = stepRun(w, r, MOVES[best]);
    r = res.state;
    if (r.escaped) return { escaped: true, ticks: r.t, moves: r.moves, reason: "escaped", seen: r.spots };
  }
  return { escaped: false, ticks: maxTicks, moves: r.moves, reason: "timeout", seen: r.spots };
}

/**
 * The fastest escape that only ever takes a shortest-path step (toward the gem, then toward the door) or waits: never a detour.
 * Returns its length in ticks, or -1 when no such escape exists within the horizon.
 */
export function directWaitEscape(w: World): number {
  const v = w.vault;
  const dg = bfsDist(v.walls, v.gem), dd = bfsDist(v.walls, v.door);
  let cur = new Set<number>([v.door * 2]);
  for (let t = 0; t < w.P - 2 && cur.size; t++) {
    const next = new Set<number>();
    for (const s of cur) {
      const c = s >> 1, ph = s & 1, tgt = ph ? dd : dg;
      const opts = [c];
      for (let m = 0; m < 4; m++) { const n = stepCell(v.walls, c, m); if (n >= 0 && tgt[n] === tgt[c] - 1) opts.push(n); }
      for (const n of opts) {
        if (seenBy(w, t, c, n)) continue;
        const nph = ph || n === v.gem ? 1 : 0;
        if (nph && n === v.door) return t + 1;
        next.add(n * 2 + nph);
      }
    }
    cur = next;
  }
  return -1;
}

/**
 * The fastest escape by a
 * reader who only ever takes a move that is safe by reading one turn ahead (never onto a tile some
 * guard could light next turn; threatened() is a superset of the real light, so such a run is never caught).
 * Returns its length in ticks, or -1 when no such escape exists within `maxT`.
 */
export function carefulEscape(w: World, maxT = w.P - 2): number {
  const v = w.vault;
  let cur = new Set<number>([v.door * 2]);
  for (let t = 0; t < maxT && cur.size; t++) {
    const th = threatened(w, t);
    const next = new Set<number>();
    for (const s of cur) {
      const c = s >> 1, ph = s & 1;
      for (let m = 0; m <= WAIT; m++) {
        const j = stepCell(v.walls, c, m);
        if (j < 0) continue;
        if (j !== v.door && ((w.lightBefore && j !== c && isLit(w, t, j)) || th.has(j))) continue;
        const nph = ph || j === v.gem ? 1 : 0;
        if (nph && j === v.door) return t + 1;
        next.add(j * 2 + nph);
      }
    }
    cur = next;
  }
  return -1;
}
