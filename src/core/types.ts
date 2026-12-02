// Shared data shapes of the Turncoat core. Everything a server stores (RosterSpec, Candidate, Ghost)
// is plain JSON; compiled shapes (Vault, World) are rebuilt from a post number and a RosterSpec.
import type { Knobs, TwistId, Weekday } from "./tuning.ts";

/** One move letter: Up, Right, Down, Left, Wait. */
export type Move = "U" | "R" | "D" | "L" | "W";

/** A 7×7 board: walls (1 = wall), the door and its threshold. Cells are i = y*7 + x. */
export interface Layout {
  readonly walls: Uint8Array;
  readonly door: number;
  readonly threshold: number;
  /** Template index 0..29, or -1 for a procedural layout (or one parsed outside the template list). */
  readonly template: number;
  /** Symmetry 0..7 applied to the template. */
  readonly symmetry: number;
}

/** A layout plus the gem. base = 2·dist(D, G), the walker-free shortest escape. */
export interface Vault extends Layout {
  readonly gem: number;
  readonly dist: number;
  readonly base: number;
}

/** A seat on a roster, as stored. Seat i carries guard i of the day's GuardPlan (its name, card and catch count);
 *  seats are listed in seat order and the lower seat wins spot attribution. */
export interface EchoSeat {
  readonly kind: "echo";
  readonly seat: number;
  /** Stable id of the echo (the comment id). */
  readonly id: string;
  readonly uid: string;
  readonly moves: string;
  readonly beam: number;
  readonly captain: boolean;
}
export interface NightSeat {
  readonly kind: "night";
  readonly seat: number;
  /** "nw:<seat>". */
  readonly id: string;
  readonly beam: number;
  readonly captain: false;
}
export type SeatSpec = EchoSeat | NightSeat;

/** Where a guard starts: its cell and facing (0 Up, 1 Right, 2 Down, 3 Left). */
export interface GuardStart {
  readonly cell: number;
  readonly face: number;
}
/** The day's guards: start tiles in seat order and the seed of the dice. Seat i of a roster walks guard i. */
export interface GuardPlan {
  readonly seed: string;
  readonly starts: readonly GuardStart[];
}

/** A roster version: everything needed to rebuild the exact world a player faced. */
export interface RosterSpec {
  readonly P: number;
  readonly par: number;
  readonly base: number;
  /** uid of the Captain (seat 0 echo), or null when seat 0 is not a player echo. */
  readonly captain: string | null;
  readonly walkers: readonly SeatSpec[];
  /** The day's named twist (absent on plain days); rosterWorld folds it into the light. */
  readonly twist?: TwistId;
  /** The day's guards (the same on every roster of a day). Rosters stored before the guards moved on dice lack it and are not served. */
  readonly guards: GuardPlan;
}

/** One stored echo eligible for the watch (phase B reads score by stored commentId). */
export interface Candidate {
  readonly commentId: string;
  readonly uid: string;
  readonly moves: string;
  /** Spots the player took on the run that produced the echo. */
  readonly spots: number;
  /** Current comment score. */
  readonly score: number;
  /** ms since epoch. */
  readonly createdAt: number;
}

/** What the roster job needs from a day. */
export interface DayBase {
  readonly vault: Vault;
  readonly knobs: Knobs;
  /** Night-watch rail pool in pool order. */
  readonly pool: readonly (readonly number[])[];
  /** Round 12: the return-fork rules apply to this day (generator GEN_FORK or later, a fork weekday). */
  readonly fork?: true;
  /** The day's guards. */
  readonly guards: GuardPlan;
  /** Set only while generator 1–5 builds a day: judge it under the old detection rule (sim.ts World.lightBefore). */
  readonly lightBefore?: true;
}

export interface Day extends DayBase {
  readonly post: number;
  readonly weekday: Weekday;
  /** Roster v0: night watch only. */
  readonly v0: RosterSpec;
  /** Number of (template, symmetry) attempts used; 1 = first try. */
  readonly attempts: number;
  /** True only if no attempt met every guarantee (never in posts 1–120 on any weekday, see tests). */
  readonly fallback: boolean;
  /** "hand" for a hand-made template, "procedural" for a generated layout (vault.template is then -1). */
  readonly layoutKind: "hand" | "procedural";
  /** Generator version the day was made with (1 = before the return fork). */
  readonly gen: number;
}

/** A ghost for the end-card replay: another player's stored escape, or a labelled solver route. */
export interface Ghost {
  readonly kind: "player" | "solver";
  /** "u/<name>" for a player ghost, "solver ghost" for a solver ghost. */
  readonly label: string;
  readonly moves: string;
}
