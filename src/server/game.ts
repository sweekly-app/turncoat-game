// Turncoat server logic over a minimal Redis-like store (Devvit Redis in production, an in-memory store in
// tests and the preview). Game rules live in src/core; this file only stores, freezes and validates.
//
// Personal data kept (legal.md item 1): the Reddit user id (t2_…) as the key for best score, streak and the
// player's frozen roster; the echo route; and the username only for players who pressed "Post my echo". The echo
// record also holds the two calling-card ids the player picked (no free text); they go with the record.
// Every key has a TTL (see TTL below); "Remove my echo" deletes the comment, the route and the username at once.
// The echo comments the app posts show a username too, so no name outlives 30 days anywhere the app controls:
// echoes can be posted only while a post is younger than ECHO_DAYS, and the 15-minute job deletes every echo
// comment and echo record of a post once it is ECHO_DAYS old (expireEchoes), using a per-post list of the
// app's echo comment ids (K.comments, no names) that outlives the post's other records.
import {
  generateDay, weekdayOf, knobsFor, GEN_CURRENT, rosterWorld, replayRoute, replayLog, parseRunLog, RUN_LOG_MAX, echoLimit, selectRoster, planRosterWrite, servedVersion,
  rosterSignature, formatEchoCode, findEchoCode, routeGlyph, ghostPool, replayGhosts, isServable, resultLine, parLabel,
  shareLine, scoreOf, betterResult, rankAmong, rankLine, WEEKDAYS, twistFor, parseCard, cardText, catchLine, DEFAULT_CARD,
  type Candidate, type CallingCard, type Day, type Ghost, type RosterSpec, type SeatSpec,
} from "../core/index.ts";
import type {
  EchoStatus, EndCard, Me, SeatLabel, ShownGhost, StartResponse, StateResponse, SubmitResponse, EchoResponse, TwistInfo, VaultDTO,
} from "../shared/api.ts";
import type { CommentInfo, Platform, Store } from "./store.ts";

export type { Platform, Store } from "./store.ts";

const DAY_S = 86400;
/** Retention, in seconds. README and the privacy note must quote these (L-002). */
export const TTL = {
  /** Everything about one daily post: rosters, frozen versions, bests, echoes (with usernames), scores, counters.
   *  Counted from the post's date (00:00 UTC), not from the last write: see postTtl.
   *  Usernames go sooner: expireEchoes drops every echo record and echo comment when the post is ECHO_DAYS old. */
  post: 30 * DAY_S,
  /** The per-post list of the app's echo comment ids (no usernames), also counted from the post's date; a little
   *  longer than `post`, so the job that deletes the comments at ECHO_DAYS can still find them (and retry) after
   *  the echo records expire. Kept to day 40: from HAND_DELETE_DAY a failed delete is logged for a
   *  hand delete, so no echo comment of ours stays up past day 40. */
  comments: 40 * DAY_S,
  /** A player's streak record, counted from their last escape. */
  user: 365 * DAY_S,
  /** The post index (date -> post id, post id -> number); no personal data. */
  index: 400 * DAY_S,
  /** The per-post submit lock hash (fields are deleted after each submit). */
  lock: DAY_S,
} as const;

/** A post's echo comments (and the usernames they show) are deleted once the post is this many days old;
 *  "Post my echo" closes at the same age, so no echo comment lives 30 days. */
export const ECHO_DAYS = 29;
/** From this post age a still-failing echo comment delete is logged ("turncoat DELETE BY HAND") for the ops
 *  hand delete; the job keeps retrying until the id list expires at day 40. */
export const HAND_DELETE_DAY = 33;

/** Seconds left until `life` seconds after the post's date (00:00 UTC), at least 1: every write to a per-post key
 *  sets this, so a late write (an archive replay, a new best) never moves the post's expiry. */
export function postTtl(post: Pick<PostRef, "date">, now: number, life: number = TTL.post): number {
  const end = Date.parse(post.date + "T00:00:00Z") + life * 1000;
  return Math.max(1, Math.floor((end - now) / 1000));
}

export const K = {
  /** "_first" -> date of post #1; date -> post id ("pending" while it is being created). */
  posts: "tc:posts",
  /** post id -> {"n", "date"}. */
  meta: "tc:meta",
  /** "latest" -> version; "v<k>" -> RosterSpec JSON. */
  roster: (n: number) => `tc:r:${n}`,
  /** uid -> frozen version; "<uid>:s<seat>" -> 1 once that seat spotted the player. */
  play: (n: number) => `tc:play:${n}`,
  /** uid -> {ticks, spots, par, moves}. */
  best: (n: number) => `tc:best:${n}`,
  /** "thieves" -> players who broke in; "board" -> the watch-board comment id. */
  stats: (n: number) => `tc:stats:${n}`,
  /** echo code -> {uid, name, moves, ticks, spots, par, commentId, createdAt, card: {emblem, line} ids}. */
  echo: (n: number) => `tc:echo:${n}`,
  /** echo comment id -> echo code: every echo comment the app posted on the post (no usernames). */
  comments: (n: number) => `tc:cids:${n}`,
  /** uid -> echo code ("pending" while posting). */
  mine: (n: number) => `tc:mine:${n}`,
  /** echo code -> last comment score; "<code>@chk" -> ms of the last deleted-account check; "<code>@since" -> ms the
   *  echo first joined the watch; "<code>@shown" -> the catch count its comment shows (edited only on change). */
  score: (n: number) => `tc:score:${n}`,
  /** owner uid -> thieves their echo spotted. */
  spots: (n: number) => `tc:spots:${n}`,
  /** uid -> ms (one submit per player at a time). */
  lock: (n: number) => `tc:lock:${n}`,
  /** "streak", "bestStreak", "lastN". */
  user: (uid: string) => `tc:user:${uid}`,
};

/** `gen`: the generator version the post was made with (absent = 1, posts made before round 12); see GEN_FORK. */
export type PostRef = { readonly id: string; readonly n: number; readonly date: string; readonly gen?: number };
/** A stored or posted generator version, or 1 for a post made before versions were stored. */
export const genOf = (g: unknown): number => (Number.isInteger(g) && (g as number) >= 1 && (g as number) <= GEN_CURRENT ? (g as number) : 1);

export interface Ctx {
  readonly store: Store;
  readonly platform?: Platform;
  readonly post: PostRef;
  readonly uid?: string;
  readonly now: number;
  /** 4+ random bytes for echo codes; crypto.getRandomValues by default (tests inject). */
  readonly random?: () => Uint8Array;
}

// ---------- dates ----------
export const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const isIsoDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
export const addDays = (iso: string, d: number): string => isoDay(Date.parse(iso + "T00:00:00Z") + d * DAY_S * 1000);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / (DAY_S * 1000));
/** The next daily post: 00:00 UTC after `now`. */
export const nextPostAt = (now: number): number => Date.parse(addDays(isoDay(now), 1) + "T00:00:00Z");

// ---------- the day (pure, cached) ----------
const dayCache = new Map<string, Day>();
export function dayFor(post: Pick<PostRef, "n" | "date" | "gen">): Day {
  const gen = genOf(post.gen);
  const key = `${post.n}:${post.date}:${gen}`;
  let d = dayCache.get(key);
  if (!d) {
    d = generateDay(post.n, weekdayOf(post.date), gen);
    if (dayCache.size > 32) dayCache.delete(dayCache.keys().next().value!);
    dayCache.set(key, d);
  }
  return d;
}

export function vaultDTO(day: Day): VaultDTO {
  const v = day.vault;
  return { walls: Array.from(v.walls), door: v.door, threshold: v.threshold, gem: v.gem, dist: v.dist, base: v.base, template: v.template, symmetry: v.symmetry };
}

// ---------- small store helpers ----------
const parse = <T>(s: string | undefined | null): T | null => {
  if (!s) return null;
  try { return JSON.parse(s) as T; } catch { return null; }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface BestRec { ticks: number; spots: number; par: number; moves?: string }
export interface EchoRec {
  uid: string; name: string; moves: string; ticks: number; spots: number; par: number; commentId: string; createdAt: number;
  /** The calling card's ids (absent on records written before cards: DEFAULT_CARD). */
  card?: CallingCard;
}
/** An echo record's calling card (validated; DEFAULT_CARD when absent or unknown). */
const cardOf = (r: Pick<EchoRec, "card">): CallingCard => parseCard(r.card) ?? DEFAULT_CARD;
interface UserRec { streak: number; bestStreak: number; lastN: number }

async function echoIndex(store: Store, n: number): Promise<{ byCode: Map<string, EchoRec>; byUid: Map<string, EchoRec & { code: string }> }> {
  const all = await store.hGetAll(K.echo(n));
  const byCode = new Map<string, EchoRec>(), byUid = new Map<string, EchoRec & { code: string }>();
  for (const [code, raw] of Object.entries(all)) {
    const r = parse<EchoRec>(raw);
    if (!r) continue;
    byCode.set(code, r);
    byUid.set(r.uid, { ...r, code });
  }
  return { byCode, byUid };
}

// ---------- daily posts (claim-or-release, atomic HSETNX) ----------

/** Reserves the daily post for `date`. Returns its number, or null when that date is already posted or posting. */
export async function claimDailyPost(store: Store, date: string): Promise<number | null> {
  await store.hSetNX(K.posts, "_first", date);
  const first = (await store.hGet(K.posts, "_first")) ?? date;
  if ((await store.hSetNX(K.posts, date, "pending")) !== 1) return null;
  await store.expire(K.posts, TTL.index);
  return Math.max(1, daysBetween(first, date) + 1);
}
export async function recordDailyPost(store: Store, post: PostRef): Promise<void> {
  await store.hSet(K.posts, { [post.date]: post.id });
  await store.hSet(K.meta, { [post.id]: JSON.stringify({ n: post.n, date: post.date, ...(post.gen ? { gen: post.gen } : {}) }) });
  await store.expire(K.posts, TTL.index);
  await store.expire(K.meta, TTL.index);
}
export async function releaseDailyPost(store: Store, date: string): Promise<void> {
  await store.hDel(K.posts, [date]);
}
/** The post a post id plays, from the index (comment triggers carry only the id). */
export async function postById(store: Store, id: string): Promise<PostRef | null> {
  const pid = id.startsWith("t3_") ? id : `t3_${id}`;
  const m = parse<{ n: number; date: string; gen?: number }>(await store.hGet(K.meta, pid));
  return m && Number.isInteger(m.n) && isIsoDay(m.date) ? { id: pid, n: m.n, date: m.date, gen: genOf(m.gen) } : null;
}
export function postTitle(n: number, date: string, gen = GEN_CURRENT): string {
  const wd = weekdayOf(date);
  const tw = knobsFor(wd, gen).twist ? twistFor(wd) : null;
  return `Turncoat #${n} (${tw?.name ?? WEEKDAYS[wd].name}) · ${TAGLINE}`;
}

/** The day's twist for the client, or null. */
export function twistInfo(day: Day): TwistInfo | null {
  const t = day.knobs.twist ? twistFor(day.weekday) : null;
  return t ? { id: t.id, name: t.name, rule: t.rule } : null;
}

/** Number of the newest daily post (0 when none). */
async function latestNumber(store: Store, now: number): Promise<number> {
  const first = await store.hGet(K.posts, "_first");
  if (!first) return 0;
  const today = isoDay(now);
  const nToday = daysBetween(first, today) + 1;
  const id = await store.hGet(K.posts, today);
  return id && id !== "pending" ? nToday : nToday - 1;
}

// ---------- rosters ----------

async function latestRoster(store: Store, post: PostRef, day: Day, now: number): Promise<{ version: number; roster: RosterSpec }> {
  const key = K.roster(post.n);
  const latest = await store.hGet(key, "latest");
  if (latest !== undefined) {
    const r = parse<RosterSpec>(await store.hGet(key, `v${latest}`));
    if (isServable(r)) return { version: Number(latest), roster: r };
    // a version stored before the guards moved on dice cannot be served; the night watch of the day's dice
    // becomes the next version (the roster job seats the echoes again on its next run)
    if (r && Number.isInteger(Number(latest))) {
      const v = Number(latest) + 1;
      if ((await store.hSetNX(key, `v${v}`, rosterSignature(day.v0))) === 1) await store.hSet(key, { latest: String(v) });
      const now2 = await store.hGet(key, "latest");
      const r2 = parse<RosterSpec>(await store.hGet(key, `v${now2}`));
      if (isServable(r2)) return { version: Number(now2), roster: r2 };
      return { version: v, roster: day.v0 };
    }
  }
  // first touch of this post (or its data expired): roster v0 is the night watch
  await store.hSetNX(key, "v0", rosterSignature(day.v0));
  await store.hSetNX(key, "latest", "0");
  await store.expire(key, postTtl(post, now));
  return { version: 0, roster: day.v0 };
}

async function rosterAt(store: Store, post: PostRef, day: Day, version: number, now: number): Promise<{ version: number; roster: RosterSpec }> {
  const r = parse<RosterSpec>(await store.hGet(K.roster(post.n), `v${version}`));
  return isServable(r) ? { version, roster: r } : latestRoster(store, post, day, now);
}

/** The roster this player faces: their frozen version, else the latest. */
async function served(ctx: Ctx, day: Day): Promise<{ version: number; roster: RosterSpec; frozen: boolean }> {
  const latest = await latestRoster(ctx.store, ctx.post, day, ctx.now);
  const f = ctx.uid ? await ctx.store.hGet(K.play(ctx.post.n), ctx.uid) : undefined;
  const ver = servedVersion(f !== undefined ? Number(f) : null, latest.version);
  const r = ver === latest.version ? latest : await rosterAt(ctx.store, ctx.post, day, ver, ctx.now);
  return { ...r, frozen: f !== undefined };
}

/** Freezes the latest version for a logged-in player (first "Break in" of the day). Atomic. */
async function freeze(ctx: Ctx, day: Day): Promise<void> {
  if (!ctx.uid) return;
  const latest = await latestRoster(ctx.store, ctx.post, day, ctx.now);
  if ((await ctx.store.hSetNX(K.play(ctx.post.n), ctx.uid, String(latest.version))) === 1) {
    await ctx.store.hIncrBy(K.stats(ctx.post.n), "thieves", 1);
    await ctx.store.expire(K.stats(ctx.post.n), postTtl(ctx.post, ctx.now));
  }
  await ctx.store.expire(K.play(ctx.post.n), postTtl(ctx.post, ctx.now));
}

function labelsFor(roster: RosterSpec, byUid: Map<string, EchoRec>): { labels: SeatLabel[]; captainName: string | null } {
  const labels = roster.walkers.map((s): SeatLabel => {
    const rec = s.kind === "echo" ? byUid.get(s.uid) : undefined;
    return { seat: s.seat, kind: s.kind, captain: s.captain, name: rec?.name ?? null, card: rec ? cardOf(rec) : null };
  });
  const cap = labels.find((l) => l.captain && l.name);
  return { labels, captainName: cap?.name ?? null };
}

// ---------- players ----------

async function readUser(store: Store, uid: string): Promise<UserRec> {
  const h = await store.hGetAll(K.user(uid));
  return { streak: Number(h.streak || 0), bestStreak: Number(h.bestStreak || 0), lastN: Number(h.lastN || 0) };
}

/** M1: a best stored by an older build is ignored when its route no longer replays cleanly on the post's
 *  current day (a live post whose board changed after the guards moved on dice), so it never blocks a new best, shows a stale end card or
 *  posts a route that does not fit the board. A best without a route is kept as it is. */
function liveBest(day: Day, raw: string | null | undefined): BestRec | null {
  const b = parse<BestRec>(raw ?? undefined);
  if (!b || !b.moves) return b;
  return replayRoute(rosterWorld(day.vault, day.v0), b.moves).ok ? b : null;
}

async function meFor(ctx: Ctx): Promise<Me> {
  if (!ctx.uid) return { loggedIn: false, best: null, streak: 0, bestStreak: 0, echo: null };
  const n = ctx.post.n;
  const [bestRaw, user, code, latestN] = await Promise.all([
    ctx.store.hGet(K.best(n), ctx.uid), readUser(ctx.store, ctx.uid), ctx.store.hGet(K.mine(n), ctx.uid), latestNumber(ctx.store, ctx.now),
  ]);
  const b = liveBest(dayFor(ctx.post), bestRaw);
  const alive = user.lastN > 0 && user.lastN >= latestN - 1;
  const posted = Boolean(code && code !== "pending");
  const rec = posted ? parse<EchoRec>(await ctx.store.hGet(K.echo(n), code!)) : null;
  const echo: EchoStatus | null = code
    ? { code: posted ? code : "", posted, card: rec ? cardOf(rec) : null, ticks: rec ? rec.ticks : null, current: !rec || !b?.moves || rec.moves === b.moves }
    : null;
  return { loggedIn: true, best: b ? { ticks: b.ticks, spots: b.spots, par: b.par } : null, streak: alive ? user.streak : 0, bestStreak: user.bestStreak, echo };
}

async function isCurrent(store: Store, post: PostRef, now: number): Promise<boolean> {
  return post.n >= (await latestNumber(store, now));
}

/** The end card: result (score = ticks + seen), share line, rank among this post's other stored results, and the
 *  payoff replay against today's other escapes (or practice thieves, the solver's routes). `archive` names the post in the rank and payoff
 *  lines when it is not the newest. */
async function endCard(store: Store, post: PostRef, day: Day, uid: string | undefined, best: Required<BestRec>, archive = false, run: BestRec = best): Promise<EndCard> {
  const [all, { byUid }] = await Promise.all([store.hGetAll(K.best(post.n)), echoIndex(store, post.n)]);
  const stored: (Ghost & { ticks: number })[] = [];
  const others: BestRec[] = [];
  for (const [who, raw] of Object.entries(all)) {
    if (who === uid) continue;
    const b = liveBest(day, raw);
    if (!b || !Number.isFinite(b.ticks) || !Number.isFinite(b.par)) continue;
    others.push({ ticks: b.ticks, spots: Number(b.spots) || 0, par: b.par });
    if (!b.moves) continue;
    const name = byUid.get(who)?.name;
    stored.push({ kind: "player", label: name ? `u/${name}` : "a thief", moves: b.moves, ticks: b.ticks });
  }
  // named ghosts first, then shortest, then by route (deterministic)
  stored.sort((a, b) => Number(b.label.startsWith("u/")) - Number(a.label.startsWith("u/")) || a.ticks - b.ticks || (a.moves < b.moves ? -1 : a.moves > b.moves ? 1 : 0));
  const pool = ghostPool(stored.map(({ kind, label, moves }) => ({ kind, label, moves })), rosterWorld(day.vault, day.v0));
  // the card's result, rank and share line are the run just played (a card that always showed the
  // stored best read as "always 14 ticks, never seen"); the replay and the echo are the stored best, named beside it
  const r = { ticks: run.ticks, par: run.par, spots: Number(run.spots) || 0 };
  const rank = rankAmong(r, others);
  const isBest = run.ticks === best.ticks && r.spots === best.spots;
  const base = {
    // one share rule (round 7): Copy and Post both carry the stored best; the card's result line is this run
    ...r, score: scoreOf(r), result: resultLine(r), parLabel: parLabel(r),
    share: shareLine({ ticks: best.ticks, par: best.par, spots: Number(best.spots) || 0, post: post.n }), moves: best.moves,
    rank: rank ? { ...rank, line: rankLine(rank, archive ? post.n : undefined)! } : null,
    best: isBest ? null : { ticks: best.ticks, spots: best.spots, score: scoreOf(best) },
  };
  // a route longer than the echo limit (the whole shift, so never in practice): no replay, no Post
  if (best.moves.length > echoLimit(best.par)) return { ...base, replay: null };
  // the replay walks the player's escape beside up to three other thieves on the day's guards (same dice for
  // everyone, so it shows routes, not catches; an echo's catches are the real ones on its comment)
  const ghosts = replayGhosts(pool, best.moves);
  const shown: ShownGhost[] = ghosts.map((g) => ({ kind: g.kind, label: g.label, moves: g.moves }));
  return { ...base, replay: { shown, line: replayLine(shown, archive ? post.n : undefined) } };
}

/** The end card's replay line: who walks beside the player's escape. */
export function replayLine(shown: readonly ShownGhost[], archivePost?: number): string {
  const players = shown.filter((g) => g.kind === "player").length;
  const when = archivePost ? `on #${archivePost}` : "today";
  if (!shown.length) return "Your escape, alone on the board.";
  if (!players) return `Your escape beside ${plural(shown.length, "practice thief", "practice thieves")} (solver routes).`;
  return `Your escape beside ${plural(players, "other thief", "other thieves")} ${when}${players < shown.length ? " and a practice thief" : ""}.`;
}

/** Day-2 return lines (design.md §6), about the previous daily post. */
async function returnLines(ctx: Ctx): Promise<StateResponse["returnLines"]> {
  const none = { personal: null, captain: null };
  const pn = ctx.post.n - 1;
  if (pn < 1) return none;
  const prevId = await ctx.store.hGet(K.posts, addDays(ctx.post.date, -1));
  if (!prevId || prevId === "pending") return none;
  const prev = await postById(ctx.store, prevId);
  const raw = parse<RosterSpec>(await ctx.store.hGet(K.roster(pn), `v${(await ctx.store.hGet(K.roster(pn), "latest")) ?? 0}`));
  // H1: never a guessed generator; without its index record the previous post has no captain line
  const roster = raw ?? (prev ? dayFor(prev).v0 : null);
  if (!roster) return none;
  const [{ byUid }, scores] = await Promise.all([echoIndex(ctx.store, pn), ctx.store.hGetAll(K.score(pn))]);
  const capRec = roster.captain ? byUid.get(roster.captain) : undefined;
  const upvotes = (code: string) => plural(Number(scores[code] ?? 0), "upvote", "upvotes");
  const captain = !roster.captain
    ? `#${pn} was kept by the night watch`
    : capRec ? `Yesterday's Captain: u/${capRec.name} (${upvotes(capRec.code)})` : `#${pn} was kept by the watch`;
  let personal: string | null = null;
  const uid = ctx.uid;
  if (uid) {
    const spotted = Number((await ctx.store.hGet(K.spots(pn), uid)) ?? 0);
    const thieves = plural(spotted, "thief", "thieves");
    const mine = byUid.get(uid);
    if (roster.captain === uid) personal = `You were Captain of #${pn} · spotted ${thieves}`;
    else if (roster.walkers.some((s) => s.kind === "echo" && s.uid === uid)) personal = `Your echo stood watch on #${pn} · spotted ${thieves}`;
    else if (mine) {
      const watch = roster.walkers.flatMap((s) => (s.kind === "echo" && byUid.get(s.uid) ? [`u/${byUid.get(s.uid)!.name}`] : []));
      personal = `Your echo got ${upvotes(mine.code)} · #${pn}'s watch: ${watch.length ? watch.join(", ") : "the night watch"}`;
    } else {
      const b = parse<BestRec>(await ctx.store.hGet(K.best(pn), uid));
      if (b) personal = `#${pn}: scored ${scoreOf({ ticks: b.ticks, spots: Number(b.spots) || 0 })} (par ${b.par}) · post today's echo to stand watch`;
    }
  }
  return { personal, captain };
}

// ---------- routes' logic ----------

/** The roster as sent to clients: no player ids (the client needs only routes, seats and the Captain flag). */
export function publicRoster(r: RosterSpec): RosterSpec {
  return { ...r, captain: null, walkers: r.walkers.map((s): SeatSpec => (s.kind === "echo" ? { ...s, uid: "" } : s)) };
}

export async function getState(ctx: Ctx): Promise<StateResponse> {
  const day = dayFor(ctx.post);
  const n = ctx.post.n;
  const [srv, { byUid }, me, thieves, archive, lines, bestRaw, board] = await Promise.all([
    served(ctx, day), echoIndex(ctx.store, n), meFor(ctx), ctx.store.hGet(K.stats(n), "thieves"),
    isCurrent(ctx.store, ctx.post, ctx.now).then((c) => !c), returnLines(ctx),
    ctx.uid ? ctx.store.hGet(K.best(n), ctx.uid) : Promise.resolve(undefined), ctx.store.hGet(K.stats(n), "board"),
  ]);
  const best = liveBest(day, bestRaw);
  const { labels, captainName } = labelsFor(srv.roster, byUid);
  return {
    type: "state", post: n, date: ctx.post.date, weekday: day.knobs.name, archive, vault: vaultDTO(day),
    roster: publicRoster(srv.roster), version: srv.version, frozen: srv.frozen, thieves: Number(thieves ?? 0), labels, captainName,
    beam: day.knobs.beam, twist: twistInfo(day), me, returnLines: lines, nextPostAt: nextPostAt(ctx.now),
    end: best?.moves ? await endCard(ctx.store, ctx.post, day, ctx.uid, best as Required<BestRec>, archive) : null,
    boardUrl: board && board !== "pending" ? commentUrl(ctx.post.id, board) : null,
    ...(await dayLinks(ctx.store, ctx.post, ctx.now, archive)),
  };
}

export async function start(ctx: Ctx): Promise<StartResponse> {
  const day = dayFor(ctx.post);
  await freeze(ctx, day);
  const srv = await served(ctx, day);
  const { byUid } = await echoIndex(ctx.store, ctx.post.n);
  return { type: "start", roster: publicRoster(srv.roster), version: srv.version, frozen: srv.frozen, ...labelsFor(srv.roster, byUid) };
}

/** Per-player mutex on an atomic HSETNX; a lock older than LOCK_MS (a crashed request) is taken over. */
export const LOCK_MS = 15000;
async function acquireLock(store: Store, n: number, uid: string, now: number, tries = 40): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if ((await store.hSetNX(K.lock(n), uid, String(now))) === 1) {
      await store.expire(K.lock(n), TTL.lock);
      return true;
    }
    const held = Number(await store.hGet(K.lock(n), uid));
    if (Number.isFinite(held) && now - held > LOCK_MS) await store.hDel(K.lock(n), [uid]);
    else await sleep(25);
  }
  return false;
}
const releaseLock = (store: Store, n: number, uid: string) => store.hDel(K.lock(n), [uid]);

/**
 * Replays the run log (every move, wait and restart of the run) against the player's frozen roster: the
 * server derives the escape route and the seen count itself, cross-checks the route with replayRoute, credits the
 * echoes that saw the player, and stores the best and the streak atomically. Any claimed seen count is ignored.
 */
export async function submit(ctx: Ctx, body: unknown): Promise<SubmitResponse> {
  const b = (body && typeof body === "object" ? body : {}) as { log?: unknown };
  if (typeof b.log === "string" && b.log.length > RUN_LOG_MAX) return { type: "submit", ok: false, reason: "too-long" };
  const log = parseRunLog(b.log);
  if (!log) return { type: "submit", ok: false, reason: "bad-request" };
  const day = dayFor(ctx.post);
  const n = ctx.post.n;
  await freeze(ctx, day);
  const { roster } = await served(ctx, day);
  const world = rosterWorld(day.vault, roster);
  const run = replayLog(world, log);
  if (!run.ok) return { type: "submit", ok: false, reason: run.reason, ...(run.at ? { at: run.at } : {}) };
  // any clean escape scores, however long (casual players wander); and every escape can be an echo
  const verdict = replayRoute(world, run.moves, RUN_LOG_MAX);
  if (!verdict.ok) return { type: "submit", ok: false, reason: verdict.reason, ...(verdict.at ? { at: verdict.at } : {}) };
  const rec: Required<BestRec> = { ticks: verdict.ticks, spots: run.seen, par: roster.par, moves: run.moves };
  const current = await isCurrent(ctx.store, ctx.post, ctx.now);
  if (!ctx.uid) {
    // logged out: the run is checked and the end card shown, nothing is saved
    return { type: "submit", ok: true, saved: false, improved: false, end: await endCard(ctx.store, ctx.post, day, undefined, rec, !current), me: await meFor(ctx) };
  }
  const uid = ctx.uid;
  if (!(await acquireLock(ctx.store, n, uid, ctx.now))) return { type: "submit", ok: false, reason: "busy" };
  let improved = false;
  let bestNow: Required<BestRec> = rec;
  try {
    for (const seat of new Set(run.spots.map((sp) => sp.seat))) await creditSpot(ctx, roster, uid, seat);
    const prev = liveBest(day, await ctx.store.hGet(K.best(n), uid));
    // best = the lowest score (ticks + seen), then the fewest times seen
    improved = !prev || !prev.moves || betterResult(rec, { ticks: prev.ticks, spots: Number(prev.spots) || 0 });
    if (improved) {
      await ctx.store.hSet(K.best(n), { [uid]: JSON.stringify(rec) });
      await ctx.store.expire(K.best(n), postTtl(ctx.post, ctx.now));
    } else bestNow = prev as Required<BestRec>;
    // streak: any escape of the newest daily post counts, once per post (the score does not matter)
    if (current) {
      const u = await readUser(ctx.store, uid);
      if (u.lastN !== n) {
        const streak = u.lastN === n - 1 ? u.streak + 1 : 1;
        await ctx.store.hSet(K.user(uid), { streak: String(streak), bestStreak: String(Math.max(streak, u.bestStreak)), lastN: String(n) });
      }
      await ctx.store.expire(K.user(uid), TTL.user);
    }
  } finally {
    await releaseLock(ctx.store, n, uid);
  }
  return { type: "submit", ok: true, saved: true, improved, end: await endCard(ctx.store, ctx.post, day, uid, bestNow, !current, rec), me: await meFor(ctx) };
}

/**
 * Spot attribution (design.md §3), from the server's replay of an escape's log: the seat that saw the player counts
 * them once per post for its owner (an atomic set-if-absent, so repeated and parallel submits count once).
 */
async function creditSpot(ctx: Ctx, roster: RosterSpec, uid: string, seat: number): Promise<void> {
  const s = roster.walkers[seat];
  if (!s || s.kind !== "echo" || s.uid === uid || s.uid === REMOVED) return;
  const n = ctx.post.n;
  if ((await ctx.store.hSetNX(K.play(n), `${uid}:s${seat}`, "1")) === 1) {
    await ctx.store.hIncrBy(K.spots(n), s.uid, 1);
    await ctx.store.expire(K.spots(n), postTtl(ctx.post, ctx.now));
    await ctx.store.expire(K.play(n), postTtl(ctx.post, ctx.now));
  }
}

// ---------- echoes (comments from the app account) ----------

/** Reddit usernames: 3–20 of letters, digits, _ and -. */
export const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
/** Markdown-safe name: underscores escaped so "a_b_c" renders as written. */
const mdName = (name: string) => name.replace(/_/g, "\\_");

/** The legal format (legal.md item 2): the game speaks, the player's name is shown without "u/". */
export const echoHeadline = (name: string, code: string): string => `Turncoat · echo posted by ${mdName(name)} · route ${code}`;

/** The game's tagline: the name "Turncoat" always travels with it or with "by Sweekly Apps" (legal.md item 3). */
export const TAGLINE = "Rob the vault. Then guard it.";

/**
 * The echo comment: the legal headline first, the calling card, the result, the route in a spoiler, the live catch
 * record (`status`, from catchLine; the roster refresh edits it when the count changes) and the tagline last.
 */
export function echoCommentText(
  name: string, code: string, post: number, r: { ticks: number; par: number; spots: number; moves: string }, card: CallingCard, status: string,
): string {
  return [
    echoHeadline(name, code), `Calling card: ${cardText(card)}`, `Escaped #${post} · ${resultLine(r)}`,
    `>!${routeGlyph(r.moves)}!<`, status, TAGLINE,
  ].join("\n\n");
}

/** The 3-line rules, first in the sticky board comment. Reddit joins
 *  single newlines, so the lines are separated by blank lines. Never asks anyone to vote. */
export const RULES_TEXT = [
  "Goal: grab the gem and get back out the door. Each turn you move one tile or wait, then each guard steps forward or turns a quarter.",
  "If a guard's light is on you after the guards move, or you walk into a guard, you are caught: back to the door, +1 to your score. No undo.",
  "Escape, then post your echo: the top-voted echoes guard the vault for the next thieves. A new vault every day at 00:00 UTC; older posts stay playable.",
].join("\n\n");

/** The sticky board comment: the rules, then how the watch is chosen. It never asks anyone to vote. */
export const WATCH_BOARD_TEXT =
  RULES_TEXT + "\n\n" +
  "Turncoat · watch board · by Sweekly Apps\n\n" +
  "Echoes appear below as replies, one for each player who pressed \"Post my echo\". " +
  "The top-voted echoes guard the vault for the next thieves, and each echo keeps its own catch record.";

/** A post's address on Reddit from its id (reddit.com/comments/<post>/); null for a pending or odd id. */
export function postUrl(postId: string | undefined | null): string | null {
  const p = (postId ?? "").replace(/^t3_/, "");
  return /^\w+$/.test(p) && p !== "pending" ? `https://www.reddit.com/comments/${p}/` : null;
}

/** Links between days: the post the day before this one, and the newest
 *  post when this one is an archive post. */
async function dayLinks(store: Store, post: PostRef, now: number, archive: boolean): Promise<{ prevUrl: string | null; todayUrl: string | null }> {
  const [prev, today] = await Promise.all([
    store.hGet(K.posts, addDays(post.date, -1)),
    archive ? store.hGet(K.posts, isoDay(now)).then(async (id) => id && id !== "pending" ? id : store.hGet(K.posts, addDays(isoDay(now), -1))) : Promise.resolve(null),
  ]);
  const todayUrl = archive && today !== post.id ? postUrl(today) : null;
  return { prevUrl: postUrl(prev), todayUrl };
}

/** A comment's address on Reddit from its post and comment ids (reddit.com/comments/<post>/_/<comment>/). */
export function commentUrl(postId: string, commentId: string): string | null {
  const p = postId.replace(/^t3_/, ""), c = commentId.replace(/^t1_/, "");
  return /^\w+$/.test(p) && /^\w+$/.test(c) ? `https://www.reddit.com/comments/${p}/_/${c}/` : null;
}

/** The sticky watch-board comment for the post (created once); the post itself when that is not possible. */
async function watchBoard(ctx: Ctx, platform: Platform): Promise<string> {
  const key = K.stats(ctx.post.n);
  const id = await ctx.store.hGet(key, "board");
  if (id && id !== "pending") return id;
  if (id === "pending" || (await ctx.store.hSetNX(key, "board", "pending")) !== 1) return ctx.post.id;
  try {
    const c = await platform.submitComment(ctx.post.id, WATCH_BOARD_TEXT);
    try { await platform.stickyComment(c); } catch { /* not a moderator: the board stays a normal comment */ }
    await ctx.store.hSet(key, { board: c });
    await ctx.store.expire(key, postTtl(ctx.post, ctx.now));
    return c;
  } catch {
    await ctx.store.hDel(key, ["board"]);
    return ctx.post.id;
  }
}

/** Opens the watch board (with the rules) right after the daily post is created, so the rules are on the post from
 *  the start; the first echo opens it otherwise. Returns the board's id, or the post's id when it could not be made. */
export function openWatchBoard(ctx: Ctx, platform: Platform): Promise<string> {
  return watchBoard(ctx, platform);
}

const randomBytes = () => crypto.getRandomValues(new Uint8Array(4));

/**
 * "Post my echo": stores the best route and the chosen calling card (ids only) under a fresh TC- code and posts the
 * comment from the app account. `body.card` is optional (DEFAULT_CARD); an unknown id is refused ("bad-card").
 */
export async function postEcho(ctx: Ctx, username: string | undefined, body?: unknown): Promise<EchoResponse> {
  if (!ctx.uid) return { type: "echo", ok: false, reason: "login" };
  const rawCard = body && typeof body === "object" ? (body as { card?: unknown }).card : undefined;
  const card = rawCard === undefined || rawCard === null ? DEFAULT_CARD : parseCard(rawCard);
  if (!card) return { type: "echo", ok: false, reason: "bad-card" };
  const platform = ctx.platform;
  if (!platform) return { type: "echo", ok: false, reason: "unavailable" };
  const n = ctx.post.n, uid = ctx.uid, store = ctx.store;
  const best = liveBest(dayFor(ctx.post), await store.hGet(K.best(n), uid));
  if (!best?.moves) return { type: "echo", ok: false, reason: "no-escape" };
  if (best.moves.length > echoLimit(best.par)) return { type: "echo", ok: false, reason: "too-long" };
  if (!username || !USERNAME_RE.test(username)) return { type: "echo", ok: false, reason: "no-name" };
  if (postAgeDays(ctx.post, ctx.now) >= ECHO_DAYS) return { type: "echo", ok: false, reason: "closed" };
  if ((await store.hSetNX(K.mine(n), uid, "pending")) !== 1) return { type: "echo", ok: false, reason: "already-posted" };
  await store.expire(K.mine(n), postTtl(ctx.post, ctx.now));
  let code = "", commentId = "";
  try {
    const rec: EchoRec = {
      uid, name: username, moves: best.moves, ticks: best.ticks, spots: best.spots, par: best.par, commentId: "", createdAt: ctx.now,
      card: { emblem: card.emblem, line: card.line },
    };
    for (let i = 0; i < 8 && !code; i++) {
      const c = formatEchoCode((ctx.random ?? randomBytes)());
      if ((await store.hSetNX(K.echo(n), c, JSON.stringify(rec))) === 1) code = c;
    }
    if (!code) throw new Error("no free echo code");
    await store.expire(K.echo(n), postTtl(ctx.post, ctx.now));
    // the catch record starts from the owner's count on this post (normally 0); the refresh edits it on change
    const caught = Number((await store.hGet(K.spots(n), uid)) ?? 0);
    const text = echoCommentText(username, code, n, best as Required<BestRec>, card, catchLine(caught, null, ctx.post.date));
    const parent = await watchBoard(ctx, platform);
    try {
      commentId = await platform.submitComment(parent, text);
    } catch (e) {
      if (parent === ctx.post.id) throw e;
      commentId = await platform.submitComment(ctx.post.id, text); // the board comment is gone: post top-level
    }
    await store.hSet(K.comments(n), { [commentId]: code });
    await store.expire(K.comments(n), postTtl(ctx.post, ctx.now, TTL.comments));
    await store.hSet(K.echo(n), { [code]: JSON.stringify({ ...rec, commentId }) });
    await store.hSet(K.mine(n), { [uid]: code });
    await store.hSet(K.score(n), { [`${code}@shown`]: String(caught) });
    await store.expire(K.score(n), postTtl(ctx.post, ctx.now));
  } catch (e) {
    // the comment shows the username: never leave one up that no list knows about (M2)
    if (commentId) {
      try { await platform.deleteComment(commentId); await store.hDel(K.comments(n), [commentId]); }
      catch (d) { console.error(`turncoat DELETE BY HAND: echo comment ${commentId} on post #${n} (echo post failed); delete it from the app account`, d); }
    }
    if (code) await store.hDel(K.echo(n), [code]);
    await store.hDel(K.mine(n), [uid]);
    throw e;
  }
  try { await refreshRoster(ctx); } catch (e) { console.error("turncoat refresh after echo", e); }
  return { type: "echo", ok: true, echo: { code, posted: true, card, ticks: best!.ticks, current: true } };
}

/** Marks a removed owner inside stored roster versions (their route stays as an anonymous walker for players
 *  already frozen on that version; it is no longer linked to them). */
export const REMOVED = "removed";

/**
 * Drops one echo at once: the comment (when asked), the stored route, username and calling card, the score and
 * catch-record marks, the player's echo mapping, the route in their best record, and their uid in stored roster
 * versions.
 */
async function dropEcho(store: Store, platform: Platform | undefined, n: number, code: string, deleteComment: boolean): Promise<boolean> {
  const rec = parse<EchoRec>(await store.hGet(K.echo(n), code));
  if (deleteComment && rec?.commentId) {
    if (!platform) return false;
    await platform.deleteComment(rec.commentId); // throws: nothing is dropped, the caller can retry
  }
  await store.hDel(K.echo(n), [code]);
  await store.hDel(K.score(n), [code, `${code}@chk`, `${code}@since`, `${code}@shown`]);
  if (rec?.commentId) await store.hDel(K.comments(n), [rec.commentId]); // deleted now, or already gone
  if (!rec) return true;
  const uid = rec.uid;
  if ((await store.hGet(K.mine(n), uid)) === code) await store.hDel(K.mine(n), [uid]);
  const best = parse<BestRec>(await store.hGet(K.best(n), uid));
  if (best?.moves) {
    const { moves: _drop, ...rest } = best;
    await store.hSet(K.best(n), { [uid]: JSON.stringify(rest) });
  }
  await scrubRosterUid(store, n, uid);
  return true;
}

/** Marks one player's echo as REMOVED in every stored roster version of post n. */
async function scrubRosterUid(store: Store, n: number, uid: string): Promise<void> {
  const versions = await store.hGetAll(K.roster(n));
  const rewrites: Record<string, string> = {};
  for (const [f, raw] of Object.entries(versions)) {
    if (!f.startsWith("v")) continue;
    const r = parse<RosterSpec>(raw);
    if (!r || !r.walkers.some((s) => s.kind === "echo" && s.uid === uid)) continue;
    const walkers = r.walkers.map((s): SeatSpec => (s.kind === "echo" && s.uid === uid ? { ...s, uid: REMOVED, id: `${REMOVED}:${s.seat}` } : s));
    rewrites[f] = JSON.stringify({ ...r, captain: r.captain === uid ? REMOVED : r.captain, walkers });
  }
  if (Object.keys(rewrites).length) await store.hSet(K.roster(n), rewrites);
}

/** "Remove my echo": deletes the comment, the echo route and the stored username at once. */
export async function removeEcho(ctx: Ctx): Promise<EchoResponse> {
  if (!ctx.uid) return { type: "echo", ok: false, reason: "login" };
  const code = await ctx.store.hGet(K.mine(ctx.post.n), ctx.uid);
  if (!code || code === "pending") return { type: "echo", ok: false, reason: "no-echo" };
  try {
    if (!(await dropEcho(ctx.store, ctx.platform, ctx.post.n, code, true))) return { type: "echo", ok: false, reason: "unavailable" };
  } catch (e) {
    console.error("turncoat remove echo", e);
    return { type: "echo", ok: false, reason: "comment-delete-failed" };
  }
  try { await refreshRoster(ctx); } catch (e) { console.error("turncoat refresh after remove", e); }
  return { type: "echo", ok: true, echo: null };
}

// ---------- the roster job ----------

/**
 * Reads the post's comments with scores, maps them to stored echoes (by stored comment id, else by the echo
 * code in an app-account comment), ignores everything else, runs selectRoster, and writes a new version only
 * when the roster changed. Two concurrent runs write a version once (HSETNX on "v<k>"). Then it marks when each
 * seated echo first joined the watch and edits the live catch record of echo comments whose count changed
 * (refreshCatchRecords: at most one edit per comment per refresh).
 */
export async function refreshRoster(ctx: Pick<Ctx, "store" | "platform" | "post" | "now">): Promise<{ version: number; written: boolean; roster: RosterSpec; edited: number }> {
  const { store, post } = ctx;
  const day = dayFor(post);
  const { byCode } = await echoIndex(store, post.n);
  const comments = ctx.platform && byCode.size ? await ctx.platform.listComments(post.id) : [];
  // an echo removed while the listing ran must not be seated again (M1)
  if (byCode.size) {
    const fresh = (await echoIndex(store, post.n)).byCode;
    for (const code of [...byCode.keys()]) if (!fresh.has(code)) byCode.delete(code);
  }
  const byId = new Map(comments.map((c) => [c.id, c]));
  const byEchoCode = new Map<string, (typeof comments)[number]>();
  for (const c of comments) {
    const code = c.byApp ? findEchoCode(c.body) : null;
    if (code && !byEchoCode.has(code)) byEchoCode.set(code, c);
  }
  const live = new Map<string, (typeof comments)[number]>();
  const cands: Candidate[] = [];
  const scores: Record<string, string> = {};
  for (const [code, r] of byCode) {
    if (!r.commentId) continue; // still posting
    const c = byId.get(r.commentId) ?? byEchoCode.get(code);
    if (!c || c.removed) continue;
    live.set(code, c);
    scores[code] = String(c.score);
    cands.push({ commentId: r.commentId, uid: r.uid, moves: r.moves, spots: r.spots, score: c.score, createdAt: r.createdAt });
  }
  if (Object.keys(scores).length) {
    await store.hSet(K.score(post.n), scores);
    await store.expire(K.score(post.n), postTtl(post, ctx.now));
  }
  const next = selectRoster(day, cands, ctx.now);
  const last = await latestRoster(store, post, day, ctx.now);
  const plan = planRosterWrite(last, next);
  let out = { version: last.version, written: false, roster: last.roster };
  if (plan.write && (await store.hSetNX(K.roster(post.n), `v${plan.version}`, rosterSignature(next))) === 1) {
    await store.hSet(K.roster(post.n), { latest: String(plan.version) });
    await store.expire(K.roster(post.n), postTtl(post, ctx.now));
    out = { version: plan.version, written: true, roster: next };
    // and one removed after the re-read: dropEcho deletes the record before it scrubs, so either it sees this
    // version or this check sees the record gone
    const liveIds = new Set([...(await echoIndex(store, post.n)).byCode.values()].map((r) => r.commentId));
    for (const s of next.walkers) if (s.kind === "echo" && !liveIds.has(s.id)) await scrubRosterUid(store, post.n, s.uid);
  }
  if (!byCode.size) return { ...out, edited: 0 };
  // "on watch since": the first refresh that finds the echo on the latest roster (set once, atomically)
  const seatedIds = new Set(out.roster.walkers.flatMap((s) => (s.kind === "echo" ? [s.id] : [])));
  let marked = false;
  for (const [code, r] of byCode) {
    if (r.commentId && seatedIds.has(r.commentId) && (await store.hSetNX(K.score(post.n), `${code}@since`, String(ctx.now))) === 1) marked = true;
  }
  if (marked) await store.expire(K.score(post.n), postTtl(post, ctx.now));
  const edited = await refreshCatchRecords(ctx, byCode, live);
  return { ...out, edited };
}

/**
 * The live catch record: for each live echo comment of the app, the thieves its owner's
 * echo has spotted on this post (K.spots, counted once per thief by the submit replay). The comment is edited only
 * when that count differs from the one it shows, at most once per call, and never once the post is ECHO_DAYS old
 * (the retention cut deletes the comments then). A failed edit is retried on the next refresh.
 */
async function refreshCatchRecords(
  ctx: Pick<Ctx, "store" | "platform" | "post" | "now">, byCode: Map<string, EchoRec>, live: Map<string, CommentInfo>,
): Promise<number> {
  const { store, platform, post } = ctx;
  if (!platform || !live.size || postAgeDays(post, ctx.now) >= ECHO_DAYS) return 0;
  const [spots, marks] = await Promise.all([store.hGetAll(K.spots(post.n)), store.hGetAll(K.score(post.n))]);
  let edited = 0;
  for (const [code, c] of live) {
    const r = byCode.get(code);
    if (!r || !c.byApp) continue;
    const caught = Number(spots[r.uid] ?? 0);
    if (caught === Number(marks[`${code}@shown`] ?? 0)) continue;
    const since = marks[`${code}@since`] ? Number(marks[`${code}@since`]) : null;
    const text = echoCommentText(r.name, code, post.n, r, cardOf(r), catchLine(caught, since, post.date));
    try {
      await platform.editComment(c.id, text);
      await store.hSet(K.score(post.n), { [`${code}@shown`]: String(caught) });
      await store.expire(K.score(post.n), postTtl(post, ctx.now));
      edited++;
    } catch (e) { console.error("turncoat catch record edit", post.n, e); }
  }
  return edited;
}

/** How often one echo owner's account is re-checked, and how many checks one job run may make. */
export const CHECK_EVERY_MS = DAY_S * 1000;
export const CHECKS_PER_RUN = 40;

/**
 * Deleted accounts (legal.md item 1, the 30-day rule): when a stored name no longer resolves, the comment,
 * the name and the echo are dropped. An echo whose comment a moderator removed is dropped the same way.
 * Each echo is checked at most once a day; failed lookups are retried.
 */
export async function sweepDeletedUsers(ctx: Pick<Ctx, "store" | "platform" | "post" | "now">, budget = CHECKS_PER_RUN): Promise<{ checked: number; dropped: number }> {
  const { store, platform, post } = ctx;
  if (!platform) return { checked: 0, dropped: 0 };
  const { byCode } = await echoIndex(store, post.n);
  const marks = await store.hGetAll(K.score(post.n));
  let checked = 0, dropped = 0;
  for (const [code, r] of byCode) {
    if (checked >= budget) break;
    if (!r.commentId || ctx.now - Number(marks[`${code}@chk`] ?? 0) < CHECK_EVERY_MS) continue;
    checked++;
    const exists = await platform.userExists(r.name);
    const removed = exists === false ? false : await platform.commentRemoved(r.commentId);
    if (exists === false || removed === true) {
      try {
        if (await dropEcho(store, platform, post.n, code, true)) dropped++;
      } catch (e) { console.error("turncoat drop deleted user's echo", e); }
    } else if (exists === true && removed === false) {
      await store.hSet(K.score(post.n), { [`${code}@chk`]: String(ctx.now) });
      await store.expire(K.score(post.n), postTtl(post, ctx.now));
    }
  }
  if (dropped) await refreshRoster(ctx);
  return { checked, dropped };
}

/** A comment on one of our posts was deleted (onCommentDelete): drop the echo it carried, then refresh. */
export async function onCommentDeleted(ctx: Pick<Ctx, "store" | "platform" | "post" | "now">, commentId: string): Promise<boolean> {
  const { byCode } = await echoIndex(ctx.store, ctx.post.n);
  for (const [code, r] of byCode) {
    if (r.commentId === commentId) {
      await dropEcho(ctx.store, ctx.platform, ctx.post.n, code, false);
      await refreshRoster(ctx);
      return true;
    }
  }
  return false;
}

/** Whole UTC days since the post's date (0 on the day it is posted). */
export const postAgeDays = (post: Pick<PostRef, "date">, now: number): number => daysBetween(post.date, isoDay(now));

/** Posts aged `fromDays` to `days` whole days, newest first: the scheduler job's two newest (roster refresh), every
 *  post an echo comment may still be on (sweep), and posts past ECHO_DAYS (the retention cut). */
export async function recentPosts(store: Store, now: number, days = Math.ceil(TTL.post / DAY_S), fromDays = 0): Promise<(PostRef & { readonly indexed: boolean })[]> {
  const [all, meta] = await Promise.all([store.hGetAll(K.posts), store.hGetAll(K.meta)]);
  const first = all._first;
  if (!first) return [];
  const out: (PostRef & { readonly indexed: boolean })[] = [];
  const today = isoDay(now);
  for (let d = fromDays; d <= days; d++) {
    const date = addDays(today, -d);
    const id = all[date];
    if (!id || id === "pending") continue;
    // H1: the generator comes from the post's own record, so the job plays the day players play
    const m = parse<{ gen?: number }>(meta[id]);
    out.push({ id, n: daysBetween(first, date) + 1, date, gen: genOf(m?.gen), indexed: m !== null });
  }
  return out;
}

/**
 * The retention cut (legal.md item 1): on a post aged ECHO_DAYS or more, drops every echo at once (comment,
 * route, username, as "Remove my echo" does), then deletes any echo comment still on the post's comment-id list.
 * Runs on posts aged ECHO_DAYS up to the life of that list, so a failed delete is retried on the next run.
 * The watch-board comment carries no names and stays.
 */
export async function expireEchoes(store: Store, platform: Platform | undefined, now: number): Promise<{ deleted: number }> {
  if (!platform) return { deleted: 0 };
  let deleted = 0;
  for (const post of await recentPosts(store, now, Math.ceil(TTL.comments / DAY_S), ECHO_DAYS)) {
    const n = post.n;
    for (const code of Object.keys(await store.hGetAll(K.echo(n)))) {
      try { if (await dropEcho(store, platform, n, code, true)) deleted++; } catch (e) { console.error("turncoat expire echo", n, e); }
    }
    for (const id of Object.keys(await store.hGetAll(K.comments(n)))) {
      try {
        await platform.deleteComment(id);
        await store.hDel(K.comments(n), [id]);
        deleted++;
      } catch (e) {
        const age = postAgeDays(post, now);
        if (age >= HAND_DELETE_DAY) console.error(`turncoat DELETE BY HAND: echo comment ${id} on post #${n}, day ${age}; delete it from the app account before day 40`, e);
        else console.error("turncoat expire echo comment", n, e);
      }
    }
  }
  return { deleted };
}

/** The 15-minute job: refresh the rosters of the two newest posts, the deleted-account sweep, then the
 *  retention cut on posts aged ECHO_DAYS (expireEchoes; a no-op once a post's echoes are gone). */
export async function scheduledRefresh(store: Store, platform: Platform | undefined, now: number): Promise<{ refreshed: number; dropped: number; expired: number }> {
  // the sweep covers every post an echo comment can still be on (the cut below normally ends them at ECHO_DAYS)
  const posts = await recentPosts(store, now, Math.ceil(TTL.comments / DAY_S));
  let refreshed = 0, dropped = 0, budget = CHECKS_PER_RUN;
  for (const [i, post] of posts.entries()) {
    const ctx = { store, platform, post, now };
    // a post with no index record cannot say which generator made it: its roster is left as players froze it
    if (i < 2 && post.indexed) {
      try { await refreshRoster(ctx); refreshed++; } catch (e) { console.error("turncoat refresh", post.n, e); }
    }
    if (budget > 0) {
      try {
        const s = await sweepDeletedUsers(ctx, budget);
        budget -= s.checked;
        dropped += s.dropped;
      } catch (e) { console.error("turncoat sweep", post.n, e); }
    }
  }
  let expired = 0;
  try { expired = (await expireEchoes(store, platform, now)).deleted; } catch (e) { console.error("turncoat expire", e); }
  return { refreshed, dropped, expired };
}
