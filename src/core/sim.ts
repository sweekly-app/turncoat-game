// The world (a vault plus the day's guards) and the tick rules.
// Ticks are absolute: the player starts on the door at t = 0. Guards follow the day's dice (guards.ts) for HORIZON
// ticks; the board shows the light of now, and a thief is caught only by the light as it is after their move.
import { CELLS, GEM_OPEN, GEM_GAP, FLICKER_EVERY, HORIZON, type TwistId } from "./tuning.ts";
import { MOVES, stepCell, moveIndex } from "./grid.ts";
import { guardPaths, guardLight } from "./guards.ts";
import { backBeam, isDarkTick } from "./twists.ts";
import type { GuardPlan, Move, SeatSpec, Vault } from "./types.ts";

export interface CompiledWalker {
  readonly seat: SeatSpec;
  /** Cell at tick t is pos[t] (t < P). */
  readonly pos: Int16Array;
  readonly face: Int8Array;
  readonly light: readonly (readonly number[])[];
}

export interface World {
  readonly vault: Vault;
  /** Ticks computed (HORIZON): a run is sent home before it reaches P - 1. */
  readonly P: number;
  readonly walkers: readonly CompiledWalker[];
  /** lit[t * 49 + cell] = 1 when some guard lights the cell at tick t. */
  readonly lit: Uint8Array;
  /** The day's named twist, already folded into `light` and `lit`. */
  readonly twist: TwistId | null;
  /** Generator 1–5 only, while a day is generated (never in play): the detection rule those posts were made with,
   *  which also caught a step into a tile lit at t. It keeps their vault and guards byte-identical (M4). */
  readonly lightBefore?: true;
}

/** The same world under the old detection rule, for generating a post made by generator 1–5 (see World.lightBefore). */
export const withLightBefore = (w: World): World => ({ ...w, lightBefore: true });

/** Who saw the player, and how. */
export interface Spot {
  /** Seat index of the guard (lowest seat wins). */
  readonly seat: number;
  /** True when seen by passing through the guard rather than by light. */
  readonly swap: boolean;
  /** The cell where the player was seen (where they tried to end the tick). */
  readonly cell: number;
}

const clampT = (t: number, P: number) => (t < 0 ? 0 : t >= P ? P - 1 : t);

/**
 * Compiles seats (in seat order) over a vault with the day's guards: seat i walks guard i of `guards`. The twist
 * changes only the light: Two-faced adds the tile(s) behind each guard, Flicker leaves only each guard's own tile lit
 * on the dark ticks. A guard's light stops at walls, the door and the other guards.
 */
export function buildWorld(vault: Vault, seats: readonly SeatSpec[], guards: GuardPlan, twist: TwistId | null = null, P = HORIZON): World {
  if (seats.length !== guards.starts.length) throw new Error("one guard per seat");
  if (twist === "flicker" && P % FLICKER_EVERY !== 0) throw new Error("a Flicker world needs P divisible by 3");
  const back = backBeam(twist);
  const paths = guardPaths(vault, guards, P);
  const lit = new Uint8Array(P * CELLS);
  const lights: number[][][] = seats.map(() => []);
  for (let t = 0; t < P; t++) {
    const dark = isDarkTick(twist, t);
    const here = paths.map((p) => p.pos[t]);
    seats.forEach((seat, i) => {
      const block = new Set(here.filter((_, j) => j !== i));
      const cells = guardLight(vault, here[i], paths[i].face[t], dark ? 0 : seat.beam, dark ? 0 : back, block);
      lights[i].push(cells);
      for (const c of cells) lit[t * CELLS + c] = 1;
    });
  }
  const walkers = seats.map((seat, i): CompiledWalker => ({ seat, pos: paths[i].pos, face: paths[i].face, light: lights[i] }));
  return { vault, P, walkers, lit, twist };
}

/** True when the lanterns are dark at absolute tick t (Flicker days): the board can say "dark next tick". */
export const darkAt = (w: World, t: number): boolean => isDarkTick(w.twist, t);

export interface WalkerView {
  readonly seat: number;
  readonly kind: "echo" | "night";
  readonly id: string;
  readonly captain: boolean;
  readonly cell: number;
  /** 0 Up, 1 Right, 2 Down, 3 Left. */
  readonly face: number;
  /** Always false since the guards moved on dice (guards never stand on the door); kept for the board's drawing code. */
  readonly hooded: boolean;
  /** Cells this guard lights at tick t. */
  readonly light: readonly number[];
}

/** Every guard at absolute tick t (only now: what the guards do next is on the dice, never shown). */
export function walkersAt(w: World, t: number): WalkerView[] {
  const c = clampT(t, w.P);
  return w.walkers.map((wk) => ({
    seat: wk.seat.seat, kind: wk.seat.kind, id: wk.seat.id, captain: wk.seat.captain,
    cell: wk.pos[c], face: wk.face[c], hooded: false, light: wk.light[c],
  }));
}

/** Cells lit at tick t: the light the board shows. */
export function litAt(w: World, t: number): number[] {
  const base = clampT(t, w.P) * CELLS, out: number[] = [];
  for (let i = 0; i < CELLS; i++) if (w.lit[base + i]) out.push(i);
  return out;
}

export const isLit = (w: World, t: number, cell: number): boolean => w.lit[clampT(t, w.P) * CELLS + cell] === 1;

/**
 * The guard whose light covered `cell` at tick t and left it at t+1, so a player ending a move there is safe; null when the tile was not lit now, is still lit after the move, is the door, or the post uses the old
 * light-of-now rule. The client names this guard in a "turned away: safe" line.
 */
export function turnedAway(w: World, t: number, cell: number): number | null {
  if (w.lightBefore || cell === w.vault.door || !isLit(w, t, cell) || isLit(w, t + 1, cell)) return null;
  const c0 = clampT(t, w.P);
  for (const wk of w.walkers) if (wk.light[c0].includes(cell)) return wk.seat.seat;
  return null;
}

/**
 * Detection for a player moving from `from` at tick t to `to` at t+1 (what counts is the tile as it is
 * after the move, never as it was): seen if `to` is lit at t+1 (light swings onto the player, or the player ends on a
 * guard's tile: a guard always lights its own tile) or on a swap with a guard. A tile lit at t that is dark at t+1 is
 * safe. Never seen on the door. Returns the lowest seat that sees the player (light first, then a swap), or null.
 */
export function seenBy(w: World, t: number, from: number, to: number): Spot | null {
  if (to === w.vault.door) return null;
  const c0 = clampT(t, w.P), c1 = clampT(t + 1, w.P);
  if (w.lightBefore) return seenBefore(w, c0, c1, from, to);
  if (w.lit[c1 * CELLS + to]) {
    for (const wk of w.walkers) if (wk.light[c1].includes(to)) return { seat: wk.seat.seat, swap: false, cell: to };
  }
  if (from !== to) {
    for (const wk of w.walkers) if (wk.pos[c0] === to && wk.pos[c1] === from) return { seat: wk.seat.seat, swap: true, cell: to };
  }
  return null;
}

/** The rule of generator 1–5 (until the light rule changed), kept verbatim for generating their days: also seen when `to` is lit at t. */
function seenBefore(w: World, c0: number, c1: number, from: number, to: number): Spot | null {
  const now = to !== from && w.lit[c0 * CELLS + to] === 1;
  if (!now && !w.lit[c1 * CELLS + to]) {
    for (const wk of w.walkers) if (wk.pos[c0] === to && wk.pos[c1] === from && from !== to) return { seat: wk.seat.seat, swap: true, cell: to };
    return null;
  }
  for (const wk of w.walkers) if (wk.light[c1].includes(to)) return { seat: wk.seat.seat, swap: false, cell: to };
  for (const wk of w.walkers) {
    if (wk.pos[c0] === to && wk.pos[c1] === from && from !== to) return { seat: wk.seat.seat, swap: true, cell: to };
    if (now && wk.light[c0].includes(to)) return { seat: wk.seat.seat, swap: false, cell: to };
  }
  return null;
}

/** How a catch happened (round 13: a catch teaches the rule): the thief walked into a guard, or the guard that saw
 *  them stepped forward or turned so that its light was on the thief's tile after the move. Only what already
 *  happened. */
export type CatchHow = "swap" | "step" | "turn-left" | "turn-right";
export function catchHow(w: World, t: number, spot: Spot, _from: number): CatchHow {
  if (spot.swap) return "swap";
  const a = clampT(t, w.P), b = clampT(t + 1, w.P);
  const g = w.walkers[spot.seat];
  if (g.pos[a] !== g.pos[b]) return "step";
  return g.face[b] === (g.face[a] + 1) % 4 ? "turn-right" : "turn-left";
}

export interface GemOpen {
  readonly P: number;
  /** Ticks (of P) on which the gem is unlit. */
  readonly unlit: number;
  /** Longest cyclic run of unlit ticks. */
  readonly gap: number;
  /** unlit >= GEM_OPEN·P and gap >= GEM_GAP. */
  readonly ok: boolean;
}

/** The gem test of design.md §1. */
export function gemOpen(w: World): GemOpen {
  const P = w.P, g = w.vault.gem;
  const dark = Array.from({ length: P }, (_, t) => !w.lit[t * CELLS + g]);
  const unlit = dark.filter(Boolean).length;
  let gap = 0, run = 0;
  for (let i = 0; i < 2 * P; i++) {
    run = dark[i % P] ? run + 1 : 0;
    gap = Math.max(gap, Math.min(run, P));
  }
  return { P, unlit, gap, ok: unlit >= GEM_OPEN * P - 1e-9 && gap >= GEM_GAP };
}

// ---------- a player's run (immutable states) ----------

export interface RunState {
  readonly t: number;
  readonly pos: number;
  readonly gem: boolean;
  /** Moves taken in this attempt (the echo route once escaped). */
  readonly moves: string;
  /** Times caught so far today; a restart never refunds them. */
  readonly spots: number;
  readonly escaped: boolean;
  /**
   * Every input that changed this run, in order: U R D L W (the catching steps included), X = restart.
   * The client submits it and the server replays it (runlog.ts) to derive the route and the seen count.
   */
  readonly log: string;
}

export type StepEvent =
  | { readonly kind: "blocked" }
  | { readonly kind: "moved" }
  | { readonly kind: "gem" }
  | { readonly kind: "escaped" }
  | { readonly kind: "spotted"; readonly spot: Spot; readonly from: number }
  | { readonly kind: "timeout" };

export interface Option {
  readonly move: Move;
  /** Target cell, or -1 when a wall or the edge blocks the move. */
  readonly to: number;
}

export function newRun(w: World, spots = 0, log = ""): RunState {
  return { t: 0, pos: w.vault.door, gem: false, moves: "", spots, escaped: false, log };
}

/** The 5 moves (U R D L W) and where each leads; never whether it is safe (that is on the dice). */
export function optionsFor(w: World, r: RunState): Option[] {
  return MOVES.map((move, m) => ({ move, to: r.escaped ? -1 : stepCell(w.vault.walls, r.pos, m) }));
}

/**
 * Applies one move. Blocked moves cost no tick. When seen, the attempt is over: back to the door at tick 0 with one
 * more seen (the gem is dropped). A step that would reach tick P - 1 sends the thief home with no catch (the shift
 * ends). Stepping onto the door with the gem ends the run.
 */
export function stepRun(w: World, r: RunState, move: Move): { state: RunState; event: StepEvent } {
  const m = moveIndex(move);
  const to = r.escaped || m < 0 ? -1 : stepCell(w.vault.walls, r.pos, m);
  if (to < 0) return { state: r, event: { kind: "blocked" } };
  const spot = seenBy(w, r.t, r.pos, to);
  if (spot) return { state: newRun(w, r.spots + 1, r.log + move), event: { kind: "spotted", spot, from: r.pos } };
  const picked = !r.gem && to === w.vault.gem;
  const gem = r.gem || picked;
  const escaped = gem && to === w.vault.door;
  if (r.t + 1 >= w.P - 1) return { state: newRun(w, r.spots, r.log + move), event: { kind: "timeout" } };
  const state: RunState = { t: r.t + 1, pos: to, gem, moves: r.moves + move, spots: r.spots, escaped, log: r.log + move };
  return { state, event: { kind: escaped ? "escaped" : picked ? "gem" : "moved" } };
}

/** Back to tick 0 on the door, keeping the seen count. A no-op (not logged) when already there. */
export function restartRun(w: World, r: RunState): RunState {
  if (!r.moves.length) return r;
  return newRun(w, r.spots, r.log + "X");
}
