import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { solve } from "../src/core/solver.ts";
import { solverGhosts, ghostPool, replayGhosts } from "../src/core/payoff.ts";
import { replayRoute } from "../src/core/route.ts";
import { GHOST_POOL, REPLAY_ON_SCREEN } from "../src/core/tuning.ts";
import type { Ghost } from "../src/core/types.ts";

const DAY = generateDay(6, 3);
const V0 = rosterWorld(DAY.vault, DAY.v0);

test("solver ghosts: distinct shortest escapes on v0, labelled, never a handle", () => {
  const ghosts = solverGhosts(V0, 3);
  assert.ok(ghosts.length >= 1 && ghosts.length <= 3);
  const par = solve(V0)!.par;
  for (const g of ghosts) {
    assert.equal(g.kind, "solver");
    assert.equal(g.label, "practice thief");
    assert.equal(g.moves.length, par);
    assert.equal(replayRoute(V0, g.moves).ok, true);
  }
  assert.equal(new Set(ghosts.map((g) => g.moves)).size, ghosts.length);
});

test("ghost pool: stored escapes first (up to 200), topped up to 3 with solver ghosts", () => {
  const stored: Ghost[] = [{ kind: "player", label: "u/a", moves: solve(V0)!.moves }];
  const pool = ghostPool(stored, V0);
  assert.equal(pool[0].label, "u/a");
  assert.ok(pool.length >= 2 && pool.length <= 3);
  assert.ok(pool.slice(1).every((g) => g.kind === "solver"));
  assert.equal(new Set(pool.map((g) => g.moves)).size, pool.length, "solver ghosts never repeat a stored route");
  const many: Ghost[] = Array.from({ length: 250 }, (_, i) => ({ kind: "player", label: `u/p${i}`, moves: stored[0].moves }));
  assert.equal(ghostPool(many, V0).length, GHOST_POOL);
  assert.equal(GHOST_POOL, 200);
});

test("ghost pool: a stored route that is not an escape is dropped", () => {
  const bad: Ghost = { kind: "player", label: "u/x", moves: "UUUU" };
  const pool = ghostPool([bad], V0);
  assert.ok(!pool.some((g) => g.label === "u/x"));
  assert.ok(pool.length >= 1 && pool.every((g) => g.kind === "solver"));
});

test("replay ghosts: the first REPLAY_ON_SCREEN of the pool other than the player's own route, in pool order", () => {
  const sol = solve(V0)!.moves;
  const pool: Ghost[] = ["A", "B", "C", "D", "E"].map((x, i) => ({ kind: "player", label: `u/${x}`, moves: `${sol}${"W".repeat(i)}` }));
  const mine = pool[1].moves;
  const shown = replayGhosts(pool, mine);
  assert.equal(shown.length, REPLAY_ON_SCREEN);
  assert.deepEqual(shown.map((g) => g.label), ["u/A", "u/C", "u/D"]);
  assert.ok(shown.every((g) => g.moves !== mine));
  // fewer than REPLAY_ON_SCREEN others: all of them; none: empty
  assert.deepEqual(replayGhosts(pool.slice(0, 2), mine).map((g) => g.label), ["u/A"]);
  assert.deepEqual(replayGhosts([pool[1]], mine), []);
  assert.deepEqual(replayGhosts([], mine), []);
});

test("replay ghosts: on a real pool the player's own route is never replayed beside itself", () => {
  const pool = ghostPool([], V0);
  const mine = pool[0].moves;
  const shown = replayGhosts(pool, mine);
  assert.ok(shown.length <= REPLAY_ON_SCREEN);
  assert.ok(shown.every((g) => g.moves !== mine));
  assert.ok(shown.every((g) => replayRoute(V0, g.moves).ok));
});
