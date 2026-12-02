// Echo routes: the compact move string, validation by replay, the comment glyph and the echo code format.
import { ROUTE_MAX } from "./tuning.ts";
import { MOVES, moveBetween } from "./grid.ts";
import { walkCells } from "./walkers.ts";
import { seenBy, type Spot, type World } from "./sim.ts";
import type { Layout, Vault } from "./types.ts";

const MOVE_RE = /^[URDLW]+$/;

/** The canonical move string (U R D L W, 1..max long; max defaults to ROUTE_MAX, the echo limit), or null. Use on
 *  any untrusted input. */
export function parseMoves(s: unknown, max = ROUTE_MAX): string | null {
  return typeof s === "string" && s.length <= max && MOVE_RE.test(s) ? s : null;
}

/** Cells c_0 = door … c_n for a move string; null when a move is blocked or malformed. */
export function routeCells(l: Layout, moves: string): number[] | null {
  return walkCells(l, moves);
}

/** The move string for a cell sequence; null when two consecutive cells are not adjacent. */
export function cellsToMoves(cells: readonly number[]): string | null {
  let s = "";
  for (let i = 1; i < cells.length; i++) {
    const m = moveBetween(cells[i - 1], cells[i]);
    if (m < 0) return null;
    s += MOVES[m];
  }
  return s;
}

/** Structural escape (walkers ignored): walkable, takes the gem, and ends on the first return to the door after it. */
export function isWellFormedEscape(v: Vault, moves: string): boolean {
  if (parseMoves(moves) === null) return false;
  const cells = walkCells(v, moves);
  if (!cells) return false;
  const g = cells.indexOf(v.gem);
  if (g < 0) return false;
  const back = cells.indexOf(v.door, g);
  return back === cells.length - 1;
}

export type ReplayResult =
  | { readonly ok: true; readonly ticks: number; readonly cells: readonly number[]; readonly gemTick: number }
  | {
    readonly ok: false;
    readonly reason: "syntax" | "blocked" | "seen" | "not-escaped" | "after-escape";
    /** Move index (1-based tick) where the route failed, when it applies. */
    readonly at?: number;
    readonly spot?: Spot;
  };

/**
 * Server-side validation: re-simulates the moves against a frozen roster's world and accepts only a spot-free
 * escape that ends exactly on the escaping step. Pure and deterministic, so concurrent identical submits
 * get identical verdicts (phase B makes the store write atomic).
 */
export function replayRoute(w: World, moves: unknown, max = ROUTE_MAX): ReplayResult {
  const m = parseMoves(moves, max);
  if (m === null) return { ok: false, reason: "syntax" };
  const v = w.vault;
  const cells = walkCells(v, m);
  if (!cells) {
    // find the blocked move for the error
    let at = 1;
    while (walkCells(v, m.slice(0, at))) at++;
    return { ok: false, reason: "blocked", at };
  }
  let gemTick = -1;
  for (let t = 0; t < m.length; t++) {
    const spot = seenBy(w, t, cells[t], cells[t + 1]);
    if (spot) return { ok: false, reason: "seen", at: t + 1, spot };
    if (gemTick < 0 && cells[t + 1] === v.gem) gemTick = t + 1;
    if (gemTick >= 0 && cells[t + 1] === v.door) {
      if (t + 1 < m.length) return { ok: false, reason: "after-escape", at: t + 1 };
      return { ok: true, ticks: m.length, cells, gemTick };
    }
  }
  return { ok: false, reason: "not-escaped" };
}

// ---------- the comment glyph (goes inside a Reddit spoiler >!…!<) ----------

const GLYPH: Record<string, string> = { U: "↑", R: "→", D: "↓", L: "←", W: "·" };
const UNGLYPH: Record<string, string> = { "↑": "U", "→": "R", "↓": "D", "←": "L", "·": "W" };

/** "RRUUWL" -> "→→↑↑·←". */
export const routeGlyph = (moves: string): string => Array.from(moves, (c) => GLYPH[c] ?? "").join("");

/** Inverse of routeGlyph; null on any other character. */
export function glyphToMoves(glyph: string): string | null {
  let s = "";
  for (const ch of glyph) {
    const m = UNGLYPH[ch];
    if (!m) return null;
    s += m;
  }
  return parseMoves(s);
}

// ---------- echo codes ----------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** "TC-" + 6 RFC 4648 base32 characters (30 bits). */
export const ECHO_CODE_RE = /^TC-[A-Z2-7]{6}$/;
const ECHO_CODE_FIND = /(?<![A-Za-z0-9])TC-[A-Z2-7]{6}(?![A-Za-z0-9])/;

/**
 * Formats an echo code from server-side random bytes (at least 4, e.g. crypto.getRandomValues), so codes
 * cannot be derived from the post or the user. The top 30 bits of the first 4 bytes are used.
 * Phase B must check the code is unused for the post (set-if-absent) before storing it.
 */
export function formatEchoCode(random: Uint8Array): string {
  if (random.length < 4) throw new Error("need at least 4 random bytes");
  const n = ((random[0] << 24) | (random[1] << 16) | (random[2] << 8) | random[3]) >>> 2;
  let s = "";
  for (let i = 5; i >= 0; i--) s += B32[(n >>> (i * 5)) & 31];
  return "TC-" + s;
}

/** The first echo code in a comment's text, or null. */
export function findEchoCode(text: string): string | null {
  const m = ECHO_CODE_FIND.exec(text);
  return m ? m[0] : null;
}
