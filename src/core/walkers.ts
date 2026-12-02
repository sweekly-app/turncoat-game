// Routes on the board. Guards move on the day's dice (guards.ts); a route is only a thief's escape.
import { stepCell, moveIndex } from "./grid.ts";
import type { Layout } from "./types.ts";

/** Cells c_0 = door, c_k after move k. Null when a move is blocked or not a move letter. */
export function walkCells(l: Layout, moves: string): number[] | null {
  const cells = [l.door];
  let cur = l.door;
  for (const ch of moves) {
    const m = moveIndex(ch);
    if (m < 0) return null;
    const nx = stepCell(l.walls, cur, m);
    if (nx < 0) return null;
    cur = nx;
    cells.push(cur);
  }
  return cells;
}
