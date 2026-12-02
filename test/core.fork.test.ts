// Round 12, the return fork: from the gem the way home is a choice (two distinct ways within RETURN_SLACK ticks),
// guaranteed on roster v0 of posts made by generator GEN_FORK or later, Tuesday to Sunday.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDay, mapFork } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { solve, returnFork, forkHolds } from "../src/core/solver.ts";
import { buildWorld, newRun, seenBy, stepRun, type RunState, type World } from "../src/core/sim.ts";
import { MOVES, moveBetween, stepCell } from "../src/core/grid.ts";
import { parseLayout } from "../src/core/layouts.ts";
import {
  GEN_FORK, GEN_CURRENT, RETURN_FORK_DAYS, RETURN_SLACK, RETURN_SHARE_MAX, RETURN_WAIT_MAX, FORK_ROUTE_MAX, type Weekday,
} from "../src/core/tuning.ts";
import type { Day, Move } from "../src/core/types.ts";

/** Fewest ticks from (pos, t) carrying the gem to the door, by an independent BFS over seenBy (null: no unseen way). */
function ticksHome(w: World, pos: number, t0: number): number | null {
  let frontier = new Set<number>([pos]);
  for (let t = t0; t + 2 < w.P; t++) {
    const next = new Set<number>();
    for (const p of frontier) for (let m = 0; m < 5; m++) {
      const to = stepCell(w.vault.walls, p, m);
      if (to < 0 || seenBy(w, t, p, to)) continue;
      if (to === w.vault.door) return t + 1 - t0;
      next.add(to);
    }
    frontier = next;
  }
  return null;
}

/** Posts checked under the new generator (the live sub's new posts are numbered well inside this range). */
const POSTS = 60;
const OPTS = { slack: RETURN_SLACK, shareMax: RETURN_SHARE_MAX, waitMax: RETURN_WAIT_MAX, max: FORK_ROUTE_MAX };
const cache = new Map<string, Day>();
const day2 = (post: number, wd: Weekday): Day => {
  const k = `${post}:${wd}`;
  let d = cache.get(k);
  if (!d) { d = generateDay(post, wd, GEN_CURRENT); cache.set(k, d); }
  return d;
};

test("new posts use the fork generator; posts made before it keep their exact day", () => {
  assert.ok(GEN_CURRENT >= GEN_FORK);
  for (const post of [1, 12, 13, 40]) for (let wd = 0 as Weekday; wd < 7; wd = (wd + 1) as Weekday) {
    const old = generateDay(post, wd), one = generateDay(post, wd, 1);
    assert.deepEqual(one, old, "generator 1 is the default and unchanged");
    assert.equal(old.gen, 1);
    assert.equal(old.fork, undefined);
  }
  // generator 3 (the last with 12 dice per layout): Monday has no fork rule, so the same day with a new version number;
  // from generator 4 more dice per layout (and from 5 the careful-reader rule) can settle on an earlier layout
  assert.deepEqual(generateDay(5, 0, 3), { ...generateDay(5, 0), gen: 3 }, "Monday has no fork rule: same day, new version number");
  assert.deepEqual(generateDay(7, 3, GEN_CURRENT), generateDay(7, 3, GEN_CURRENT), "deterministic");
});

test(`posts 1–${POSTS}, generator ${GEN_CURRENT}: no fallback on any weekday; Tue–Sun roster v0 has two distinct ways home`, () => {
  for (let post = 1; post <= POSTS; post++) for (let wd = 0 as Weekday; wd < 7; wd = (wd + 1) as Weekday) {
    const d = day2(post, wd);
    assert.equal(d.fallback, false, `#${post} wd ${wd}`);
    if (!RETURN_FORK_DAYS[wd]) continue;
    assert.equal(d.fork, true);
    const f = returnFork(rosterWorld(d.vault, d.v0), OPTS);
    assert.ok(f && f.fork, `#${post} wd ${wd}: a fork`);
    const [a, b] = f.fork;
    assert.notEqual(a.first, b.first, "they leave the gem by different cells");
    assert.ok(Math.abs(a.ret - b.ret) <= RETURN_SLACK && Math.max(a.ret, b.ret) <= f.best + RETURN_SLACK);
    const shared = a.cells.filter((c) => b.cells.includes(c)).length;
    assert.ok(shared <= RETURN_SHARE_MAX * Math.min(a.cells.length, b.cells.length));
    assert.ok(f.tg + Math.max(a.ret, b.ret) <= FORK_ROUTE_MAX, "both fit the fork bound");
  }
});

test("each way of the fork is real: from the gem at the pickup tick, wait, step off (unseen), then the fastest way home takes exactly its ticks", () => {
  for (let post = 1; post <= 12; post++) for (const wd of [1, 3, 4, 6] as Weekday[]) {
    const d = day2(post, wd);
    const w = rosterWorld(d.vault, d.v0);
    const sol = solve(w)!;
    const f = returnFork(w, OPTS)!;
    for (const way of f.fork!) {
      let r: RunState = newRun(w);
      for (const m of sol.moves.slice(0, f.tg)) r = stepRun(w, r, m as Move).state;
      assert.equal(r.pos, d.vault.gem);
      assert.equal(r.t, f.tg);
      const steps: Move[] = [...Array(way.waits).fill("W"), MOVES[moveBetween(d.vault.gem, way.first)]];
      for (const m of steps) { const s = stepRun(w, r, m); assert.notEqual(s.event.kind, "spotted"); r = s.state; }
      assert.equal(r.t, f.tg + way.waits + 1);
      if (r.pos !== d.vault.door) assert.equal(ticksHome(w, r.pos, r.t), way.ret - way.waits - 1, `#${post} wd ${wd}`);
      else assert.equal(way.ret, way.waits + 1);
    }
  }
});

test("a corridor home has no fork; a pillar loop has one (map and guarded checks)", () => {
  // the gem at the corridor's end: one way out
  const corridor = parseLayout(["###D###", "###.###", "###.###", "###.###", "#.....#", "#######", "#######"]);
  const g1 = 4 * 7 + 5;
  assert.equal(mapFork(corridor, g1), false);
  // a pillar between gem and door: round either side
  const loop = parseLayout(["###D###", "#.....#", "#.###.#", "#.....#", "#######", "#######", "#######"]);
  const g2 = 3 * 7 + 3;
  assert.equal(mapFork(loop, g2), true);
  const v = { ...loop, gem: g2, dist: 7, base: 14 };
  const w = buildWorld(v, [], { seed: "none", starts: [] });
  assert.equal(forkHolds(w), true, "no guards: both sides of the pillar are open");
  const f = returnFork(w, OPTS)!;
  assert.equal(f.best, 7);
  assert.deepEqual(f.fork!.map((x) => x.ret), [7, 7]);
});

test("echo rosters on a fork day: the same Captain as without the rule, and the fork is kept far more often than without the rule", async () => {
  const { shortestRoutes, selectRoster } = await import("../src/core/index.ts");
  let kept = 0, keptOff = 0, n = 0;
  for (let post = 1; post <= 16; post++) for (const wd of [2, 3, 5] as Weekday[]) {
    const d = day2(post, wd);
    const routes = shortestRoutes(rosterWorld(d.vault, d.v0), 6);
    const cands = routes.map((moves, i) => ({ commentId: `t1_f${i}`, uid: `t2_f${i}`, moves, spots: 0, score: 10 - i, createdAt: 0 }));
    if (cands.length < 2) continue;
    n++;
    const r = selectRoster(d, cands, 0);
    const off = selectRoster({ ...d, fork: undefined }, cands, 0);
    assert.equal(r.walkers[0].kind === "echo" && r.walkers[0].id, off.walkers[0].kind === "echo" && off.walkers[0].id, "the Captain does not change");
    if (forkHolds(rosterWorld(d.vault, r))) kept++;
    if (forkHolds(rosterWorld(d.vault, off))) keptOff++;
  }
  assert.ok(n >= 30);
  assert.ok(kept >= keptOff, `fork kept ${kept}/${n} with the rule, ${keptOff}/${n} without`);
  assert.ok(kept / n >= 0.8, `fork kept on ${kept}/${n} echo rosters`);
});
