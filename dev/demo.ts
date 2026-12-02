// Demo routes for the local preview only: real spot-free escapes on roster v0, spread over the vault.
import { rosterWorld, seenBy, stepCell, shortestRoutes, replayRoute, MOVES, ROUTE_MAX, ROUTE_OVER_BASE, type World } from "../src/core/index.ts";
import { dayFor, type PostRef } from "../src/server/game.ts";

/** A spot-free escape on `w` that passes `via` before taking the gem (BFS over cell × tick × phase), optionally
 *  after waiting `delay` ticks on the door (always safe). */
export function escapeVia(w: World, via: number, delay = 0): string | null {
  const v = w.vault, maxT = Math.min(ROUTE_MAX, v.base + ROUTE_OVER_BASE);
  type S = { c: number; ph: number; moves: string };
  let frontier: S[] = [{ c: v.door, ph: via < 0 ? 1 : 0, moves: "W".repeat(delay) }];
  for (let t = delay; t < maxT; t++) {
    const next: S[] = [];
    const seen = new Set<string>();
    for (const s of frontier) {
      for (let m = 0; m < 5; m++) {
        const to = stepCell(v.walls, s.c, m);
        if (to < 0 || seenBy(w, t, s.c, to)) continue;
        let ph = s.ph;
        if (ph === 0 && to === via) ph = 1;
        if (ph === 1 && to === v.gem) ph = 2;
        if (ph < 2 && to === v.gem && s.ph !== 1) continue; // the gem only after the waypoint
        const moves = s.moves + MOVES[m];
        if (ph === 2 && to === v.door) return moves;
        const key = `${to}:${ph}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ c: to, ph, moves });
      }
    }
    frontier = next;
  }
  return null;
}

/**
 * `count` distinct demo routes for a post, whatever its weekday: escapes through waypoints spread over the vault,
 * then the solver's distinct shortest escapes, then escapes that first wait a few ticks on the door. Every route
 * is checked as a real escape on roster v0, so every demo player can break in, escape and post an echo.
 */
export function demoRoutes(post: PostRef, count: number): string[] {
  const day = dayFor(post);
  const w = rosterWorld(day.vault, day.v0);
  const maxT = Math.min(ROUTE_MAX, day.vault.base + ROUTE_OVER_BASE);
  const out: string[] = [];
  const add = (r: string | null) => {
    if (r && r.length <= maxT && !out.includes(r) && replayRoute(w, r).ok) out.push(r);
    return out.length >= count;
  };
  const cells = Array.from({ length: 49 }, (_, i) => (i * 17) % 49).filter((c) => !day.vault.walls[c] && c !== day.vault.door && c !== day.vault.gem);
  for (const c of cells) if (add(escapeVia(w, c))) return out;
  for (const r of shortestRoutes(w, count)) if (add(r)) return out;
  for (let delay = 1; delay < w.P; delay++) {
    if (add(escapeVia(w, -1, delay))) return out;
    for (const c of cells) if (add(escapeVia(w, c, delay))) return out;
  }
  return out;
}
