// BFS over (cell, t, hasGem) for t < P (HORIZON): at most 49 × 120 × 2 = 11,760 states, 5 moves each.
// Same rule as seenBy: rejects steps onto a tile lit at t+1 and swaps (light at t does not count); never steps past tick P - 2 (a run is
// sent home there). The start is (door, 0, 0), the goal is the door with the gem.
import { CELLS, RETURN_SLACK, RETURN_SHARE_MAX, RETURN_WAIT_MAX, FORK_ROUTE_MAX } from "./tuning.ts";
import { MOVES, stepCell, moveBetween } from "./grid.ts";
import type { World } from "./sim.ts";

export interface Solution {
  /** Minimum ticks for this roster. */
  readonly par: number;
  readonly moves: string;
  /** Cells c_0 = door … c_par = door. */
  readonly cells: readonly number[];
}

/** Precomputed swap table: swapTo[c*49 + to] lists `from` cells that a guard vacates (to -> from) between c and c+1. */
function swapTable(w: World): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let c = 0; c + 1 < w.P; c++) {
    const c1 = c + 1;
    for (const wk of w.walkers) {
      const a = wk.pos[c], b = wk.pos[c1];
      if (a === b) continue;
      const key = c * CELLS + a;
      const list = out.get(key);
      if (list) list.push(b); else out.set(key, [b]);
    }
  }
  return out;
}

interface Search {
  readonly dist: Int16Array;
  readonly parent: Int32Array;
  readonly goal: number;
  readonly par: number;
}

const key = (p: number, c: number, g: number) => ((c * CELLS) + p) * 2 + g;

/** Can the player step p -> p2 between phase c and c+1 without being seen? */
function makeSafe(w: World) {
  const swaps = swapTable(w), door = w.vault.door, P = w.P;
  return (p: number, c: number, p2: number): boolean => {
    if (c + 2 >= P) return false; // the shift ends: no step reaches tick P - 1
    if (p2 === door) return true;
    const c2 = c + 1;
    if (w.lit[c2 * CELLS + p2]) return false;
    if (p2 !== p) {
      if (w.lightBefore && w.lit[c * CELLS + p2]) return false; // generator 1–5 only (World.lightBefore)
      const list = swaps.get(c * CELLS + p2);
      if (list && list.includes(p)) return false;
    }
    return true;
  };
}

function search(w: World, from = w.vault.door, t0 = 0, gem0 = false): Search | null {
  const P = w.P, door = w.vault.door, gemCell = w.vault.gem, walls = w.vault.walls;
  const safe = makeSafe(w);
  const size = CELLS * P * 2;
  const dist = new Int16Array(size).fill(-1);
  const parent = new Int32Array(size).fill(-1);
  if (t0 < 0 || t0 >= P) return null;
  const k0 = key(from, t0, gem0 || from === gemCell ? 1 : 0);
  dist[k0] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = k0;
  while (head < tail) {
    const k = q[head++];
    const g = k & 1, rest = k >> 1, p = rest % CELLS, c = (rest / CELLS) | 0;
    const c2 = c + 1;
    if (c2 >= P) continue;
    for (let m = 0; m < 5; m++) {
      const p2 = stepCell(walls, p, m);
      if (p2 < 0 || !safe(p, c, p2)) continue;
      const g2 = g || p2 === gemCell ? 1 : 0;
      const k2 = key(p2, c2, g2);
      if (dist[k2] >= 0) continue;
      dist[k2] = dist[k] + 1;
      parent[k2] = k;
      if (p2 === door && g2) return { dist, parent, goal: k2, par: dist[k2] };
      q[tail++] = k2;
    }
  }
  return null;
}

const cellOfKey = (k: number) => (k >> 1) % CELLS;

function toMoves(cells: readonly number[]): string {
  let s = "";
  for (let i = 1; i < cells.length; i++) s += MOVES[moveBetween(cells[i - 1], cells[i])];
  return s;
}

/** Par and one shortest escape, or null when the roster seals the vault. */
export function solve(w: World): Solution | null {
  const s = search(w);
  if (!s) return null;
  const cells: number[] = [];
  for (let k = s.goal; k !== -1; k = s.parent[k]) cells.push(cellOfKey(k));
  cells.reverse();
  return { par: s.par, moves: toMoves(cells), cells };
}

/**
 * Up to `limit` distinct shortest escapes, spread out: the first found, then each next one the most different
 * (in cells per tick) from those already picked. Enumerates at most `cap` shortest paths.
 */
export function shortestRoutes(w: World, limit: number, cap = 400): string[] {
  const s = search(w);
  if (!s || limit <= 0) return [];
  const P = w.P, walls = w.vault.walls, gemCell = w.vault.gem;
  const safe = makeSafe(w);
  const found: number[][] = [];
  const path: number[] = [];
  // walk backwards from the goal through predecessors one layer closer to the start
  const back = (k: number): void => {
    if (found.length >= cap) return;
    path.push(cellOfKey(k));
    const d = s.dist[k];
    if (d === 0) { found.push([...path].reverse()); path.pop(); return; }
    const g = k & 1, rest = k >> 1, p = rest % CELLS, c = (rest / CELLS) | 0;
    const cp = c === 0 ? P - 1 : c - 1;
    for (let m = 0; m < 5; m++) {
      const pp = stepCell(walls, p, m); // moves are reversible: pp -> p is the opposite move (or a wait)
      if (pp < 0) continue;
      for (const gp of g ? (p === gemCell ? [0, 1] : [1]) : [0]) {
        if (gp === 0 && g === 1 && p !== gemCell) continue;
        const kp = key(pp, cp, gp);
        if (s.dist[kp] !== d - 1 || !safe(pp, cp, p)) continue;
        if (pp === w.vault.door && gp === 1) continue; // the run would already have ended
        back(kp);
      }
    }
    path.pop();
  };
  back(s.goal);
  const picked: number[][] = [found[0]];
  while (picked.length < limit) {
    let best: number[] | null = null, bestD = 0;
    for (const f of found) {
      const dmin = Math.min(...picked.map((p) => f.reduce((n, c, i) => n + (c !== p[i] ? 1 : 0), 0)));
      if (dmin > bestD) { bestD = dmin; best = f; }
    }
    if (!best) break;
    picked.push(best);
  }
  return picked.map(toMoves);
}

export interface ReturnWay {
  /** The first cell off the gem. */
  readonly first: number;
  /** Waits on the gem before that step. */
  readonly waits: number;
  /** Ticks from the pickup tick to the door. */
  readonly ret: number;
  /** The route's cells after the gem (door and threshold excluded). */
  readonly cells: readonly number[];
}
export interface ReturnFork {
  /** Pickup tick of the par run. */
  readonly tg: number;
  /** Fastest way home from the gem at tg. */
  readonly best: number;
  /** The best way home through each open neighbour of the gem (escapes only), fastest first. */
  readonly ways: readonly ReturnWay[];
  /** A distinct pair of ways, both within `slack` of best and within `max` ticks overall; null when none. */
  readonly fork: readonly [ReturnWay, ReturnWay] | null;
}

/**
 * Ticks home with the gem from every (cell, phase): one backward BFS from the door at every phase (round 12: the fork
 * check used about 17 forward searches per roster, 0.5 s on a slow day). -1 = no unseen way home. Same step rules as
 * search(); a run never passes through the door (reaching it with the gem ends the run).
 */
function homeDist(w: World): Int16Array {
  const P = w.P, door = w.vault.door, walls = w.vault.walls;
  const safe = makeSafe(w);
  const dist = new Int16Array(CELLS * P).fill(-1);
  const q = new Int32Array(CELLS * P);
  let head = 0, tail = 0;
  for (let c = 0; c < P; c++) { dist[c * CELLS + door] = 0; q[tail++] = c * CELLS + door; }
  while (head < tail) {
    const k = q[head++];
    const p2 = k % CELLS, c2 = (k / CELLS) | 0;
    if (c2 === 0) continue;
    const c = c2 - 1;
    for (let m = 0; m < 5; m++) {
      const p = stepCell(walls, p2, m); // moves are reversible: p -> p2 is the opposite move (or a wait)
      if (p < 0 || p === door) continue;
      const kp = c * CELLS + p;
      if (dist[kp] >= 0 || !safe(p, c, p2)) continue;
      dist[kp] = dist[k] + 1;
      q[tail++] = kp;
    }
  }
  return dist;
}

/**
 * The return fork (round 12): after the gem, is the way home a choice? From the gem at the par run's pickup tick tg,
 * for each open neighbour n and 0..waitMax waits on the gem first, the fastest unseen way home through n. Two ways
 * are distinct when they leave the gem by different cells and share at most shareMax of the smaller route's cells.
 * Null when the roster has no escape. `sol`: the roster's solve() result, when the caller has it.
 */
export function returnFork(w: World, opts: { slack: number; shareMax: number; waitMax: number; max: number }, sol: Solution | null = solve(w)): ReturnFork | null {
  if (!sol) return null;
  const gem = w.vault.gem, door = w.vault.door, thr = w.vault.threshold, walls = w.vault.walls, P = w.P;
  const tg = sol.cells.indexOf(gem);
  const safe = makeSafe(w);
  const ph = (t: number) => (t < 0 ? 0 : t >= P ? P - 1 : t);
  const home = homeDist(w);
  const at = (p: number, t: number) => home[ph(t) * CELLS + p];
  const best = at(gem, tg);
  if (best < 0) return null;
  /** One shortest way home from (p, t): its cells, door, threshold and gem left out. */
  const routeCells = (p: number, t: number): number[] => {
    const out = new Set<number>();
    for (let d = at(p, t); p !== door && d > 0; d--, t++) {
      if (p !== thr && p !== gem) out.add(p);
      let next = -1;
      for (let m = 0; m < 5 && next < 0; m++) {
        const j = stepCell(walls, p, m);
        if (j >= 0 && safe(p, ph(t), j) && (j === door || at(j, t + 1) === d - 1)) next = j;
      }
      p = next;
    }
    return [...out];
  };
  const ways: ReturnWay[] = [];
  for (let m = 0; m < 4; m++) {
    const n = stepCell(walls, gem, m);
    if (n < 0) continue;
    let pick: ReturnWay | null = null;
    for (let k = 0; k <= opts.waitMax; k++) {
      if (k > 0 && !safe(gem, ph(tg + k - 1), gem)) break; // the k-th wait on the gem is seen
      if (!safe(gem, ph(tg + k), n)) continue;
      const left = n === door ? 0 : at(n, tg + k + 1);
      if (left < 0) continue;
      const ret = k + 1 + left;
      if (!pick || ret < pick.ret) pick = { first: n, waits: k, ret, cells: routeCells(n, tg + k + 1) };
    }
    if (pick) ways.push(pick);
  }
  ways.sort((a, c) => a.ret - c.ret || a.first - c.first);
  let fork: ReturnFork["fork"] = null;
  const good = ways.filter((x) => x.ret <= best + opts.slack && tg + x.ret <= opts.max);
  outer: for (let i = 0; i < good.length; i++) for (let j = i + 1; j < good.length; j++) {
    const a = good[i], c = good[j];
    const shared = a.cells.filter((x) => c.cells.includes(x)).length;
    if (shared <= opts.shareMax * Math.min(a.cells.length, c.cells.length)) { fork = [a, c]; break outer; }
  }
  return { tg, best, ways, fork };
}

/** The round-12 day rule on one roster world: two distinct ways home from the gem, with the tuning.ts numbers. */
export function forkHolds(w: World, sol?: Solution | null): boolean {
  return returnFork(w, { slack: RETURN_SLACK, shareMax: RETURN_SHARE_MAX, waitMax: RETURN_WAIT_MAX, max: FORK_ROUTE_MAX }, sol === undefined ? solve(w) : sol)?.fork != null;
}
