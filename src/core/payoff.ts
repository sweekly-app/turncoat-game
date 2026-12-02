// The end-card replay: the player's escape walks the day's guards again with other thieves' escapes beside
// it. Every thief faced the same dice, so the replay shows routes, not catches; an echo's catches are the real ones
// counted on its comment.
import { GHOST_POOL, REPLAY_ON_SCREEN } from "./tuning.ts";
import { type World } from "./sim.ts";
import { shortestRoutes } from "./solver.ts";
import { isWellFormedEscape } from "./route.ts";
import type { Ghost } from "./types.ts";

export const SOLVER_GHOST_LABEL = "practice thief";

/** Up to `count` distinct shortest escapes on a roster (normally v0), labelled as solver ghosts. */
export function solverGhosts(w: World, count = REPLAY_ON_SCREEN): Ghost[] {
  return shortestRoutes(w, count).map((moves) => ({ kind: "solver", label: SOLVER_GHOST_LABEL, moves }));
}

/** Today's stored escapes (at most GHOST_POOL), topped up to 3 with distinct solver ghosts on v0. */
export function ghostPool(stored: readonly Ghost[], v0: World): Ghost[] {
  const pool = stored.filter((g) => isWellFormedEscape(v0.vault, g.moves)).slice(0, GHOST_POOL);
  if (pool.length >= REPLAY_ON_SCREEN) return pool;
  const have = new Set(pool.map((g) => g.moves));
  for (const g of solverGhosts(v0, REPLAY_ON_SCREEN + pool.length)) {
    if (pool.length >= REPLAY_ON_SCREEN) break;
    if (!have.has(g.moves)) { have.add(g.moves); pool.push(g); }
  }
  return pool;
}

/** The ghosts the end card walks beside the player's escape: the first REPLAY_ON_SCREEN of the pool other than it. */
export function replayGhosts(pool: readonly Ghost[], mine: string): Ghost[] {
  return pool.filter((g) => g.moves !== mine).slice(0, REPLAY_ON_SCREEN);
}
