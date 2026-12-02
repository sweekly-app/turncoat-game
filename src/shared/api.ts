// Types shared by the Turncoat server and client. Everything here is plain JSON.
//
// Endpoints (src/server/routes.ts), all JSON:
//   GET  /api/state        -> StateResponse   the post, the vault, the roster this player faces, labels, twist, me
//   POST /api/start        -> StartResponse   "Break in": freezes the latest roster version for a logged-in player
//   POST /api/submit       SubmitRequest  -> SubmitResponse  the run log of an escape; the server replays it
//   POST /api/echo         EchoRequest    -> EchoResponse    "Post my echo" with a calling card (400 on a bad card)
//   POST /api/echo/remove  {}             -> EchoResponse    "Remove my echo": comment, route, name and card at once
//
// Calling cards: the lists live in src/core/cards.ts (EMBLEMS: 8 {id, name, glyph}; CARD_LINES: 12 {id, text};
// DEFAULT_CARD; parseCard; cardText), exported from src/core/index.ts. Only the two ids travel and are stored; the
// client draws the emblem by id and shows the line text (cardLineOf(id).text) when that echo spots the player.
// Twists: src/core/twists.ts (TWISTS, twistFor, isDarkTick); the roster's `twist` field makes rosterWorld apply it,
// so walkersAt(...).light and litAt(...) already show a Flicker dark tick (own tile only) or a Two-faced back tile.
import type { RosterSpec } from "../core/types.ts";
import type { CallingCard, CardLineId, EmblemId } from "../core/cards.ts";
import type { TwistId } from "../core/tuning.ts";

export type { CallingCard, CardLineId, EmblemId, TwistId };

/** The day's named twist, for the header and the first-run hint: "Flicker Friday" + its one-sentence rule. */
export type TwistInfo = { id: TwistId; name: string; rule: string };

/** A vault as sent to the client (walls as a plain array); the client rebuilds the core Vault from it.
 *  `template` is 0..29 for a hand-made layout and -1 for a procedural one. */
export type VaultDTO = {
  walls: number[];
  door: number;
  threshold: number;
  gem: number;
  dist: number;
  base: number;
  template: number;
  symmetry: number;
};

/** One seat's public label: "u/name" only for echoes whose owner pressed "Post my echo"; `card` is that echo's
 *  calling card (draw the emblem on its badge; show the line when it spots the player), null for the night watch
 *  and for removed echoes. */
export type SeatLabel = { seat: number; kind: "echo" | "night"; name: string | null; captain: boolean; card: CallingCard | null };

/** A ghost the end-card replay animates. */
export type ShownGhost = { kind: "player" | "solver"; label: string; moves: string };

export type EndCard = {
  ticks: number;
  par: number;
  spots: number;
  /** ticks + spots: each time you were seen costs one tick. Lower is better; par is the best possible. */
  score: number;
  /** "17 ticks + 2 seen = 19 · par 16" or "16 ticks · never seen · On par". */
  result: string;
  /** "On par" or "+3" (score over par). */
  parLabel: string;
  /** Spoiler-free share line. */
  share: string;
  /** The player's stored best today when the run just played is not it (the card shows the run; the replay and the
   *  echo are the best); null when this run is the best, on a reload and when logged out. */
  best: { ticks: number; spots: number; score: number } | null;
  /** The route the replay walks (the player's best). */
  moves: string;
  /** Where this result ranks among the post's other stored results; null when it is the first or only one, or
   *  beats none ("Faster than 62% of today's thieves"). */
  rank: { beaten: number; of: number; pct: number; line: string } | null;
  /** Replay: up to three other thieves' escapes that walk beside the player's on the roster world they faced,
   *  and the line under it. Null when the route is longer than ROUTE_MAX ticks: a valid, scored escape that cannot be
   *  posted as an echo (no replay, no Post my echo). */
  replay: { shown: ShownGhost[]; line: string } | null;
};

/** The player's echo on this post: its code, whether the comment is up, and the calling card it was posted with
 *  (null while posting). */
export type EchoStatus = {
  code: string; posted: boolean; card: CallingCard | null;
  /** The posted echo's ticks, and whether it walks today's best route (false after a better escape: the echo keeps
   *  the route it was posted with). null / true while posting. */
  ticks: number | null; current: boolean;
};

export type Me = {
  loggedIn: boolean;
  best: { ticks: number; spots: number; par: number } | null;
  /** Current streak (0 when broken) and best streak; 0 for logged-out players. */
  streak: number;
  bestStreak: number;
  echo: EchoStatus | null;
};

export type StateResponse = {
  type: "state";
  post: number;
  date: string;
  /** "Mon" … "Sun". */
  weekday: string;
  /** An older post: playable, but no streak. */
  archive: boolean;
  vault: VaultDTO;
  /** The roster this player faces: frozen on their first "Break in", else the latest version. */
  roster: RosterSpec;
  version: number;
  frozen: boolean;
  /** Players who broke in today (logged-in players only). */
  thieves: number;
  labels: SeatLabel[];
  captainName: string | null;
  /** The night-watch beam for the replay (weekday B). */
  beam: number;
  /** The weekday's named twist (Two-faced Thursday, Flicker Friday), or null; roster.twist carries the same id. */
  twist: TwistInfo | null;
  me: Me;
  /** Day-2 return lines: the personal line (may be absent) and the "Yesterday's Captain" line. */
  returnLines: { personal: string | null; captain: string | null };
  /** ms since epoch of the next daily post (00:00 UTC). */
  nextPostAt: number;
  /** Present when this player already escaped on this post. */
  end: EndCard | null;
  /** The post of the day before this one (past vaults stay playable), or null. */
  prevUrl: string | null;
  /** The newest daily post, when this one is an archive post; else null. */
  todayUrl: string | null;
  /** Link to the post's sticky watch-board comment (where echoes are voted on), once one exists. */
  boardUrl: string | null;
};

export type StartResponse = { type: "start"; roster: RosterSpec; version: number; frozen: boolean; labels: SeatLabel[]; captainName: string | null };

/** The run log (core/runlog.ts): every move, wait and restart (X) of the run, ending on the escape. The server
 *  replays it and derives the route and the seen count; nothing else in the body is read. */
export type SubmitRequest = { log: string };
export type SubmitResponse =
  | { type: "submit"; ok: true; saved: boolean; improved: boolean; end: EndCard; me: Me }
  | { type: "submit"; ok: false; reason: string; at?: number };

/** "Post my echo". `card` is optional: without it DEFAULT_CARD is used; with an unknown emblem or line id the
 *  server answers 400 { ok: false, reason: "bad-card" } and posts nothing. */
export type EchoRequest = { card?: CallingCard };

/**
 * The echo comment the app posts reads, line by line (blank lines between):
 *   Turncoat · echo posted by {name} · route {code}
 *   Calling card: 🦊 Fox · "Gotcha!"
 *   Escaped #12 · 17 ticks + 2 seen = 19 · par 16
 *   >!route glyph!<
 *   No thieves caught yet   (edited by the roster refresh when the count changes:
 *                            "Caught 7 thieves so far · on watch since 14:05 UTC")
 *   Rob the vault. Then guard it.
 * Failure reasons: login, unavailable, bad-card, no-escape, too-long (best route over ROUTE_MAX ticks), no-name, closed, already-posted (post);
 * login, no-echo, unavailable, comment-delete-failed (remove).
 */
export type EchoResponse =
  | { type: "echo"; ok: true; echo: EchoStatus | null }
  | { type: "echo"; ok: false; reason: string };

export type ErrorResponse = { type: "error"; status: number; message: string };
