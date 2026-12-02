import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDay } from "../src/core/daily.ts";
import {
  selectRoster, rankCandidates, rosterWorld, isServable, rosterSignature, planRosterWrite, servedVersion,
} from "../src/core/roster.ts";
import { solve } from "../src/core/solver.ts";
import { buildWorld, gemOpen, seenBy } from "../src/core/sim.ts";
import { replayRoute, cellsToMoves } from "../src/core/route.ts";
import { bfsDist, stepCell } from "../src/core/grid.ts";
import { PAR_CAP, HOUR_MS, MONDAY_PAR_MAX } from "../src/core/tuning.ts";
import type { Candidate, Day, EchoSeat, Vault } from "../src/core/types.ts";

const NOW = Date.UTC(2026, 11, 3, 18, 0, 0);

/** Shortest walk a -> b (deterministic, U R D L order). */
function leg(v: Vault, a: number, b: number): number[] {
  const d = bfsDist(v.walls, b), out = [a];
  let cur = a;
  while (cur !== b) {
    for (let m = 0; m < 4; m++) {
      const j = stepCell(v.walls, cur, m);
      if (j >= 0 && d[j] === d[cur] - 1) { cur = j; break; }
    }
    out.push(cur);
  }
  return out;
}
/** Structurally valid escapes D -> waypoint -> G -> D, spread over the vault. */
function fixtureRoutes(day: Day, count: number): string[] {
  const v = day.vault, dD = bfsDist(v.walls, v.door);
  const ways: number[] = [];
  for (let i = 0; i < 49; i++) if (!v.walls[i] && i !== v.door && i !== v.gem && dD[i] >= 2) ways.push(i);
  const out: string[] = [];
  const seen = new Set<string>();
  for (let k = 0; out.length < count && k < ways.length * 3; k++) {
    const wpt = ways[(k * 7) % ways.length];
    const cells = [...leg(v, v.door, wpt), ...leg(v, wpt, v.gem).slice(1), ...leg(v, v.gem, v.door).slice(1)];
    // the route must end at the first return to D after the gem
    const moves = cellsToMoves(cells);
    if (!moves || moves.length > Math.min(30, v.base + 12) || seen.has(moves)) continue;
    const back = cells.indexOf(v.door, cells.indexOf(v.gem));
    if (back !== cells.length - 1) continue;
    seen.add(moves);
    out.push(moves);
  }
  return out;
}
function fixture(day: Day, scores: number[]): Candidate[] {
  const routes = fixtureRoutes(day, scores.length);
  return routes.map((moves, i) => ({
    commentId: `t1_c${i}`, uid: `t2_u${i}`, moves, spots: i % 3, score: scores[i],
    createdAt: NOW - (10 - i) * HOUR_MS,
  }));
}
function checkRoster(day: Day, r: ReturnType<typeof selectRoster>) {
  const w = rosterWorld(day.vault, r);
  const sol = solve(w);
  assert.ok(sol, "roster unsolvable");
  assert.equal(sol!.par, r.par);
  assert.ok(r.par <= day.vault.base + PAR_CAP);
  assert.ok(gemOpen(w).ok, "gem sealed");
  assert.equal(r.walkers.length, day.knobs.k);
  // every roster of a day has the day's guards and so the day's par
  assert.deepEqual(r.guards, day.guards);
  assert.equal(r.par, day.v0.par);
  r.walkers.forEach((s, i) => assert.equal(s.seat, i));
  return { w, sol: sol! };
}

const THU = generateDay(5, 3); // k = 3
const MON = generateDay(8, 0); // k = 2

test("fixture routes are real escapes on the empty vault", () => {
  const routes = fixtureRoutes(THU, 10);
  assert.equal(routes.length, 10);
  for (const m of routes) assert.equal(replayRoute(buildWorld(THU.vault, [], { seed: "none", starts: [] }), m).ok, true);
});

test("rank: score desc → ticks asc → spots asc → createdAt asc → commentId asc; filters and dedupes", () => {
  const [r1, r2, r3, r4] = fixtureRoutes(THU, 4);
  const long = r1.length >= r2.length ? r1 : r2, short = long === r1 ? r2 : r1;
  const c = (id: string, moves: string, score: number, spots = 0, createdAt = NOW, uid = id): Candidate =>
    ({ commentId: id, uid, moves, score, spots, createdAt });
  const ranked = rankCandidates(THU.vault, [
    c("e", r3, 5, 1, NOW - 1),
    c("d", r3, 5, 1, NOW),
    c("b", short, 5),
    c("a", long, 9),
    c("f", r4, 5, 0, NOW, "dup"),
    c("g", r4, 6, 0, NOW, "dup"), // same uid: only the better-ranked one stays
    c("z", r1, 0), // under MIN_SCORE
    c("bad", "UUUU", 50), // not an escape
    c("x", short.slice(0, -1), 50), // not an escape
  ]);
  const ids = ranked.map((r) => r.commentId);
  assert.equal(ids[0], "a");
  assert.equal(ids[1], "g");
  assert.ok(!ids.includes("f") && !ids.includes("z") && !ids.includes("bad") && !ids.includes("x"));
  // among score 5: b (short) before d/e if shorter; e before d (earlier); ties by id
  const five = ids.filter((i) => ["b", "d", "e"].includes(i));
  if (short.length < r3.length) assert.deepEqual(five, ["b", "e", "d"]);
  assert.ok(five.indexOf("e") < five.indexOf("d"));
});

test("no candidates: the roster is the night watch v0", () => {
  for (const day of [THU, MON]) {
    const r = selectRoster(day, [], NOW);
    assert.equal(rosterSignature(r), rosterSignature(day.v0));
    checkRoster(day, r);
  }
});

test("votes order the seats; the Captain is the top-voted feasible echo; 3 vote orders", () => {
  const orders = [
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    [3, 10, 1, 9, 2, 8, 4, 7, 5, 6],
  ];
  const captains: string[] = [];
  for (const scores of orders) {
    const cands = fixture(THU, scores);
    const r = selectRoster(THU, cands, NOW + 24 * HOUR_MS); // nobody is fresh
    checkRoster(THU, r);
    const ranked = rankCandidates(THU.vault, cands);
    const echoes = r.walkers.filter((s): s is EchoSeat => s.kind === "echo");
    assert.ok(echoes.length >= 2, `only ${echoes.length} echoes seated`);
    assert.equal(r.walkers[0].kind, "echo");
    assert.equal(r.walkers[0].captain, true);
    assert.equal(r.walkers[0].beam, THU.knobs.captainBeam);
    assert.equal(r.captain, (r.walkers[0] as EchoSeat).uid);
    assert.equal((r.walkers[0] as EchoSeat).id, ranked[0].commentId, "top-voted echo is feasible as Captain here");
    // seats follow rank order (the fresh seat falls back to rank order when nobody is fresh)
    const ranks = echoes.map((s) => ranked.findIndex((c) => c.commentId === s.id));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
    for (const s of echoes.slice(1)) assert.equal(s.beam, THU.knobs.beam);
    captains.push(r.captain!);
    // determinism: same input in any order gives identical bytes
    const again = selectRoster(THU, [...cands].reverse(), NOW + 24 * HOUR_MS);
    assert.equal(JSON.stringify(again), JSON.stringify(r));
  }
  assert.equal(new Set(captains).size, 3, "each vote order elects its own Captain");
});

test("fresh seat: the best echo posted in the last 3 h takes the last seat over older, higher-voted ones", () => {
  const cands = fixture(THU, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  const old = cands.map((c) => ({ ...c, createdAt: NOW - 10 * HOUR_MS }));
  const fresh = { ...old[9], createdAt: NOW - HOUR_MS }; // lowest score, but recent
  const r = selectRoster(THU, [...old.slice(0, 9), fresh], NOW);
  checkRoster(THU, r);
  const last = r.walkers[THU.knobs.k - 1];
  const control = selectRoster(THU, old, NOW);
  if (last.kind === "echo" && last.id === fresh.commentId) {
    assert.notEqual(control.walkers[THU.knobs.k - 1].id, fresh.commentId);
  } else {
    // the fresh echo may be infeasible next to the others; then the seat falls back to rank order
    assert.equal(rosterSignature(r), rosterSignature(control));
  }
  // Monday (k = 2): seat 1 is the fresh seat
  const mc = fixture(MON, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]).map((c) => ({ ...c, createdAt: NOW - 10 * HOUR_MS }));
  const mfresh = { ...mc[6], createdAt: NOW - 2 * HOUR_MS };
  const mr = selectRoster(MON, [...mc.slice(0, 6), mfresh, ...mc.slice(7)], NOW);
  checkRoster(MON, mr);
  const freshTaken = mr.walkers[1].id === mfresh.commentId;
  const mcontrol = selectRoster(MON, mc, NOW);
  assert.ok(freshTaken || rosterSignature(mr) === rosterSignature(mcontrol));
  // at least one of the two days shows the fresh seat at work
  assert.ok(freshTaken || (last.kind === "echo" && last.id === fresh.commentId), "fresh seat never used");
});

test("night-watch fill: one echo on a 3-seat day gets two night watchmen; size is always k", () => {
  const [only] = fixture(THU, [5]);
  const r = selectRoster(THU, [only], NOW);
  checkRoster(THU, r);
  assert.equal(r.walkers[0].kind, "echo");
  assert.equal(r.walkers.filter((s) => s.kind === "night").length, 2);
  for (const s of r.walkers.slice(1)) assert.equal(s.beam, THU.knobs.beam);
});

test("solvability is kept for every day and fixture: par <= base + PAR_CAP, gem open, the day's guards and par", () => {
  for (const post of [2, 11, 23, 37, 52]) {
    for (const wd of [0, 2, 4, 6] as const) {
      const day = generateDay(post, wd);
      const cands = fixture(day, [7, 3, 9, 1, 4, 8, 2, 6, 5, 10]);
      checkRoster(day, selectRoster(day, cands, NOW));
    }
  }
});

test("frozen versions: a new version only when the roster changes; a player keeps the version they started on", () => {
  const v0 = selectRoster(THU, [], NOW);
  let plan = planRosterWrite(null, v0);
  assert.deepEqual(plan, { write: true, version: 0 });
  plan = planRosterWrite({ version: 0, roster: v0 }, selectRoster(THU, [], NOW + HOUR_MS));
  assert.deepEqual(plan, { write: false, version: 0 });
  const cands = fixture(THU, [10, 9, 8]);
  const v1 = selectRoster(THU, cands, NOW);
  plan = planRosterWrite({ version: 0, roster: v0 }, v1);
  assert.deepEqual(plan, { write: true, version: 1 });
  assert.equal(servedVersion(0, 1), 0);
  assert.equal(servedVersion(null, 1), 1);
  // the stored v0 rebuilds the exact world after a JSON round trip, so retries stay stable
  const stored = JSON.parse(JSON.stringify(v0));
  const sol = solve(rosterWorld(THU.vault, stored))!;
  assert.equal(sol.par, v0.par);
  assert.equal(replayRoute(rosterWorld(THU.vault, stored), sol.moves).ok, true);
  assert.equal(rosterSignature(stored), rosterSignature(v0));
});

test("every roster keeps a safe first step off the door at tick 0, and Monday rosters keep par <= MONDAY_PAR_MAX", () => {
  for (const post of [2, 8, 11, 23, 37, 52]) {
    for (const wd of [0, 1, 3, 6] as const) {
      const day = generateDay(post, wd);
      for (const scores of [[7, 3, 9, 1, 4, 8, 2, 6, 5, 10], [1, 2, 3]]) {
        const r = selectRoster(day, fixture(day, scores), NOW);
        const w = rosterWorld(day.vault, r);
        assert.equal(seenBy(w, 0, day.vault.door, day.vault.threshold), null, `post ${post} wd ${wd}: threshold unsafe at tick 0`);
        if (wd === 0) assert.ok(r.par <= MONDAY_PAR_MAX, `post ${post} Monday par ${r.par}`);
      }
    }
  }
});

test("rosterSignature covers the guards; isServable refuses a roster without them", () => {
  const r = selectRoster(THU, [], NOW);
  const other = { ...r, guards: { ...r.guards, seed: r.guards.seed + "x" } };
  assert.notEqual(rosterSignature(other), rosterSignature(r));
  assert.deepEqual(planRosterWrite({ version: 3, roster: r }, other), { write: true, version: 4 });
  assert.equal(isServable(r), true);
  const { guards: _g, ...old } = r;
  assert.equal(isServable(old), false);
});

test("on a Day, the roster takes any escape as a candidate, however long (not base + 12)", async () => {
  const { echoLimit, ROUTE_MAX } = await import("../src/core/tuning.ts");
  assert.equal(ROUTE_MAX, 118);
  assert.equal(echoLimit(THU.v0.par), 118);
  const [r1] = fixtureRoutes(THU, 1);
  // a long route: wait on the door first (the door is never lit), then the fixture escape
  const long = "W".repeat(Math.max(0, THU.v0.par + 20 - r1.length)) + r1;
  assert.ok(long.length > THU.vault.base + 12 && long.length > THU.v0.par + 15, `${long.length} ticks`);
  const cand: Candidate = { commentId: "long", uid: "u_long", moves: long, score: 5, spots: 0, createdAt: NOW };
  assert.equal(selectRoster(THU, [cand], NOW).walkers[0].kind, "echo", "the careful escape holds a seat");
});
