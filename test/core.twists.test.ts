// The named weekday twists: Two-faced Thursday and Flicker Friday, in the sim and the solver.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellOf, stepCell } from "../src/core/grid.ts";
import { parseLayout, makeVault } from "../src/core/layouts.ts";
import { guardLight } from "../src/core/guards.ts";
import { buildWorld, walkersAt, litAt, seenBy, darkAt, isLit, withLightBefore, type World } from "../src/core/sim.ts";
import { solve } from "../src/core/solver.ts";
import { replayRoute } from "../src/core/route.ts";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld, selectRoster, rosterSignature } from "../src/core/roster.ts";
import { solverGhosts } from "../src/core/payoff.ts";
import { TWISTS, twistFor, isDarkTick, backBeam } from "../src/core/twists.ts";
import { WEEKDAYS, HORIZON, FLICKER_EVERY, CELLS, type Weekday } from "../src/core/tuning.ts";
import type { GuardPlan, NightSeat } from "../src/core/types.ts";

const HALL = parseLayout(["..#D#..", ".......", ".......", ".......", ".......", ".......", "......."]);
const V = makeVault(HALL, cellOf(5, 5));
const D = HALL.door, T = HALL.threshold;
const UP = 0, RIGHT = 1, DOWN = 2;

const watch = (beam = 2): NightSeat => ({ kind: "night", seat: 0, id: "nw:0", beam, captain: false });
const guard = (seed: string, cell = cellOf(3, 3), face = RIGHT): GuardPlan => ({ seed, starts: [{ cell, face }] });

/**
 * An independent BFS over (cell, t, gem) that asks seenBy for every step: the reference for the solver. Worlds are not
 * periodic: ticks run to the horizon, and a run is sent home before it reaches tick P - 1.
 */
function referencePar(w: World): number | null {
  const door = w.vault.door;
  let frontier = new Set<number>([door * 2]);
  for (let t = 0; t + 2 < w.P; t++) {
    const next = new Set<number>();
    for (const s of frontier) {
      const p = s >> 1, g = s & 1;
      for (let m = 0; m < 5; m++) {
        const p2 = stepCell(w.vault.walls, p, m);
        if (p2 < 0 || seenBy(w, t, p, p2)) continue;
        const g2 = g || p2 === w.vault.gem ? 1 : 0;
        if (g2 && p2 === door) return t + 1;
        next.add(p2 * 2 + g2);
      }
    }
    if (!next.size) return null;
    frontier = next;
  }
  return null;
}

test("at most 2 named twists, on fixed weekdays; Monday stays plain", () => {
  const named = WEEKDAYS.filter((k) => k.twist);
  assert.ok(named.length <= 2);
  assert.deepEqual(WEEKDAYS.map((k) => k.twist), [null, null, null, "twofaced", "flicker", null, null]);
  assert.equal(twistFor(3)!.name, "Two-faced Thursday");
  assert.equal(twistFor(4)!.name, "Flicker Friday");
  assert.equal(twistFor(0), null);
  for (const t of Object.values(TWISTS)) assert.ok(t.rule.length <= 90 && !/upvote/i.test(t.rule), t.rule);
});

test("Flicker: the horizon is a multiple of 3 (the dark ticks line up); a Flicker world on another length is refused", () => {
  assert.equal(HORIZON % FLICKER_EVERY, 0);
  assert.doesNotThrow(() => buildWorld(V, [watch()], guard("fl"), "flicker"));
  assert.throws(() => buildWorld(V, [watch()], guard("fl"), "flicker", 100), /divisible by 3/);
  assert.doesNotThrow(() => buildWorld(V, [watch()], guard("fl"), "twofaced", 100));
  assert.equal(backBeam("twofaced"), 1);
  assert.equal(backBeam("flicker"), 0);
  assert.equal(backBeam(null), 0);
});

test("Two-faced: the beam also covers the tile behind the guard; walls and the door stop it, and the door is never lit", () => {
  const c = cellOf(3, 3), none = new Set<number>();
  const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
  assert.deepEqual(sorted(guardLight(V, c, RIGHT, 2, 1, none)), sorted([cellOf(2, 3), c, cellOf(4, 3), cellOf(5, 3)]));
  assert.deepEqual(sorted(guardLight(V, c, RIGHT, 2, 0, none)), sorted([c, cellOf(4, 3), cellOf(5, 3)]));
  // facing down from the threshold: the tile behind is the door, which is never lit
  assert.deepEqual(guardLight(V, T, DOWN, 1, 1, none), [T, cellOf(3, 2)]);
});

test("Two-faced in play: stepping in right behind a guard is seen on Thursday, safe on a plain day", () => {
  let checked = 0;
  for (let s = 0; s < 20; s++) {
    const plain = buildWorld(V, [watch(1)], guard(`tf${s}`), null);
    const two = buildWorld(V, [watch(1)], guard(`tf${s}`), "twofaced");
    for (let t = 0; t + 2 < 60; t++) {
      const g = walkersAt(two, t + 1)[0];
      const back = stepCell(V.walls, g.cell, (g.face + 2) % 4);
      if (back < 0 || back === D || isLit(plain, t + 1, back) || isLit(plain, t, back)) continue;
      // a tile only the twist lights: dark on a plain day at t and t+1, a catch on Thursday for a wait there
      assert.ok(isLit(two, t + 1, back));
      assert.equal(seenBy(plain, t, back, back), null);
      const spot = seenBy(two, t, back, back);
      assert.deepEqual(spot, { seat: 0, swap: false, cell: back });
      checked++;
    }
    for (let t = 0; t < two.P; t++) assert.equal(isLit(two, t, D), false);
  }
  assert.ok(checked > 50, `checked ${checked}`);
});

test("Flicker: every 3rd tick (2, 5, 8 …) the lanterns are dark; a guard's own tile and a swap still see you", () => {
  let ownTile = 0, swaps = 0, beamSafe = 0;
  for (let s = 0; s < 20; s++) {
    const w = buildWorld(V, [watch()], guard(`fk${s}`), "flicker");
    const plain = buildWorld(V, [watch()], guard(`fk${s}`), null);
    for (let t = 0; t + 1 < 60; t++) {
      assert.equal(darkAt(w, t), t % 3 === 2, `t=${t}`);
      assert.equal(isDarkTick("flicker", t), t % 3 === 2);
      assert.equal(isDarkTick("twofaced", t), false);
      const wk = walkersAt(w, t)[0];
      if (darkAt(w, t)) {
        assert.deepEqual(wk.light, [wk.cell], `t=${t}: only its own tile`);
        // the guard's own tile still sees a step onto it when he is still on it after the move (only
        // the light after the move counts, so a tile he steps off is safe unless lit after the move or a swap)
        const into = [0, 1, 2, 3].map((m) => stepCell(V.walls, wk.cell, m)).find((f) => f >= 0 && f !== D && !isLit(w, t, f));
        const next = walkersAt(w, t + 1)[0];
        if (into !== undefined && next.cell === wk.cell) { assert.notEqual(seenBy(w, t, into, wk.cell), null, "dark tick: the guard's own tile is not safe"); ownTile++; }
        if (into !== undefined) assert.equal(seenBy(w, t, into, wk.cell) !== null, isLit(w, t + 1, wk.cell) || next.cell === into);
      } else assert.ok(wk.light.length >= 1);
      // the swap rule is the same as a plain day's
      const a = walkersAt(w, t)[0].cell, b = walkersAt(w, t + 1)[0].cell;
      if (a !== b) { const sp = seenBy(w, t, b, a); assert.ok(sp && sp.seat === 0); if (sp.swap) swaps++; }
      // on a dark tick, beam tiles are safe where a plain day would see you (same dice, same guard)
      if (darkAt(w, t + 1)) for (const c of litAt(plain, t + 1)) if (c !== wk.cell && !isLit(plain, t, c) && c !== walkersAt(w, t + 1)[0].cell) {
        assert.equal(seenBy(w, t, c, c), null, `t=${t}: beam tile ${c} is dark on the dark tick`);
        assert.notEqual(seenBy(plain, t, c, c), null);
        beamSafe++;
      }
    }
  }
  assert.ok(ownTile > 5 && beamSafe > 5, `own tile ${ownTile}, beam-safe ${beamSafe}, swaps ${swaps}`);
});

test("solver applies the twists: its par equals an independent seenBy BFS, and its route replays clean", () => {
  let worlds = 0;
  for (let post = 1; post <= 24; post++) {
    for (const wd of [3, 4] as Weekday[]) {
      const day = generateDay(post, wd);
      const w = rosterWorld(day.vault, day.v0);
      assert.equal(w.twist, WEEKDAYS[wd].twist);
      const sol = solve(w)!;
      assert.equal(sol.par, referencePar(w), `post ${post} ${WEEKDAYS[wd].name}`);
      assert.equal(replayRoute(w, sol.moves).ok, true);
      worlds++;
    }
  }
  assert.ok(worlds >= 48);
});

test("twist rosters: v0 and voted rosters carry the twist and the day's guards; plain days have no twist key", () => {
  const fri = generateDay(9, 4), thu = generateDay(9, 3), tue = generateDay(9, 1);
  assert.equal(fri.v0.twist, "flicker");
  assert.equal(fri.v0.P, HORIZON);
  assert.equal(thu.v0.twist, "twofaced");
  assert.equal("twist" in tue.v0, false);
  assert.ok(rosterSignature(fri.v0).includes('"twist":"flicker"'));
  assert.ok(!rosterSignature(tue.v0).includes("twist"));
  const route = solve(rosterWorld(fri.vault, fri.v0))!.moves;
  const voted = selectRoster(fri, [{ commentId: "c1", uid: "u1", moves: route, spots: 0, score: 3, createdAt: 0 }], 0);
  assert.equal(voted.twist, "flicker");
  assert.equal(voted.P, HORIZON);
  assert.deepEqual(voted.guards, fri.guards);
  assert.equal(solve(rosterWorld(fri.vault, voted))!.par, voted.par);
});

test("end-card ghosts on a twist day are escapes in the twist world (Flicker and Two-faced)", () => {
  for (const wd of [3, 4] as Weekday[]) {
    const day = generateDay(9, wd), w0 = rosterWorld(day.vault, day.v0);
    const ghosts = solverGhosts(w0, 3);
    assert.ok(ghosts.length >= 1);
    for (const g of ghosts) assert.equal(replayRoute(w0, g.moves).ok, true, `${WEEKDAYS[wd].name}: ${g.moves}`);
  }
  // CELLS is the board size the light table is indexed by
  assert.equal(CELLS, 49);
});

test("generator 4 drops the weekday twists (Thursday and Friday play the plain rule); older posts keep theirs", () => {
  for (const [post, wd] of [[4, 3], [11, 3], [5, 4], [12, 4]] as [number, Weekday][]) {
    const plain = generateDay(post, wd, 4);
    assert.equal(plain.knobs.twist, null, `#${post} wd ${wd}: no twist`);
    assert.equal(plain.v0.twist, undefined, "the roster carries no twist");
    assert.equal(rosterWorld(plain.vault, plain.v0).twist, null);
    const old = generateDay(post, wd, 3);
    assert.equal(old.v0.twist, wd === 3 ? "twofaced" : "flicker", "a generator-3 post keeps its twist");
  }
});

test("generator 4, Tue–Sun (judged under its own light rule): going straight to the gem and back (waiting where needed) is never within par + DIRECT_SLACK", async () => {
  const { directWaitEscape } = await import("../src/core/bots.ts");
  const { DIRECT_SLACK } = await import("../src/core/tuning.ts");
  for (let wd = 1; wd <= 6; wd++) for (let post = 1; post <= 20; post++) {
    const day = generateDay(post, wd as Weekday, 4);
    assert.equal(day.fallback, false, `#${post} wd ${wd} meets every guarantee`);
    const d = directWaitEscape(withLightBefore(rosterWorld(day.vault, day.v0)));
    assert.ok(d < 0 || d > solve(withLightBefore(rosterWorld(day.vault, day.v0)))!.par + DIRECT_SLACK, `#${post} wd ${wd}: direct escape in ${d}, par ${solve(withLightBefore(rosterWorld(day.vault, day.v0)))!.par}`);
  }
});

test("generator 5, every weekday (judged under its own light rule): a careful one-turn reader can escape within par + CAREFUL_SLACK (no forced gamble)", async () => {
  const { carefulEscape } = await import("../src/core/bots.ts");
  const { CAREFUL_SLACK } = await import("../src/core/tuning.ts");
  for (let wd = 0; wd <= 6; wd++) for (let post = 1; post <= 12; post++) {
    const day = generateDay(post, wd as Weekday, 5);
    assert.equal(day.fallback, false, `#${post} wd ${wd} meets every guarantee`);
    const c = carefulEscape(withLightBefore(rosterWorld(day.vault, day.v0)));
    assert.ok(c >= 0 && c <= solve(withLightBefore(rosterWorld(day.vault, day.v0)))!.par + CAREFUL_SLACK, `#${post} wd ${wd}: careful escape ${c}, par ${solve(withLightBefore(rosterWorld(day.vault, day.v0)))!.par}`);
  }
});
