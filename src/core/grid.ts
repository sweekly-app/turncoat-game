// The 7×7 grid: cells i = y*7 + x, the five moves, steps and distances.
import { N, CELLS } from "./tuning.ts";
import type { Move } from "./types.ts";

export { N, CELLS };

/** Move letters in index order: 0 Up, 1 Right, 2 Down, 3 Left, 4 Wait. */
export const MOVES: readonly Move[] = ["U", "R", "D", "L", "W"];
export const WAIT = 4;
export const DX: readonly number[] = [0, 1, 0, -1, 0];
export const DY: readonly number[] = [-1, 0, 1, 0, 0];

export const cellOf = (x: number, y: number): number => y * N + x;
export const xOf = (i: number): number => i % N;
export const yOf = (i: number): number => (i / N) | 0;
export const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < N && y < N;

/** Index 0..4 of a move letter, or -1. */
export const moveIndex = (m: string): number => MOVES.indexOf(m as Move);

/** The cell reached from i by move m (0..4); i itself for Wait; -1 if a wall or the board edge blocks it. */
export function stepCell(walls: ArrayLike<number>, i: number, m: number): number {
  if (m === WAIT) return i;
  const x = xOf(i) + DX[m], y = yOf(i) + DY[m];
  if (!inside(x, y)) return -1;
  const j = cellOf(x, y);
  return walls[j] ? -1 : j;
}

/** The move (0..4) that takes a to b, or -1 when they are not adjacent (a === b gives Wait). */
export function moveBetween(a: number, b: number): number {
  if (a === b) return WAIT;
  const dx = xOf(b) - xOf(a), dy = yOf(b) - yOf(a);
  for (let m = 0; m < 4; m++) if (DX[m] === dx && DY[m] === dy) return m;
  return -1;
}

/** BFS distances over floor from src (-1 = unreachable). */
export function bfsDist(walls: ArrayLike<number>, src: number): Int16Array {
  const d = new Int16Array(CELLS).fill(-1);
  const q = [src];
  d[src] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h];
    for (let m = 0; m < 4; m++) {
      const j = stepCell(walls, i, m);
      if (j >= 0 && d[j] < 0) { d[j] = d[i] + 1; q.push(j); }
    }
  }
  return d;
}

/** Number of passable orthogonal neighbours. */
export function openNeighbours(walls: ArrayLike<number>, i: number): number {
  let n = 0;
  for (let m = 0; m < 4; m++) if (stepCell(walls, i, m) >= 0) n++;
  return n;
}
