import { test } from "node:test";
import assert from "node:assert/strict";
import { TEMPLATES, layoutVariant, validateLayout, parseLayout, layoutKey, proceduralLayout, deadEnds } from "../src/core/layouts.ts";
import { generateDay, templateOrder, layoutSlot, weekdayOf, enumerateRails } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { solve } from "../src/core/solver.ts";
import { isLit, gemOpen, seenBy, withLightBefore, type World } from "../src/core/sim.ts";
import { replayRoute } from "../src/core/route.ts";
import { naiveRoute, playRoute, cautiousBot } from "../src/core/bots.ts";
import { MONDAY_PAR_MAX, HARD_SEEN_MAX, HARD_EASY_SLACK,
  WEEKDAYS, GEN_CURRENT, GEN_LIGHT, HORIZON, NAIVE_MONDAY_SEEN_BY, NW_POOL, ROUTE_MAX, LAYOUT_NO_REPEAT, PROC_DEAD_ENDS_MAX, PROC_RUN_MAX, FLOOR_MIN, FLOOR_MAX, type Weekday,
} from "../src/core/tuning.ts";
import { bfsDist } from "../src/core/grid.ts";
import { guardFloor } from "../src/core/guards.ts";
import type { Day } from "../src/core/types.ts";

const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
/** Every guarantee is checked over posts 1–POSTS on every weekday (1–120). */
const POSTS = 120;
const cache = new Map<string, Day>();
/** generateDay, memoised for this file (840 days are generated once). */
/** The world a day was generated in: generator 1–5 judged its days under the old light rule (M4), so their
 *  guarantees are checked there; play is the current rule, where every such step is also safe (par can only drop). */
const made = (day: Day): World => (day.gen < GEN_LIGHT ? withLightBefore(rosterWorld(day.vault, day.v0)) : rosterWorld(day.vault, day.v0));
const madePar = (day: Day): number => solve(made(day))!.par;
const dayOf = (post: number, wd: Weekday): Day => {
  const k = `${post}:${wd}`;
  let d = cache.get(k);
  if (!d) { d = generateDay(post, wd); cache.set(k, d); }
  return d;
};

test("30 hand-made templates, each valid under all 8 symmetries", () => {
  assert.equal(TEMPLATES.length, 30);
  const seen = new Set<string>();
  for (let t = 0; t < 30; t++) {
    for (let s = 0; s < 8; s++) {
      const l = layoutVariant(t, s);
      assert.deepEqual(validateLayout(l), [], `template ${t} sym ${s}`);
      seen.add(Array.from(l.walls).join("") + ":" + l.door);
    }
  }
  assert.ok(seen.size >= 200, `distinct variants ${seen.size}`);
});

test("validateLayout rejects a bad alcove, disconnected floor and a floor count out of range", () => {
  const open = ["..#D#..", ".......", ".......", ".......", ".......", ".......", "......."];
  assert.ok(validateLayout(parseLayout(open)).some((e) => e.includes("floor")));
  const noAlcove = ["...D###", "...####", ".#.#.#.", ".......", ".#.#.#.", "...#...", "...#..."];
  assert.ok(validateLayout(parseLayout(noAlcove)).length > 0);
});

test("layout schedule: a template every 3rd post, each template at most once per 93 posts, the rest procedural", () => {
  const o = templateOrder();
  assert.deepEqual([...o].sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i));
  const last = new Map<number, number>();
  let hand = 0;
  for (let p = 1; p <= 1000; p++) {
    const s = layoutSlot(p);
    if ((p - 1) % 3 !== 0) assert.equal(s.kind, "procedural", `post ${p}`);
    if (s.kind !== "hand") continue;
    hand++;
    const prev = last.get(s.template);
    if (prev !== undefined) assert.ok(p - prev >= 93, `template ${s.template} on posts ${prev} and ${p}`);
    last.set(s.template, p);
  }
  assert.ok(hand >= 300 && hand <= 334, `hand slots ${hand}`);
});

test("procedural layouts: seeded, valid, readable (no 2×2 wall blob, short wall runs, few dead ends), varied", () => {
  const keys = new Set<string>();
  let made = 0;
  for (let i = 0; i < 1500; i++) {
    const l = proceduralLayout(`t:${i}`);
    if (!l) continue;
    made++;
    assert.deepEqual(validateLayout(l), [], `seed ${i}`);
    assert.equal(l.template, -1);
    assert.ok(deadEnds(l) <= PROC_DEAD_ENDS_MAX);
    let floor = 0;
    for (let c = 0; c < 49; c++) if (!l.walls[c]) floor++;
    assert.ok(floor >= FLOOR_MIN && floor <= FLOOR_MAX);
    const W = (x: number, y: number) => x >= 0 && y >= 0 && x < 7 && y < 7 && l.walls[y * 7 + x] === 1;
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      assert.ok(!(W(x, y) && W(x + 1, y) && W(x, y + 1) && W(x + 1, y + 1)), `seed ${i}: 2×2 wall at ${x},${y}`);
      let h = 0, v = 0;
      while (W(x + h, y)) h++;
      while (W(x, y + v)) v++;
      assert.ok(h <= PROC_RUN_MAX && v <= PROC_RUN_MAX, `seed ${i}: wall run at ${x},${y}`);
    }
    keys.add(layoutKey(l));
    assert.deepEqual(proceduralLayout(`t:${i}`), l, "deterministic");
  }
  assert.ok(made >= 150, `readable layouts ${made} of 1500 seeds`);
  assert.equal(keys.size, made, "no two seeds gave the same map");
  for (let t = 0; t < 30; t++) assert.ok(!keys.has(layoutKey(layoutVariant(t, 0))), `template ${t} regenerated`);
});

test("layoutKey: the same map under any symmetry has one key; different templates differ", () => {
  for (let t = 0; t < 30; t++) {
    const k = layoutKey(layoutVariant(t, 0));
    for (let s = 1; s < 8; s++) assert.equal(layoutKey(layoutVariant(t, s)), k);
  }
  assert.equal(new Set(Array.from({ length: 30 }, (_, t) => layoutKey(layoutVariant(t, 0)))).size, 30);
});

test(`no layout repeats within ${LAYOUT_NO_REPEAT} days: posts 1–${POSTS}, for every weekday the series can start on`, () => {
  let procedural = 0, hand = 0;
  for (let offset = 0; offset < 7; offset++) {
    const seen = new Map<string, number>();
    for (let p = 1; p <= POSTS; p++) {
      const day = dayOf(p, ((p - 1 + offset) % 7) as Weekday);
      if (day.layoutKind === "hand") hand++; else procedural++;
      assert.equal(day.layoutKind === "hand", day.vault.template >= 0);
      const k = layoutKey(day.vault);
      const prev = seen.get(k);
      assert.ok(prev === undefined || p - prev > LAYOUT_NO_REPEAT, `offset ${offset}: posts ${prev} and ${p} share a layout`);
      seen.set(k, p);
    }
  }
  // the hand-made templates still carry a third of the days (procedural layouts fill the rest)
  assert.ok(hand / (hand + procedural) > 0.25, `hand share ${hand}/${hand + procedural}`);
});

test("weekdayOf maps an ISO date to 0 = Monday … 6 = Sunday", () => {
  assert.equal(weekdayOf("2026-11-16"), 0);
  assert.equal(weekdayOf("2026-11-14"), 5);
  assert.equal(weekdayOf("2026-11-15"), 6);
  assert.throws(() => weekdayOf("2026-13-01"));
});

test("rails: 4–6 cells, adjacent, on floor, avoiding door, threshold and gem", () => {
  const day = generateDay(1, 0);
  const v = day.vault;
  const rails = enumerateRails(v);
  assert.ok(rails.length > NW_POOL);
  for (const r of [...rails, ...day.pool]) {
    assert.ok(r.length >= 4 && r.length <= 6);
    for (let i = 0; i < r.length; i++) {
      assert.equal(v.walls[r[i]], 0);
      assert.ok(r[i] !== v.door && r[i] !== v.threshold && r[i] !== v.gem);
      if (i) assert.equal(Math.abs(r[i] % 7 - r[i - 1] % 7) + Math.abs(Math.floor(r[i] / 7) - Math.floor(r[i - 1] / 7)), 1);
    }
  }
  assert.equal(day.pool.length, NW_POOL);
  for (let a = 0; a < day.pool.length; a++) for (let b = a + 1; b < day.pool.length; b++) {
    assert.ok(day.pool[a].filter((c) => day.pool[b].includes(c)).length <= 1);
  }
});

test("generator is deterministic (hand and procedural days)", () => {
  for (const [p, wd] of [[16, 0], [17, 4], [18, 3]] as [number, Weekday][]) {
    const a = generateDay(p, wd), b = generateDay(p, wd);
    assert.equal(JSON.stringify({ ...a, vault: { ...a.vault, walls: Array.from(a.vault.walls) } }),
      JSON.stringify({ ...b, vault: { ...b.vault, walls: Array.from(b.vault.walls) } }));
  }
});

test("generator: a hand slot uses its template; a procedural slot a generated map", () => {
  let checked = 0;
  for (let p = 1; p <= 30; p++) {
    const slot = layoutSlot(p);
    const day = dayOf(p, ((p - 1) % 7) as Weekday);
    if (slot.kind === "procedural") assert.equal(day.layoutKind, "procedural", `post ${p}`);
    else if (day.layoutKind === "hand") { assert.equal(day.vault.template, slot.template); checked++; }
  }
  assert.ok(checked >= 8, `hand days kept their template ${checked}`);
});

test(`posts 1–${POSTS} on every weekday: v0 solvable, par in band, door never lit, gem open, naive seen, no fallback`, () => {
  let monNaiveLate = 0, fallbacks = 0;
  for (let post = 1; post <= POSTS; post++) {
    for (const wd of ALL_DAYS) {
      const day = dayOf(post, wd);
      const kn = WEEKDAYS[wd];
      const v = day.vault, w = made(day);
      const where = `post ${post} ${kn.name}`;
      if (day.fallback) fallbacks++;
      assert.deepEqual(validateLayout(v), [], where);
      assert.equal(day.v0.walkers.length, kn.k, where);
      assert.ok(day.v0.walkers.every((s) => s.kind === "night" && s.beam === kn.beam), where);
      assert.equal(day.v0.captain, null);
      assert.equal(day.guards.starts.length, kn.k, where);
      assert.deepEqual(day.v0.guards, day.guards, where);
      assert.equal(w.P, HORIZON, where);
      assert.equal(new Set(day.guards.starts.map((g) => g.cell)).size, kn.k, `${where}: guards start on distinct tiles`);
      assert.ok(day.guards.starts.every((g) => guardFloor(v, g.cell) && g.face >= 0 && g.face < 4), `${where}: guards start on floor`);
      assert.equal(day.v0.twist ?? null, kn.twist, where);
      assert.equal(w.twist, kn.twist, where);
      const d = bfsDist(v.walls, v.door)[v.gem];
      assert.ok(d >= kn.dist[0] && d <= kn.dist[1], `${where} dist ${d}`);
      assert.equal(v.base, 2 * d);
      const sol = solve(w);
      assert.ok(sol, `${where} unsolvable`);
      const playPar = solve(rosterWorld(v, day.v0))!.par;
      assert.equal(playPar, day.v0.par, `${where}: v0 carries the par of the rule players play`);
      assert.ok(playPar <= sol!.par, `${where}: the current rule is never harder than the one the day was made under`);
      const delta = sol!.par - v.base;
      assert.ok(delta >= kn.band[0] && delta <= kn.band[1], `${where} par-base ${delta} not in ${kn.band}`);
      assert.equal(replayRoute(w, sol!.moves).ok, true, where);
      for (let t = 0; t < w.P; t++) assert.equal(isLit(w, t, v.door), false, where);
      assert.ok(gemOpen(w).ok, `${where} gem sealed`);
      const naive = playRoute(w, naiveRoute(v));
      assert.ok(naive.seen, `${where} naive run escaped`);
      if (wd === 0 && naive.at > NAIVE_MONDAY_SEEN_BY) monNaiveLate++;
    }
  }
  assert.equal(fallbacks, 0, "no fallback day");
  assert.equal(monNaiveLate, 0, "Monday naive run must be seen within its first 8 moves");
});

test(`cautious 1-step-lookahead bot escapes 100% of Mondays (posts 1–${POSTS})`, () => {
  for (let post = 1; post <= POSTS; post++) {
    const day = dayOf(post, 0);
    const r = cautiousBot(made(day));
    assert.ok(r.escaped, `post ${post}: ${r.reason}`);
    assert.equal(replayRoute(made(day), r.moves).ok, true);
  }
});

test(`cautious bot: >= 90% of Tue–Wed and >= 60% of Thu–Sun, twists included (posts 1–${POSTS})`, () => {
  const rate = (wd: Weekday) => {
    let ok = 0;
    for (let post = 1; post <= POSTS; post++) {
      const day = dayOf(post, wd);
      const w = made(day);
      const bot = cautiousBot(w);
      if (!bot.escaped) continue;
      ok++;
      // a run longer than ROUTE_MAX is a valid escape but not an echo; replay the shorter ones as the server would
      if (bot.moves.length <= ROUTE_MAX) assert.equal(replayRoute(w, bot.moves).ok, true, `post ${post}`);
    }
    return ok / POSTS;
  };
  for (const wd of [1, 2] as Weekday[]) { const r = rate(wd); assert.ok(r >= 0.9, `${WEEKDAYS[wd].name} ${r}`); }
  for (const wd of [3, 4, 5, 6] as Weekday[]) { const r = rate(wd); assert.ok(r >= 0.6, `${WEEKDAYS[wd].name} ${r}`); }
});

test(`tick 0: the step off the door onto the threshold is never seen (posts 1–${POSTS}, every weekday, every generator)`, () => {
  for (let post = 1; post <= POSTS; post++) {
    for (const wd of ALL_DAYS) {
      for (const gen of [1, GEN_CURRENT]) {
        const day = gen === 1 ? dayOf(post, wd) : generateDay(post, wd, gen);
        const w = made(day);
        // the door's only exit is the threshold; stepping onto a tile lit at t+1 is a catch, so this is
        // the one non-Wait move a new thief has: it must be free
        assert.equal(seenBy(w, 0, day.vault.door, day.vault.threshold), null, `post ${post} ${WEEKDAYS[wd].name} gen ${gen}: the first step is seen`);
      }
    }
  }
});

test("generateDay builds guards for every generator; the generator version changes only the fork rule", () => {
  for (const [post, wd] of [[3, 0], [9, 2], [14, 5]] as [number, Weekday][]) {
    const one = generateDay(post, wd, 1), cur = generateDay(post, wd, GEN_CURRENT);
    assert.ok(one.guards.starts.length >= 2 && cur.guards.starts.length >= 2);
    assert.deepEqual(one.v0.guards, one.guards);
    assert.deepEqual(cur.v0.guards, cur.guards);
    // Monday has no fork rule: the same day for every generator under one light rule (1–5 share the old one)
    if (wd === 0) assert.deepEqual(generateDay(post, wd, GEN_LIGHT - 1).guards, one.guards, "Monday has no fork rule: the same day");
  }
});

test(`Monday: no twist, par <= MONDAY_PAR_MAX and the cautious bot escapes within par + 4 (posts 1–${POSTS})`, () => {
  assert.equal(WEEKDAYS[0].twist, null);
  for (let post = 1; post <= POSTS; post++) {
    const day = dayOf(post, 0);
    const w = made(day);
    assert.ok(madePar(day) <= MONDAY_PAR_MAX, `post ${post}: par ${madePar(day)}`);
    const bot = cautiousBot(w);
    assert.ok(bot.escaped, `post ${post}: ${bot.reason}`);
    assert.ok(bot.ticks <= madePar(day) + 4, `post ${post}: cautious ${bot.ticks} vs par ${madePar(day)}`);
  }
});

test(`hard days (Tue–Sun): reading one turn ahead escapes with at most ${HARD_SEEN_MAX} catches, never clean within par + ${HARD_EASY_SLACK} (posts 1–${POSTS})`, () => {
  for (const wd of [1, 2, 3, 4, 5, 6] as Weekday[]) {
    assert.equal(WEEKDAYS[wd].hard, true);
    for (let post = 1; post <= POSTS; post++) {
      const day = dayOf(post, wd);
      if (day.fallback) continue; // asserted elsewhere: never in 1–120
      const bot = cautiousBot(made(day));
      assert.ok(bot.escaped && bot.seen <= HARD_SEEN_MAX, `${WEEKDAYS[wd].name} post ${post}: ${bot.reason} seen ${bot.seen}`);
      assert.ok(!(bot.seen === 0 && bot.ticks <= madePar(day) + HARD_EASY_SLACK), `${WEEKDAYS[wd].name} post ${post}: too easy (${bot.ticks} vs par ${madePar(day)})`);
    }
  }
  assert.equal(WEEKDAYS[0].hard, false, "Monday stays the casual day");
});

test(`twists change play: the twist-free plan fails or is longer on a share of Two-faced and Flicker days (posts 1–${POSTS})`, () => {
  // the same guards on the same dice, with and without the twist; only the light differs
  const share = { 3: 0.3, 4: 0.2 } as const; // Flicker only removes light, so it matters only where it buys a shorter par
  for (const wd of [3, 4] as const) {
    let differs = 0;
    for (let post = 1; post <= POSTS; post++) {
      const day = dayOf(post, wd);
      const twisted = rosterWorld(day.vault, day.v0);
      const plain = rosterWorld(day.vault, { ...day.v0, twist: undefined });
      const a = solve(twisted)!, b = solve(plain);
      // the solver's twist route is valid in the twist world; the plain one is either invalid there or not as short
      assert.equal(replayRoute(twisted, a.moves).ok, true);
      if (wd === 4 && b) {
        assert.ok(a.par <= b.par, `post ${post}: Flicker only removes light, so its par cannot exceed the plain par`);
        assert.equal(replayRoute(twisted, b.moves, HORIZON).ok, true, `post ${post}: a plain route stays valid under Flicker (past the echo length cap too)`);
      }
      if (!b || b.par !== a.par || !replayRoute(twisted, b.moves).ok) differs++;
    }
    assert.ok(differs >= POSTS * share[wd], `${WEEKDAYS[wd].name}: twist mattered on ${differs} of ${POSTS}`);
  }
});

test("M4: posts made by generator 1–5 keep their exact day (vault, guards, seats) under the new light rule", async () => {
  const { createHash } = await import("node:crypto");
  // digests from the build before the light rule change (b4afc33); a live post replays these days
  const pinned: Record<number, string> = { 1: "2be0857ce8e208af", 2: "11304198e184015a", 3: "11304198e184015a", 4: "20b60d7527c2e3f4", 5: "fef06c0736663f7c" };
  for (const gen of [1, 2, 3, 4, 5]) {
    const h = createHash("sha256");
    for (const post of [1, 4, 9]) for (let wd = 0; wd < 7; wd++) {
      const d = generateDay(post, wd as Weekday, gen);
      assert.equal("lightBefore" in d, false, "a returned day is played under the current rule");
      h.update(JSON.stringify({ v: d.vault, g: d.guards, p: d.pool, w: d.v0.walkers, f: d.fallback, a: d.attempts }));
    }
    assert.equal(h.digest("hex").slice(0, 16), pinned[gen], `generator ${gen}`);
  }
  assert.equal(GEN_CURRENT, 6);
});
