// Turncoat: every tuning number in one place (design.md §7 and the §4 weekday table).
// Weekdays are indexed 0 = Monday … 6 = Sunday.

export const N = 7;
export const CELLS = N * N;

/** Passable cells (floor + door) per layout. */
export const FLOOR_MIN = 31;
export const FLOOR_MAX = 39;
export const TEMPLATE_COUNT = 30;
export const SYMMETRY_COUNT = 8;

/**
 * Layout schedule: post p gets a hand-made template when (p - 1) mod HAND_EVERY = 0,
 * else a solver-checked procedural layout. Hand slots walk one fixed seeded order of the 30 templates plus
 * HAND_CYCLE_SLOTS - 30 procedural slots, so a template returns only every HAND_EVERY · HAND_CYCLE_SLOTS posts.
 */
export const HAND_EVERY = 3;
export const HAND_CYCLE_SLOTS = 31;
/** No layout (walls and door, up to the 8 symmetries) repeats within this many posts (tested over posts 1–120). */
export const LAYOUT_NO_REPEAT = 90;
/** Procedural layouts: floor cells (door included) drawn in this range, at most this many dead-end floor cells,
 *  and at most PROC_TRIES seeded layouts tried per post before the day is marked a fallback (never in 1–120). */
export const PROC_FLOOR: readonly [number, number] = [33, 37];
export const PROC_DEAD_ENDS_MAX = 2;
/** Procedural layouts: no straight wall run (row or column) longer than this. */
export const PROC_RUN_MAX = 4;
export const PROC_TRIES = 200;

/** Echo loop period P = max(n) + REST, rounded up to even, clamped to [P_MIN, P_MAX]. On a Flicker day P is
 *  rounded up to a multiple of 6 instead (so the dark ticks repeat with the loops), in [18, 30]. */
export const REST = 2;
export const P_MIN = 16;
export const P_MAX = 32;

/**
 * Named weekday twists (at most 2, fixed weekdays; Monday stays plain). Both act only through the light table,
 * so the preview (lit next tick), the solver, the bots and the server replay all apply them with no extra rule.
 * - "twofaced" (Two-faced Thursday): every lantern also lights TWOFACED_BACK tile(s) behind its walker.
 * - "flicker" (Flicker Friday): on absolute ticks t with t mod FLICKER_EVERY = FLICKER_PHASE every lantern is
 *   dark; a walker's own tile (and passing through it) still sees you.
 */
export type TwistId = "twofaced" | "flicker";
export const TWOFACED_BACK = 1;
export const FLICKER_EVERY = 3;
export const FLICKER_PHASE = 2;
export const FLICKER_P_STEP = 6;
export const FLICKER_P_MIN = 18;
/** 36, not 30: a player's own 30-move route must fit in the payoff replay (moves < P), review round 4. */
export const FLICKER_P_MAX = 36;

/** The longest route a comment can carry: the whole shift (a run is sent home at tick HORIZON - 1). An echo only holds a guard's seat (name, card, catches), so any escape can be posted;
 *  ranking still prefers shorter routes. */
export const ROUTE_MAX = 118;
/** The longest escape that can be posted as an echo and hold a seat: any escape within the shift. */
export const echoLimit = (_par?: number): number => ROUTE_MAX;
/** Formerly the echo limit; still the bound of the generator's return-fork search, so every day's board stays as
 *  it was posted. */
export const FORK_ROUTE_MAX = 30;
/** dev/demo.ts only: demo routes stay within base + ROUTE_OVER_BASE. */
export const ROUTE_OVER_BASE = 12;
/** A submitted run log (every move, wait, undo and restart of the run) may hold at most this many inputs. */
export const RUN_LOG_MAX = 2000;
/** Every roster keeps par <= base + PAR_CAP (8, the top of the Saturday and Sunday bands). */
export const PAR_CAP = 8;

/** The gem must be unlit on at least GEM_OPEN of the P ticks, with a run of GEM_GAP unlit ticks. */
export const GEM_OPEN = 0.3;
export const GEM_GAP = 2;

/** Roster distinctness: pairwise overlap < OVERLAP_MAX, allowing a shift of up to SHIFT ticks. */
export const OVERLAP_MAX = 0.5;
export const SHIFT = 3;

export const MIN_SCORE = 1;
export const SCAN = 40;
export const FRESH_H = 3;
export const HOUR_MS = 3_600_000;

/** Night watch: a pool of NW_POOL rails of RAIL_MIN..RAIL_MAX cells. */
export const NW_POOL = 6;
export const RAIL_MIN = 4;
export const RAIL_MAX = 6;
/** Four guards on Friday to Sunday. */
export const MAX_WALKERS = 4;
/** The Captain's beam bonus: 0 since the guards moved on the day's dice (every roster of a day faces the same light;
 *  the Captain is an honour, not a longer lantern). */
export const CAPTAIN_BONUS = 0;

/** Guards on the day's dice: the ticks computed per world. A run that reaches tick HORIZON - 1 is sent back to
 *  the door (no catch counted). A multiple of 6, so the Flicker dark ticks line up. */
export const HORIZON = 120;
/** A guard with a free tile ahead steps with this probability, else turns a quarter left or right (equal odds). */
export const MOVE_P = 0.5;
/** Seeds of dice tried per layout and gem before the next layout. */
export const DICE_TRIES = 12;
/** Generator 4 (a detour must beat the direct route) rejects more dice: more seeds per layout. */
export const DICE_TRIES_PLAIN = 24;
/** Generator 5 (the careful-reader rule) rejects more dice again. */
export const DICE_TRIES_SAFE = 36;

/** End card. */
export const REPLAY_MAX_TICKS = 24;
export const REPLAY_ON_SCREEN = 3;
export const GHOST_POOL = 200;

/** Bots used by the generator guarantees and dev/stats.ts. */
export const CAUTIOUS_MAX_TICKS = 60;
export const NAIVE_MONDAY_SEEN_BY = 8;
/**
 * Share of posts per weekday (Mon..Sun) on which the generator also requires roster v0 to let the cautious bot
 * escape (design.md §4 targets: 100 % Mon, >= 90 % Tue–Wed, >= 60 % Thu–Sun; see "Build notes").
 * On the other posts the bot may still escape by itself.
 */
export const CAUTIOUS_REQUIRED: readonly number[] = [1, 1, 1, 2 / 3, 2 / 3, 2 / 3, 2 / 3];

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface Knobs {
  readonly name: string;
  /** Walkers on the roster (echo seats). */
  readonly k: number;
  /** Beam length B (tiles ahead of the walker's own tile). */
  readonly beam: number;
  /** The Captain's beam, B + CAPTAIN_BONUS. */
  readonly captainBeam: number;
  /** Inclusive BFS distance range for the gem from the door. */
  readonly dist: readonly [number, number];
  /** Inclusive band for par - base. */
  readonly band: readonly [number, number];
  /** Hard ceiling on par for every roster of the day (on top of base + PAR_CAP). */
  readonly parMax: number;
  /** v0 must let the cautious bot escape within par + this many ticks whenever the cautious escape is required. */
  readonly cautiousOver: number;
  /** The weekday's named twist, or null. */
  readonly twist: TwistId | null;
  /** Harder weekday: reading one turn ahead is not enough for a clean, fast escape. */
  readonly hard: boolean;
}

const row = (name: string, k: number, beam: number, dist: [number, number], band: [number, number], twist: TwistId | null = null, parMax = Infinity, cautiousOver = Infinity, hard = true): Knobs =>
  ({ name, k, beam, captainBeam: beam + CAPTAIN_BONUS, dist, band, parMax, cautiousOver, twist, hard });

/** Monday is the casual day (round-1 playtests: escape in under 2 minutes): par <= 12, cautious bot within par + 4. */
export const MONDAY_PAR_MAX = 14;
export const MONDAY_CAUTIOUS_OVER = 4;

/** One more guard from Tuesday (4 on Friday to Sunday) and par bands 1–2 ticks higher than before. */
export const WEEKDAYS: readonly Knobs[] = [
  row("Mon", 2, 1, [4, 5], [1, 3], null, MONDAY_PAR_MAX, MONDAY_CAUTIOUS_OVER, false),
  row("Tue", 3, 2, [5, 6], [3, 5]),
  row("Wed", 3, 1, [5, 7], [3, 5]),
  row("Thu", 3, 2, [6, 7], [4, 7], "twofaced"),
  row("Fri", 4, 2, [6, 7], [4, 7], "flicker"),
  row("Sat", 4, 2, [6, 8], [5, 8]),
  row("Sun", 4, 2, [7, 8], [5, 8]),
];

/** On a `hard` weekday: the reasoning bot (bots.ts cautiousBot, one turn ahead) must still escape within
 *  CAUTIOUS_MAX_TICKS with at most HARD_SEEN_MAX catches, but not cleanly within par + HARD_EASY_SLACK ticks. */
export const HARD_SEEN_MAX = 2;
export const HARD_EASY_SLACK = 2;
/** Generator 4 on: on a hard weekday the fastest escape with no detour (only shortest-path steps and
 *  waits, bots.ts directWaitEscape) must take more than par + DIRECT_SLACK ticks, or not exist. */
export const DIRECT_SLACK = 4;

/**
 * The return fork (round 12, design-round12.md §2): from the gem at the par run's pickup tick, two distinct ways home
 * within RETURN_SLACK ticks of the best, each after at most RETURN_WAIT_MAX waits on the gem. Distinct = a different
 * first cell off the gem and at most RETURN_SHARE_MAX of the smaller route's cells shared (0.5 and 2 waits gave
 * Thursday fallbacks and 1.5 s generation at p95: dev/forks.ts).
 * Applies only to posts made by generator GEN_FORK or later (the version is stored with each post, so posts made by
 * an older build keep their vault, roster and echoes).
 */
export const GEN_FORK = 2;
/** Version 3: guards on the day's dice. Every post, whatever version made it, is now built with them. */
/** Version 4: no weekday twists; Thursday and Friday play the plain rule. Older posts keep theirs. */
export const GEN_PLAIN = 4;
/** Version 5: a careful reader never has to gamble; see CAREFUL_SLACK. */
export const GEN_SAFE = 5;
/** Version 6: only the light after the move catches. Posts made by 1–5 are still generated under their
 *  old detection rule (sim.ts World.lightBefore), so they keep their exact vault, guards and echoes; play is the new rule. */
export const GEN_LIGHT = 6;
export const GEN_CURRENT = 6;
/** Generator 5 on: a reader who only takes moves that are safe one turn ahead (bots.ts carefulEscape) can escape within
 *  par + CAREFUL_SLACK ticks, so a careful first run never reaches a turn where every move could be lit. */
export const CAREFUL_SLACK = 10;
export const RETURN_FORK_DAYS: readonly boolean[] = [false, true, true, true, true, true, true];
export const RETURN_SLACK = 2;
export const RETURN_SHARE_MAX = 0.67;
export const RETURN_WAIT_MAX = 3;
/** Gem re-picks per layout when only the fork rule fails. */
export const GEM_TRIES = 3;
