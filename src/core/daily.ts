// The daily generator (design.md §2, §4): post number + weekday -> vault, weekday knobs, night-watch rails, roster v0.
import {
  CELLS, NW_POOL, RAIL_MAX, RAIL_MIN, SYMMETRY_COUNT, TEMPLATE_COUNT, WEEKDAYS, NAIVE_MONDAY_SEEN_BY, CAUTIOUS_REQUIRED,
  HAND_EVERY, HAND_CYCLE_SLOTS, PROC_TRIES, GEN_FORK, GEN_PLAIN, GEN_SAFE, GEN_LIGHT, CAREFUL_SLACK, DIRECT_SLACK, GEM_TRIES, RETURN_FORK_DAYS, RETURN_SLACK, RETURN_SHARE_MAX, DICE_TRIES, DICE_TRIES_PLAIN, DICE_TRIES_SAFE, MAX_WALKERS, HARD_SEEN_MAX, HARD_EASY_SLACK,
  type Knobs, type Weekday,
} from "./tuning.ts";
import { gemOpen, withLightBefore } from "./sim.ts";
import { moveBetween } from "./grid.ts";
import { forkHolds } from "./solver.ts";
import { rngFor, randInt, shuffle, type Rng } from "./rng.ts";
import { bfsDist, cellOf, inside, openNeighbours, stepCell, xOf, yOf, DX, DY } from "./grid.ts";
import { layoutVariant, makeVault, proceduralLayout } from "./layouts.ts";
import { selectRoster, rosterWorld, firstStepSafe } from "./roster.ts";
import { naiveRoute, playRoute, cautiousBot, directWaitEscape, carefulEscape } from "./bots.ts";
import type { Day, DayBase, GuardPlan, GuardStart, Layout, Vault } from "./types.ts";

/** The weekday's knobs; from generator GEN_PLAIN on, without the weekday twist. */
export const knobsFor = (wd: Weekday, gen = 1): Knobs => (gen >= GEN_PLAIN && WEEKDAYS[wd].twist ? { ...WEEKDAYS[wd], twist: null } : WEEKDAYS[wd]);

/** 0 = Monday … 6 = Sunday for an ISO date "YYYY-MM-DD" (UTC). Pure: no clock is read. */
export function weekdayOf(iso: string): Weekday {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error("bad date");
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw new Error("bad date");
  return ((t.getUTCDay() + 6) % 7) as Weekday;
}

/** The one fixed seeded order of the 30 templates that the hand-made slots walk through. */
export function templateOrder(): number[] {
  return shuffle(rngFor("tc:tpl"), Array.from({ length: TEMPLATE_COUNT }, (_, i) => i));
}
const TEMPLATE_ORDER = templateOrder();

/**
 * Which kind of layout post #post gets: a hand-made template on every HAND_EVERY-th post (1, 4, 7, …), walking
 * the fixed template order with HAND_CYCLE_SLOTS - 30 procedural slots per cycle, so a template returns only every
 * HAND_EVERY · HAND_CYCLE_SLOTS = 93 posts; a procedural layout on every other post.
 */
export function layoutSlot(post: number): { kind: "hand"; template: number } | { kind: "procedural" } {
  if ((post - 1) % HAND_EVERY !== 0) return { kind: "procedural" };
  const slot = Math.floor((post - 1) / HAND_EVERY) % HAND_CYCLE_SLOTS;
  return slot < TEMPLATE_COUNT ? { kind: "hand", template: TEMPLATE_ORDER[slot] } : { kind: "procedural" };
}

/** The candidate layouts for a post, in order: on a hand slot its template under the seeded symmetry and then the
 *  other 7; then (and on procedural slots only) seeded procedural layouts. No other template is ever borrowed, so
 *  the 93-post template cycle holds on every weekday. */
function* layoutCandidates(post: number): Generator<Layout> {
  const slot = layoutSlot(post);
  if (slot.kind === "hand") {
    const sym0 = randInt(rngFor(`tc:sym:${post}`), SYMMETRY_COUNT);
    for (let si = 0; si < SYMMETRY_COUNT; si++) yield layoutVariant(slot.template, (sym0 + si) % SYMMETRY_COUNT);
  }
  for (let i = 0, made = 0; made < PROC_TRIES && i < PROC_TRIES * 20; i++) {
    const l = proceduralLayout(`${post}:${i}`);
    if (l) { made++; yield l; }
  }
}

/** Straight rails and one-turn L rails of 4–6 floor cells avoiding the door, threshold and gem. */
export function enumerateRails(v: Vault): number[][] {
  const ok = (x: number, y: number) => {
    if (!inside(x, y)) return false;
    const c = cellOf(x, y);
    return !v.walls[c] && c !== v.door && c !== v.threshold && c !== v.gem;
  };
  const run = (x: number, y: number, d: number, len: number): number[] | null => {
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      const xx = x + DX[d] * i, yy = y + DY[d] * i;
      if (!ok(xx, yy)) return null;
      out.push(cellOf(xx, yy));
    }
    return out;
  };
  const rails: number[][] = [];
  for (let c = 0; c < CELLS; c++) {
    const x = xOf(c), y = yOf(c);
    if (!ok(x, y)) continue;
    // straight: rightwards and downwards from c
    for (const d of [1, 2]) for (let len = RAIL_MIN; len <= RAIL_MAX; len++) { const r = run(x, y, d, len); if (r) rails.push(r); }
    // L: corner c, a horizontal arm (d1 = R or L) and a vertical arm (d2 = U or D); ordered horizontal end -> corner -> vertical end
    for (const d1 of [1, 3]) for (const d2 of [0, 2]) {
      for (let l1 = 1; l1 < RAIL_MAX; l1++) for (let l2 = 1; l1 + l2 + 1 <= RAIL_MAX; l2++) {
        if (l1 + l2 + 1 < RAIL_MIN) continue;
        const h = run(x, y, d1, l1 + 1), vv = run(x, y, d2, l2 + 1);
        if (!h || !vv) continue;
        rails.push([...h.slice(1).reverse(), c, ...vv.slice(1)]);
      }
    }
  }
  return rails;
}

/** The night-watch pool: rails scored by cells near a shortest door→gem path, seeded ties, ≤ 1 shared cell. */
export function railPool(v: Vault, rng: Rng): number[][] {
  const dD = bfsDist(v.walls, v.door), dG = bfsDist(v.walls, v.gem);
  const onPath: number[] = [];
  for (let i = 0; i < CELLS; i++) if (dD[i] >= 0 && dD[i] + dG[i] === v.dist) onPath.push(i);
  const near = new Uint8Array(CELLS);
  for (let i = 0; i < CELLS; i++) {
    for (const p of onPath) if (Math.abs(xOf(i) - xOf(p)) + Math.abs(yOf(i) - yOf(p)) <= 1) { near[i] = 1; break; }
  }
  const scored = shuffle(rng, enumerateRails(v)).map((r) => ({ r, s: r.reduce((n, c) => n + near[c], 0) }));
  scored.sort((a, b) => b.s - a.s); // stable: ties keep the seeded shuffle order
  const pool: number[][] = [];
  for (const { r } of scored) {
    if (pool.every((q) => q.filter((c) => r.includes(c)).length <= 1)) pool.push(r);
    if (pool.length >= NW_POOL) break;
  }
  return pool;
}

/**
 * The day's guards for dice try `d`: k start tiles taken from the night-watch pool (try 0 takes the pool's
 * first k rails, later tries a seeded pick), each at one end of its rail and facing along it, on distinct tiles.
 */
export function guardPlan(pool: readonly (readonly number[])[], k: number, seed: string, d: number): GuardPlan {
  const rng = rngFor(`tc:guards:${seed}`);
  const order = d === 0 ? pool.map((_, i) => i) : shuffle(rng, pool.map((_, i) => i));
  const starts: GuardStart[] = [];
  for (const i of order) {
    if (starts.length >= k) break;
    const rail = pool[i];
    const flip = d > 0 && rng() < 0.5;
    const a = flip ? rail[rail.length - 1] : rail[0], b = flip ? rail[rail.length - 2] : rail[1];
    if (starts.some((g) => g.cell === a)) continue;
    starts.push({ cell: a, face: moveBetween(a, b) });
  }
  return { seed, starts };
}

/**
 * Round 12: does the map alone (walls, no guards) leave two ways home from this gem? Two open neighbours of the gem
 * whose walk downhill to the door (BFS from the door, the gem left out) is within RETURN_SLACK of the shorter one and
 * shares at most RETURN_SHARE_MAX of the smaller walk's cells (door and threshold not counted). A cheap filter before
 * the roster is built: the guarded check (forkHolds) still decides.
 */
export function mapFork(l: Layout, gem: number): boolean {
  const walls = Uint8Array.from(l.walls);
  walls[gem] = 1;
  const d = bfsDist(walls, l.door);
  const walks: number[][] = [];
  for (let m = 0; m < 4; m++) {
    const n = stepCell(l.walls, gem, m);
    if (n < 0 || d[n] < 0) continue;
    const cells: number[] = [];
    for (let c = n; c !== l.door && c !== l.threshold;) {
      cells.push(c);
      let next = -1;
      for (let k = 0; k < 4 && next < 0; k++) { const j = stepCell(walls, c, k); if (j >= 0 && d[j] === d[c] - 1) next = j; }
      if (next < 0) break;
      c = next;
    }
    walks.push(cells);
  }
  const lens = walks.map((w) => w.length), min = Math.min(...lens);
  for (let i = 0; i < walks.length; i++) for (let j = i + 1; j < walks.length; j++) {
    if (lens[i] > min + RETURN_SLACK || lens[j] > min + RETURN_SLACK) continue;
    const shared = walks[i].filter((c) => walks[j].includes(c)).length;
    if (shared <= RETURN_SHARE_MAX * Math.min(lens[i], lens[j])) return true;
  }
  return false;
}

/** Seeded gem: a floor cell at BFS distance in the weekday range, preferring ≥ 2 approach directions (and on a fork
 *  day, a map fork). -1 if none. */
export function pickGem(l: Layout, kn: Knobs, rng: Rng, fork = false): number {
  const d = bfsDist(l.walls, l.door);
  const all: number[] = [];
  for (let i = 0; i < CELLS; i++) {
    if (l.walls[i] || i === l.door || i === l.threshold) continue;
    if (d[i] >= kn.dist[0] && d[i] <= kn.dist[1]) all.push(i);
  }
  const preferred = all.filter((i) => openNeighbours(l.walls, i) >= 2);
  let from = preferred.length ? preferred : all;
  // a fork day skips a layout with no map fork at all (the guarded check could not pass: round 12 timing)
  if (fork) from = from.filter((i) => mapFork(l, i));
  return from.length ? from[randInt(rng, from.length)] : -1;
}

interface Verdict { readonly ok: boolean; readonly quality: number; readonly forkOnly?: boolean }


/** Every day-level guarantee of design.md §4 that v0 must meet. */
function judge(day: DayBase, v0: Day["v0"], wd: Weekday, needCautious: boolean, gen: number): Verdict {
  const kn = day.knobs, v = day.vault;
  const w = day.lightBefore ? withLightBefore(rosterWorld(v, v0)) : rosterWorld(v, v0);
  const delta = v0.par - v.base;
  const checks = [
    v0.walkers.length === kn.k,
    delta >= kn.band[0] && delta <= kn.band[1],
  ];
  const naive = playRoute(w, naiveRoute(v));
  checks.push(naive.seen && (wd !== 0 || naive.at <= NAIVE_MONDAY_SEEN_BY));
  // generator 5: a careful one-turn reader can always escape within par + CAREFUL_SLACK
  if (gen >= GEN_SAFE) {
    const careful = carefulEscape(w);
    if (careful < 0 || careful > v0.par + CAREFUL_SLACK) return { ok: false, quality: checks.filter(Boolean).length };
  }
  if (kn.hard) {
    // going straight to the gem and back, waiting where needed, is never close to par (a detour wins).
    // Checked first: it is cheap, and it rejects most dice before the reasoning bot runs.
    if (gen >= GEN_PLAIN) {
      const direct = directWaitEscape(w);
      if (!(direct < 0 || direct > v0.par + DIRECT_SLACK)) return { ok: false, quality: checks.filter(Boolean).length };
    }
    // fair (one turn ahead escapes with few catches) but not easy (not clean and fast)
    const bot = cautiousBot(w);
    checks.push(bot.escaped && bot.seen <= HARD_SEEN_MAX && !(bot.seen === 0 && bot.ticks <= v0.par + HARD_EASY_SLACK));
  } else if (needCautious) {
    const bot = cautiousBot(w);
    checks.push(bot.escaped && bot.ticks <= v0.par + kn.cautiousOver);
  }
  checks.push(gemOpen(w).ok && firstStepSafe(w));
  const quality = checks.filter(Boolean).length;
  if (quality === checks.length && day.fork && !forkHolds(w)) return { ok: false, quality, forkOnly: true };
  return { ok: quality === checks.length, quality };
}

/**
 * The day for daily post #post on weekday wd. The layout comes from layoutSlot (a hand-made template every 3rd
 * post, else procedural). If v0 misses a guarantee (k walkers, par - base in the band, the naive run seen — on
 * Monday within 8 moves — and, on a seeded share of posts, the cautious bot escaping), the next candidate layout
 * is tried (layoutCandidates). Every check runs in the day's twist world.
 */
export function generateDay(post: number, wd: Weekday, gen = 1): Day {
  if (!Number.isInteger(post) || post < 1) throw new Error("post must be a positive integer");
  const kn = knobsFor(wd, gen);
  const fork = gen >= GEN_FORK && RETURN_FORK_DAYS[wd] ? (true as const) : undefined;
  const lightBefore = gen < GEN_LIGHT ? (true as const) : undefined;
  const needCautious = rngFor(`tc:caut:${post}:${wd}`)() < CAUTIOUS_REQUIRED[wd];
  let attempts = 0;
  let best: { day: Day; quality: number } | null = null;
  for (const layout of layoutCandidates(post)) {
    attempts++;
    const rng = rngFor(`tc:day:${post}:${wd}:${layout.template}:${layout.symmetry}:${attempts}`);
    // round 12: when only the fork rules fail, the gem is re-picked on the same layout (keeps hand-made templates)
    for (let g = 0; g < (fork ? GEM_TRIES : 1); g++) {
      const gem = pickGem(layout, kn, g === 0 ? rng : rngFor(`tc:gem:${post}:${wd}:${layout.template}:${layout.symmetry}:${g}`), fork !== undefined);
      if (gem < 0) break;
      const vault = makeVault(layout, gem);
      const pool = railPool(vault, rng);
      const k = Math.min(kn.k, MAX_WALKERS, pool.length);
      let forkOnly = false;
      // several seeds of dice per layout and gem; the first that meets every guarantee is the day's
      for (let d = 0; d < (gen >= GEN_SAFE ? DICE_TRIES_SAFE : gen >= GEN_PLAIN ? DICE_TRIES_PLAIN : DICE_TRIES); d++) {
        const guards = guardPlan(pool, k, `${post}:${wd}:${layout.template}:${layout.symmetry}:${attempts}:${g}:${d}`, d);
        if (guards.starts.length < k) break;
        const base: DayBase = { vault, knobs: kn, pool, guards, ...(fork ? { fork } : {}), ...(lightBefore ? { lightBefore } : {}) };
        let v0: Day["v0"];
        try { v0 = selectRoster(base, [], 0); } catch { continue; } // no escape on these dice
        const verdict = judge(base, v0, wd, needCautious, gen);
        const layoutKind = layout.template >= 0 ? "hand" : "procedural";
        const day: Day = { ...base, post, weekday: wd, v0, attempts, fallback: !verdict.ok, layoutKind, gen };
        if (verdict.ok) return playable(day);
        if (!best || verdict.quality > best.quality) best = { day, quality: verdict.quality };
        forkOnly = forkOnly || verdict.forkOnly === true;
      }
      if (!forkOnly) break;
    }
  }
  if (!best) throw new Error("no layout fits this weekday");
  return playable({ ...best.day, attempts });
}

/** A day built under generator 1–5's detection rule, made playable under the current one: the same
 *  vault, guards and seats, with v0's par from the solver of the rule players now play. */
function playable(day: Day): Day {
  if (!day.lightBefore) return day;
  const { lightBefore: _, ...rest } = day;
  return { ...rest, v0: selectRoster(rest, [], 0) };
}
