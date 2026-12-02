// The run log: every input of one run (moves, waits, restarts) as a compact string. There is no undo: it would
// let a player see what the guards do and take the step back. The client applies its
// inputs through applyInput, which keeps the log on the run state; the server replays the submitted log through
// the same functions (replayLog) and derives the escape route and the seen count itself, so a client cannot report
// a lower seen count than the log it sends actually contains.
import { RUN_LOG_MAX } from "./tuning.ts";
import { MOVES, stepCell } from "./grid.ts";
import { newRun, seenBy, stepRun, restartRun, type RunState, type Spot, type StepEvent, type World } from "./sim.ts";
import { walkCells } from "./walkers.ts";
import type { Move } from "./types.ts";

/** Log code of a restart (back to the door at tick 0, the seen count kept). */
export const LOG_RESTART = "X";

const LOG_RE = new RegExp(`^[URDLW${LOG_RESTART}]{1,${RUN_LOG_MAX}}$`);

/** One player input. */
export type RunInput = Move | "restart";

export type InputEvent = StepEvent | { readonly kind: "restart" };

/** The canonical log string (1..RUN_LOG_MAX inputs of U R D L W X), or null. Use on any untrusted input. */
export function parseRunLog(s: unknown): string | null {
  return typeof s === "string" && LOG_RE.test(s) ? s : null;
}

/**
 * Applies one input with the game's rules (the only way the client changes a run): a step is stepRun (a caught step
 * counts one seen and sends the thief back to the door), restart goes back to the door and keeps the seen count. An
 * input that changes nothing (a blocked step, a restart on the door) is reported as "blocked" and not logged.
 */
export function applyInput(w: World, r: RunState, input: RunInput): { state: RunState; event: InputEvent } {
  if (input === "restart") {
    if (!r.moves.length || r.escaped) return { state: r, event: { kind: "blocked" } };
    return { state: restartRun(w, r), event: { kind: "restart" } };
  }
  return stepRun(w, r, input);
}

const inputOf = (ch: string): RunInput => (ch === LOG_RESTART ? "restart" : (ch as Move));

/**
 * Replays a (well-formed) log from a new run. `spots` lists who saw the player, in order; `at` is the 1-based index of
 * the first input after the escape, or 0 when there is none (the replay stops at the escape).
 */
export function foldLog(w: World, log: string): { state: RunState; spots: Spot[]; at: number } {
  let r = newRun(w);
  const spots: Spot[] = [];
  for (let i = 0; i < log.length; i++) {
    if (r.escaped) return { state: r, spots, at: i + 1 };
    const res = applyInput(w, r, inputOf(log[i]));
    r = res.state;
    if (res.event.kind === "spotted") spots.push(res.event.spot);
  }
  return { state: r, spots, at: 0 };
}

export type LogReplay =
  | { readonly ok: true; readonly moves: string; readonly seen: number; readonly spots: readonly Spot[] }
  | { readonly ok: false; readonly reason: "syntax" | "too-long" | "not-escaped" | "after-escape"; readonly at?: number };

/**
 * Server-side: replays a submitted log against the player's world. Accepts only a log whose last input is the
 * escaping step; returns the escape route (to cross-check with replayRoute) and the seen count it implies.
 */
export function replayLog(w: World, log: unknown): LogReplay {
  if (typeof log === "string" && log.length > RUN_LOG_MAX) return { ok: false, reason: "too-long" };
  const l = parseRunLog(log);
  if (l === null) return { ok: false, reason: "syntax" };
  const f = foldLog(w, l);
  if (f.at) return { ok: false, reason: "after-escape", at: f.at };
  if (!f.state.escaped) return { ok: false, reason: "not-escaped" };
  return { ok: true, moves: f.state.moves, seen: f.state.spots, spots: f.spots };
}

/**
 * A log that plays the clean escape `moves` after being caught exactly `seen` times: each caught attempt walks the
 * route up to the first tick where some step (by seat `seat`, when given) is seen, takes that step and is sent back
 * to the door. Null when no such step exists. For tests, the local preview and load tests.
 */
export function seenLog(w: World, moves: string, seen: number, seat?: number): string | null {
  if (seen <= 0) return moves;
  const cells = walkCells(w.vault, moves);
  if (!cells) return null;
  for (let t = 0; t < moves.length; t++) {
    for (let m = 0; m < MOVES.length; m++) {
      const to = stepCell(w.vault.walls, cells[t], m);
      const spot = to >= 0 ? seenBy(w, t, cells[t], to) : null;
      if (spot && (seat === undefined || spot.seat === seat)) return (moves.slice(0, t) + MOVES[m]).repeat(seen) + moves;
    }
  }
  return null;
}
