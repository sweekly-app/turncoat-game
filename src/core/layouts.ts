// 30 hand-made vault layouts × 8 symmetries (design.md §4), and seeded procedural layouts mixed in by the daily
// schedule (daily.ts layoutSlot).
// Each template is 7 lines: '#' wall, '.' floor, 'D' door. The door sits in an alcove on the top edge:
// both edge neighbours are walls, so the door has one inward neighbour, the threshold T.
import { N, CELLS, FLOOR_MIN, FLOOR_MAX, SYMMETRY_COUNT, PROC_FLOOR, PROC_DEAD_ENDS_MAX, PROC_RUN_MAX } from "./tuning.ts";
import { cellOf, xOf, yOf, bfsDist, stepCell, inside } from "./grid.ts";
import { rngFor, randInt } from "./rng.ts";
import type { Layout, Vault } from "./types.ts";

export const TEMPLATES: readonly (readonly string[])[] = [
  ["..#D#..", ".......", ".#.#.#.", ".......", ".#.#.#.", ".......", "#..#..#"],
  ["#.#D#.#", ".......", ".##.##.", ".......", ".##.##.", "...#...", "#.....#"],
  ["#D#....", ".....#.", ".###.#.", ".#.....", ".#.###.", ".......", "...#..."],
  [".#D#...", ".#...#.", "...#...", ".#...#.", "...#...", ".#...#.", "......."],
  ["....#D#", ".#.....", ".#.###.", ".#.....", ".###.#.", ".....#.", ".#....."],
  ["###D###", ".......", ".#.#.#.", ".#...#.", ".##.##.", ".......", "......."],
  ["..#D#..", ".#...#.", ".#.#.#.", "...#...", "##...##", ".......", "..#.#.."],
  ["...#D#.", ".#.....", ".#.##.#", ".......", "#.##.#.", ".....#.", ".#....."],
  ["#D#....", "...##..", ".#.....", ".#.###.", ".......", ".###.#.", "......."],
  [".##D##.", ".......", "#.#.#.#", ".......", ".#.#.#.", ".......", "##...##"],
  ["##D#...", "...#.#.", ".#.....", ".#.#.#.", "...#...", ".#...#.", ".#.#..."],
  ["..#D#..", ".......", ".##.##.", ".#...#.", ".#.#.#.", ".......", ".#...#."],
  [".#..#D#", ".#.....", ".#.##..", "...#...", ".###.#.", ".....#.", "...#..."],
  ["#D#.#..", ".......", ".#.#.#.", ".#...#.", "...#...", "##.#.##", "......."],
  ["..#D#..", ".......", ".#####.", ".#...#.", ".#.#...", ".......", "......."],
  [".#.#D#.", ".#.....", "...#.#.", "##.#...", "...#.##", ".#.....", ".#...#."],
  [".#D#...", ".......", "##.#.#.", "...#...", ".#...##", ".#.#...", "...#..."],
  ["#.#D#.#", ".......", ".#.#.#.", ".#.#.#.", ".......", ".#.#.#.", "......."],
  ["#D#....", ".....#.", "##.#.#.", "...#...", ".#...##", ".#.#...", "...#..."],
  ["#...#D#", "..#....", "..#.##.", ".......", ".##.#..", "....#..", "#......"],
  ["..#D#..", ".......", "####.#.", ".......", ".#.####", ".......", "...#..."],
  [".#D#..#", ".......", ".#.#.#.", ".......", ".#.#.#.", ".......", "#.....#"],
  ["...#D#.", ".#.....", ".#.#.#.", ".#.#...", "...#.#.", ".#...#.", ".#.#..."],
  [".##D##.", ".#...#.", "...#...", ".#.#.#.", ".#...#.", "...#...", ".#...#."],
  ["#D#..#.", "...#...", ".#...#.", ".#.#.#.", "...#...", ".#...#.", ".#.#..."],
  ["..#.#D#", ".......", ".###.#.", ".....#.", ".#.###.", ".#.....", "...#..."],
  ["##D##..", ".......", ".#.#.#.", ".#.#.#.", ".#.#.#.", ".......", "...#..."],
  ["#.#D#.#", ".......", "..#.#..", ".#...#.", "..#.#..", ".......", "#.....#"],
  ["..##D#.", ".......", ".#.#.#.", ".#...#.", ".###.#.", ".......", "...#..."],
  ["#D#.#..", ".......", "###.##.", ".......", ".##.###", ".......", "...#..."],
];

const M = N - 1;
/** The 8 symmetries of the square as (x, y) -> (x', y'). */
const SYM: readonly ((x: number, y: number) => [number, number])[] = [
  (x, y) => [x, y],
  (x, y) => [M - y, x],
  (x, y) => [M - x, M - y],
  (x, y) => [y, M - x],
  (x, y) => [M - x, y],
  (x, y) => [x, M - y],
  (x, y) => [y, x],
  (x, y) => [M - y, M - x],
];

/** The single passable neighbour of the door, or -1 if it has none or more than one. */
function thresholdOf(walls: Uint8Array, door: number): number {
  let t = -1, n = 0;
  for (let m = 0; m < 4; m++) {
    const j = stepCell(walls, door, m);
    if (j >= 0) { t = j; n++; }
  }
  return n === 1 ? t : -1;
}

/** Parses 7 ASCII lines. Does not validate; see validateLayout. */
export function parseLayout(lines: readonly string[], template = -1): Layout {
  if (lines.length !== N || lines.some((l) => l.length !== N)) throw new Error("layout must be 7 lines of 7");
  const walls = new Uint8Array(CELLS);
  let door = -1;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const ch = lines[y][x];
      if (ch === "#") walls[cellOf(x, y)] = 1;
      else if (ch === "D") { if (door >= 0) throw new Error("two doors"); door = cellOf(x, y); }
      else if (ch !== ".") throw new Error(`bad layout char ${ch}`);
    }
  }
  if (door < 0) throw new Error("no door");
  return { walls, door, threshold: thresholdOf(walls, door), template, symmetry: 0 };
}

/** Applies symmetry s (0..7). */
export function transformLayout(l: Layout, s: number): Layout {
  const f = SYM[s];
  const walls = new Uint8Array(CELLS);
  const map = (i: number) => { const [x, y] = f(xOf(i), yOf(i)); return cellOf(x, y); };
  for (let i = 0; i < CELLS; i++) if (l.walls[i]) walls[map(i)] = 1;
  return { walls, door: map(l.door), threshold: l.threshold < 0 ? -1 : map(l.threshold), template: l.template, symmetry: s };
}

/** Template t (0..29) under symmetry s (0..7). */
export function layoutVariant(t: number, s: number): Layout {
  if (t < 0 || t >= TEMPLATES.length || s < 0 || s >= SYMMETRY_COUNT) throw new Error("no such layout");
  return transformLayout(parseLayout(TEMPLATES[t], t), s);
}

/** Problems with a layout ([] = valid): floor count, connectivity, the door alcove. */
export function validateLayout(l: Layout): string[] {
  const errs: string[] = [];
  let floor = 0;
  for (let i = 0; i < CELLS; i++) if (!l.walls[i]) floor++;
  if (floor < FLOOR_MIN || floor > FLOOR_MAX) errs.push(`floor ${floor} outside ${FLOOR_MIN}-${FLOOR_MAX}`);
  const x = xOf(l.door), y = yOf(l.door);
  const onEdge = x === 0 || y === 0 || x === M || y === M;
  const corner = (x === 0 || x === M) && (y === 0 || y === M);
  if (!onEdge || corner) errs.push("door must be an edge cell, not a corner");
  else {
    const along = y === 0 || y === M ? [cellOf(x - 1, y), cellOf(x + 1, y)] : [cellOf(x, y - 1), cellOf(x, y + 1)];
    if (along.some((c) => !l.walls[c])) errs.push("both edge neighbours of the door must be walls");
  }
  if (l.threshold < 0 || thresholdOf(l.walls, l.door) !== l.threshold) errs.push("door needs exactly one inward neighbour");
  const d = bfsDist(l.walls, l.door);
  for (let i = 0; i < CELLS; i++) if (!l.walls[i] && d[i] < 0) { errs.push("floor not connected"); break; }
  return errs;
}

/** A vault: the layout plus the gem on a floor cell. */
export function makeVault(l: Layout, gem: number): Vault {
  if (l.walls[gem] || gem === l.door) throw new Error("gem must be on floor");
  const dist = bfsDist(l.walls, l.door)[gem];
  if (dist < 0) throw new Error("gem unreachable");
  return { ...l, gem, dist, base: 2 * dist };
}

/** A layout's identity up to the 8 symmetries (walls and door): equal keys = the same vault map, however turned. */
export function layoutKey(l: Layout): string {
  let best = "";
  for (let s = 0; s < SYMMETRY_COUNT; s++) {
    const t = transformLayout(l, s);
    const k = `${Array.from(t.walls).join("")}:${t.door}`;
    if (!best || k < best) best = k;
  }
  return best;
}

// ---------- procedural layouts ----------

/** Wall pieces as (dx, dy) offsets, with weights: pillars, dominoes, bars of 3 and L corners, like the templates. */
const PIECES: readonly { readonly cells: readonly (readonly [number, number])[]; readonly w: number }[] = [
  { cells: [[0, 0]], w: 4 },
  { cells: [[0, 0], [1, 0]], w: 2 },
  { cells: [[0, 0], [0, 1]], w: 2 },
  { cells: [[0, 0], [1, 0], [2, 0]], w: 1 },
  { cells: [[0, 0], [0, 1], [0, 2]], w: 1 },
  { cells: [[0, 0], [1, 0], [0, 1]], w: 1 },
  { cells: [[0, 0], [1, 0], [1, 1]], w: 1 },
  { cells: [[0, 0], [0, 1], [1, 1]], w: 1 },
  { cells: [[1, 0], [0, 1], [1, 1]], w: 1 },
];
const PIECE_W = PIECES.reduce((n, p) => n + p.w, 0);

/** True when one of the 2×2 squares containing cell c is all wall (blobs read badly on a 7×7 board). */
function wallBlock(walls: Uint8Array, c: number): boolean {
  const x = xOf(c), y = yOf(c);
  for (const [ox, oy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
    const x0 = x + ox, y0 = y + oy;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= N || y0 + 1 >= N) continue;
    if (walls[cellOf(x0, y0)] && walls[cellOf(x0 + 1, y0)] && walls[cellOf(x0, y0 + 1)] && walls[cellOf(x0 + 1, y0 + 1)]) return true;
  }
  return false;
}

/** True when cell c sits in a straight wall run longer than PROC_RUN_MAX (row or column). */
function longRun(walls: Uint8Array, c: number): boolean {
  const x = xOf(c), y = yOf(c);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    let n = 1;
    for (let k = 1; inside(x + dx * k, y + dy * k) && walls[cellOf(x + dx * k, y + dy * k)]; k++) n++;
    for (let k = 1; inside(x - dx * k, y - dy * k) && walls[cellOf(x - dx * k, y - dy * k)]; k++) n++;
    if (n > PROC_RUN_MAX) return true;
  }
  return false;
}

/** Dead-end floor cells (one open neighbour), the door excluded. */
export function deadEnds(l: Layout): number {
  let n = 0;
  for (let i = 0; i < CELLS; i++) {
    if (l.walls[i] || i === l.door) continue;
    let open = 0;
    for (let m = 0; m < 4; m++) if (stepCell(l.walls, i, m) >= 0) open++;
    if (open <= 1) n++;
  }
  return n;
}

/**
 * A seeded procedural layout, or null when the seed does not give a readable one (the caller tries the next seed).
 * The door sits in a top-edge alcove; wall pieces (mostly anchored on the odd lattice, like the templates' pillar
 * rows) are added while the floor stays connected, no 2×2 wall blob forms and no straight wall run passes
 * PROC_RUN_MAX, down to a floor count drawn in
 * PROC_FLOOR. Readable means: valid (validateLayout), at most PROC_DEAD_ENDS_MAX dead ends. A seeded symmetry
 * then turns it, so the door can sit on any edge.
 */
export function proceduralLayout(seed: string): Layout | null {
  const rng = rngFor(`tc:proc:${seed}`);
  const walls = new Uint8Array(CELLS);
  const dx = 1 + randInt(rng, N - 2);
  const door = cellOf(dx, 0), threshold = cellOf(dx, 1);
  walls[cellOf(dx - 1, 0)] = 1;
  walls[cellOf(dx + 1, 0)] = 1;
  const floorTarget = PROC_FLOOR[0] + randInt(rng, PROC_FLOOR[1] - PROC_FLOOR[0] + 1);
  const wallTarget = CELLS - floorTarget, wallMax = CELLS - FLOOR_MIN;
  let count = 2;
  const connected = () => {
    const d = bfsDist(walls, door);
    for (let i = 0; i < CELLS; i++) if (!walls[i] && d[i] < 0) return false;
    return true;
  };
  for (let tries = 0; tries < 600 && count < wallTarget; tries++) {
    let r = randInt(rng, PIECE_W), piece = PIECES[0];
    for (const p of PIECES) { if (r < p.w) { piece = p; break; } r -= p.w; }
    const lattice = rng() < 0.7;
    const ax = lattice ? 1 + 2 * randInt(rng, 3) : randInt(rng, N);
    const ay = lattice ? 1 + 2 * randInt(rng, 3) : randInt(rng, N);
    const cells: number[] = [];
    let ok = true;
    for (const [ox, oy] of piece.cells) {
      const x = ax + ox, y = ay + oy;
      if (x < 0 || y < 0 || x >= N || y >= N) { ok = false; break; }
      const c = cellOf(x, y);
      if (walls[c] || c === door || c === threshold) { ok = false; break; }
      cells.push(c);
    }
    if (!ok || count + cells.length > wallMax) continue;
    for (const c of cells) walls[c] = 1;
    if (cells.some((c) => wallBlock(walls, c) || longRun(walls, c)) || !connected()) { for (const c of cells) walls[c] = 0; continue; }
    count += cells.length;
  }
  const l: Layout = { walls, door, threshold, template: -1, symmetry: 0 };
  if (validateLayout(l).length || deadEnds(l) > PROC_DEAD_ENDS_MAX) return null;
  return transformLayout(l, randInt(rng, SYMMETRY_COUNT));
}
