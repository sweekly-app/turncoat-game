// Guards on the day's dice. Each round every guard either steps one tile the way it
// faces or turns a quarter left or right, never a U-turn in one round. The dice come from one seed per day, so every
// player faces the same guards and the server replays a run exactly; the board shows only the light of now.
import { MOVE_P } from "./tuning.ts";
import { backBeam, isDarkTick } from "./twists.ts";
import { stepCell, xOf, yOf, DX, DY, inside, cellOf } from "./grid.ts";
import { rngFor } from "./rng.ts";
import type { GuardPlan, Layout } from "./types.ts";
import type { World } from "./sim.ts";

export interface GuardPath {
  /** Cell at tick t. */
  readonly pos: Int16Array;
  /** Facing at tick t: 0 Up, 1 Right, 2 Down, 3 Left. */
  readonly face: Int8Array;
}

/** May a guard stand on cell c? Floor only, never the door or its threshold (the way in stays open). */
export const guardFloor = (l: Layout, c: number): boolean => c >= 0 && !l.walls[c] && c !== l.door && c !== l.threshold;

/**
 * The paths of every guard of `plan` for ticks 0..H-1. Guards act in seat order each round; a guard may step only
 * onto guard floor that no other guard holds now or has just stepped onto (so two guards never share a tile or swap).
 * One die per guard per round: with a free tile ahead, a step with probability MOVE_P, else a left or a right turn
 * (equal odds); with the way ahead blocked, a left or a right turn.
 */
export function guardPaths(l: Layout, plan: GuardPlan, H: number): GuardPath[] {
  const rng = rngFor(`tc:dice:${plan.seed}`);
  const k = plan.starts.length;
  const cur = plan.starts.map((s) => s.cell), f = plan.starts.map((s) => s.face);
  const out = plan.starts.map(() => ({ pos: new Int16Array(H), face: new Int8Array(H) }));
  for (let t = 0; t < H; t++) {
    for (let i = 0; i < k; i++) { out[i].pos[t] = cur[i]; out[i].face[t] = f[i]; }
    const now = [...cur];
    for (let i = 0; i < k; i++) {
      const ahead = stepCell(l.walls, cur[i], f[i]);
      const free = guardFloor(l, ahead) && !now.includes(ahead) && !cur.some((c, j) => j < i && c === ahead);
      const r = rng();
      if (free && r < MOVE_P) cur[i] = ahead;
      else {
        const left = free ? r < MOVE_P + (1 - MOVE_P) / 2 : r < 0.5;
        f[i] = left ? (f[i] + 3) % 4 : (f[i] + 1) % 4;
      }
    }
  }
  return out;
}

/** Lit cells of one guard: its own tile, up to `beam` tiles ahead and `back` behind, stopped by walls, the door, the
 *  board edge and any tile in `block` (the other guards). */
export function guardLight(l: Layout, cell: number, face: number, beam: number, back: number, block: ReadonlySet<number>): number[] {
  const out = [cell];
  const ray = (dir: number, len: number) => {
    let x = xOf(cell), y = yOf(cell);
    for (let n = 0; n < len; n++) {
      x += DX[dir]; y += DY[dir];
      if (!inside(x, y)) break;
      const j = cellOf(x, y);
      if (l.walls[j] || j === l.door || block.has(j)) break;
      out.push(j);
    }
  };
  ray(face, beam);
  if (back > 0) ray((face + 2) % 4, back);
  return out;
}

const NONE: ReadonlySet<number> = new Set();

/** What a reader of the board can work out, and what the reasoning bot uses: every tile that one action of some
 *  guard (step if free, turn left, turn right) could light at t+1. Other guards are not taken to block the light (they
 *  may step away), so this is a superset of what is lit at t+1. Never drawn on the board. */
export function threatened(w: World, t: number): Set<number> {
  const out = new Set<number>();
  if (t + 1 >= w.P) return out;
  const dark = isDarkTick(w.twist, t + 1), back = dark ? 0 : backBeam(w.twist);
  const cells = w.walkers.map((g) => g.pos[t]);
  w.walkers.forEach((g, i) => {
    const c = g.pos[t], fc = g.face[t];
    const others = new Set(cells.filter((_, j) => j !== i));
    const opts: [number, number][] = [[c, (fc + 1) % 4], [c, (fc + 3) % 4]];
    const ahead = stepCell(w.vault.walls, c, fc);
    if (guardFloor(w.vault, ahead) && !others.has(ahead)) opts.push([ahead, fc]);
    for (const [cell, face] of opts) for (const x of guardLight(w.vault, cell, face, dark ? 0 : g.seat.beam, back, NONE)) out.add(x);
  });
  return out;
}
