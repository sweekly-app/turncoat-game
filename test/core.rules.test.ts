import { test } from "node:test";
import assert from "node:assert/strict";
import { cellOf } from "../src/core/grid.ts";
import { parseLayout, makeVault } from "../src/core/layouts.ts";
import { guardLight } from "../src/core/guards.ts";
import {
  buildWorld, walkersAt, litAt, isLit, seenBy, turnedAway, gemOpen,
  newRun, optionsFor, stepRun, restartRun, withLightBefore,
} from "../src/core/sim.ts";
import { HORIZON } from "../src/core/tuning.ts";
import type { GuardPlan, NightSeat, EchoSeat, Move } from "../src/core/types.ts";

// An open test hall: only the two alcove walls. Door (3,0), threshold (3,1).
const HALL = parseLayout([
  "..#D#..",
  ".......",
  ".......",
  ".......",
  ".......",
  ".......",
  ".......",
]);
const D = cellOf(3, 0), T = cellOf(3, 1);
const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;

const night = (seat: number, beam = 1): NightSeat => ({ kind: "night", seat, id: `nw:${seat}`, beam, captain: false });
const plan = (seed: string, ...starts: [number, number][]): GuardPlan => ({ seed, starts: starts.map(([cell, face]) => ({ cell, face })) });

test("layout parsing finds door and threshold", () => {
  assert.equal(HALL.door, D);
  assert.equal(HALL.threshold, T);
});

test("beam: own tile + B ahead; walls and the door stop it; the door is never covered", () => {
  const none = new Set<number>();
  assert.deepEqual(guardLight(HALL, cellOf(3, 3), UP, 2, 0, none), [cellOf(3, 3), cellOf(3, 2), T]);
  assert.deepEqual(guardLight(HALL, T, UP, 3, 0, none), [T]); // the door blocks and is not lit
  assert.deepEqual(guardLight(HALL, cellOf(1, 1), UP, 3, 0, none), [cellOf(1, 1), cellOf(1, 0)]);
  assert.deepEqual(guardLight(HALL, cellOf(1, 0), RIGHT, 3, 0, none), [cellOf(1, 0)]); // wall at (2,0)
  assert.deepEqual(guardLight(HALL, cellOf(0, 3), LEFT, 3, 0, none), [cellOf(0, 3)]); // the board edge
});

test("twist light: Two-faced adds the tile behind each guard (not through the door); Flicker leaves only the guard's tile on dark ticks", () => {
  const p = plan("tw1", [cellOf(3, 3), DOWN]);
  const plain = buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 2)], p, null);
  const two = buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 2)], p, "twofaced");
  const fl = buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 2)], p, "flicker");
  // the guards walk the same dice whatever the twist
  for (let t = 0; t < 40; t++) {
    const a = walkersAt(plain, t)[0], b = walkersAt(two, t)[0], c = walkersAt(fl, t)[0];
    assert.deepEqual([a.cell, a.face], [b.cell, b.face]);
    assert.deepEqual([a.cell, a.face], [c.cell, c.face]);
    // Two-faced: the plain light plus the tile behind the guard
    const back = guardLight(HALL, a.cell, (a.face + 2) % 4, 1, 0, new Set()).slice(1);
    assert.deepEqual([...litAt(two, t)].sort((x, y) => x - y), [...new Set([...litAt(plain, t), ...back])].sort((x, y) => x - y), `t=${t}`);
    // Flicker: ticks 2, 5, 8 … are dark: only the guard's own tile
    if (t % 3 === 2) assert.deepEqual(litAt(fl, t), [a.cell], `dark tick ${t}`);
    else assert.deepEqual(litAt(fl, t), litAt(plain, t), `lit tick ${t}`);
  }
  // some tick must really have a tile behind that differs, or the check above proves nothing
  assert.ok(Array.from({ length: 40 }, (_, t) => litAt(two, t).length - litAt(plain, t).length).some((d) => d > 0));
});

test("worlds are not periodic: t is clamped to the horizon, never taken mod P", () => {
  const w = buildWorld(makeVault(HALL, cellOf(4, 2)), [night(0, 1)], plan("np", [cellOf(1, 3), RIGHT]), null);
  assert.equal(w.P, HORIZON);
  assert.deepEqual(walkersAt(w, 5000), walkersAt(w, HORIZON - 1));
  assert.deepEqual(litAt(w, w.P + 7), litAt(w, w.P - 1));
  assert.throws(() => buildWorld(makeVault(HALL, cellOf(4, 2)), [night(0), night(1)], plan("x", [cellOf(1, 3), RIGHT]), null), /one guard per seat/);
});

test("walkers at tick t: the cell and facing of the guard on the day's dice, from its start at tick 0", () => {
  const w = buildWorld(makeVault(HALL, cellOf(4, 2)), [night(0)], plan("wk", [cellOf(1, 3), RIGHT]), null);
  const g0 = walkersAt(w, 0)[0];
  assert.deepEqual([g0.cell, g0.face, g0.hooded], [cellOf(1, 3), RIGHT, false]);
  for (let t = 0; t < 30; t++) {
    const a = walkersAt(w, t)[0], b = walkersAt(w, t + 1)[0];
    assert.ok(a.light.includes(a.cell), "a guard always lights its own tile");
    assert.ok(a.cell !== D && a.cell !== T, "never on the door or its threshold");
    assert.ok(a.cell !== b.cell || a.face !== b.face, "each round is a step or a turn");
  }
});

test("detection: only the light after the move catches; light that swings onto you is seen, a dark tile is not", () => {
  const v = makeVault(HALL, cellOf(3, 4));
  const w = buildWorld(v, [night(0, 1)], plan("det", [cellOf(3, 3), UP]), null);
  // t=0: the guard stands on (3,3) facing up and lights (3,3),(3,2)
  assert.deepEqual(litAt(w, 0).sort(), [cellOf(3, 2), cellOf(3, 3)].sort());
  // a step into a tile lit now is seen exactly when that tile is still lit at t+1
  assert.equal(seenBy(w, 0, cellOf(2, 2), cellOf(3, 2)) !== null, isLit(w, 1, cellOf(3, 2)), "the light of now does not count");
  // a step onto the guard's tile is seen when he is still there at t+1 (a guard lights his own tile), or on a swap
  assert.ok(seenBy(w, 0, cellOf(2, 3), cellOf(3, 3)), "a step onto the guard");
  assert.equal(seenBy(w, 0, cellOf(5, 5), cellOf(5, 5)), null);
  // light that swings onto your tile: dark now, lit at t+1, you wait there
  let swung = 0;
  for (let t = 0; t < 60; t++) {
    for (const c of litAt(w, t + 1)) if (!isLit(w, t, c)) { assert.ok(seenBy(w, t, c, c), `wait at t=${t}`); swung++; }
  }
  assert.ok(swung > 0, "the guard's light swings onto a dark tile at least once");
  // a wait in light that is on now and gone at t+1 is not a catch (you did not step in)
  for (let t = 0; t < 60; t++) {
    for (const c of litAt(w, t)) if (!isLit(w, t + 1, c) && c !== D) assert.equal(seenBy(w, t, c, c), null, `t=${t}`);
  }
});

test("turnedAway: a tile lit now and dark after the move names the guard whose light left it", () => {
  const v = makeVault(HALL, cellOf(3, 4));
  const w = buildWorld(v, [night(0, 1)], plan("det", [cellOf(3, 3), UP]), null);
  let named = 0;
  for (let t = 0; t < 60; t++) {
    for (let c = 0; c < 49; c++) {
      const got = turnedAway(w, t, c);
      const expect = c !== D && isLit(w, t, c) && !isLit(w, t + 1, c);
      assert.equal(got !== null, expect, `t=${t} c=${c}`);
      if (got !== null) { assert.equal(got, 0); assert.equal(seenBy(w, t, c, c), null, "a safe tile is never a catch"); named++; }
    }
  }
  assert.ok(named > 0, "the light leaves a lit tile at least once");
  // older posts (light of now catches) never call a lit tile safe
  const old = withLightBefore(w);
  for (let t = 0; t < 20; t++) for (let c = 0; c < 49; c++) assert.equal(turnedAway(old, t, c), null);
});

test("detection: a swap (passing through a guard) is seen even when the tile is unlit at both ticks", () => {
  // search the dice for a tick where the guard steps from a to b and the player goes b -> a, both dark at t+1 on a
  const v = makeVault(HALL, cellOf(5, 5));
  let found = 0;
  for (let s = 0; s < 60 && !found; s++) {
    const w = buildWorld(v, [night(0, 1)], plan(`sw${s}`, [cellOf(1, 3), RIGHT]), null);
    for (let t = 0; t + 1 < 40; t++) {
      const a = walkersAt(w, t)[0].cell, b = walkersAt(w, t + 1)[0].cell;
      if (a === b) continue;
      // the player stands on b at t and steps to a: a is the guard's tile now (lit), so every step in is seen; the
      // swap flag only shows when light does not already explain it, so check the flag against the definition
      const s1 = seenBy(w, t, b, a)!;
      assert.ok(s1);
      assert.equal(s1.seat, 0);
      assert.equal(s1.cell, a);
      if (!isLit(w, t + 1, a)) { assert.equal(s1.swap, true); found++; }
    }
  }
  assert.ok(found > 0, "a pure swap occurred on some dice");
});

test("door: never lit, never a guard's tile, and stepping onto it is never seen", () => {
  const v = makeVault(HALL, cellOf(3, 3));
  const w = buildWorld(v, [night(0, 3), night(1, 3)], plan("door", [cellOf(3, 5), UP], [cellOf(2, 1), RIGHT]), null);
  for (let t = 0; t < w.P; t++) {
    assert.equal(isLit(w, t, D), false, `t=${t}`);
    for (const g of walkersAt(w, t)) assert.notEqual(g.cell, D);
    assert.equal(seenBy(w, t, T, D), null);
    assert.equal(seenBy(w, t, D, D), null);
  }
  // whereas the same step onto the threshold, when it is lit after the move, is seen
  let seenT = 0;
  for (let t = 0; t + 1 < w.P; t++) if (isLit(w, t + 1, T)) { assert.ok(seenBy(w, t, D, T), `t=${t}`); seenT++; }
  assert.ok(seenT > 0);
});

test("spot attribution: the lowest seat whose light covers you", () => {
  const v = makeVault(HALL, cellOf(5, 5));
  // two guards close together so some tile is lit by both; the lower seat is named
  let both = 0, onlyHigh = 0;
  for (let s = 0; s < 40; s++) {
    const w = buildWorld(v, [night(0, 2), night(1, 2)], plan(`at${s}`, [cellOf(1, 3), RIGHT], [cellOf(4, 3), LEFT]), null);
    for (let t = 0; t + 1 < 40; t++) {
      const w0 = walkersAt(w, t + 1);
      for (const c of litAt(w, t + 1)) {
        const holders = w0.filter((g) => g.light.includes(c)).map((g) => g.seat);
        const sp = seenBy(w, t, c, c)!;
        assert.ok(sp);
        assert.equal(sp.swap, false);
        assert.equal(sp.seat, Math.min(...holders), `t=${t} cell ${c}`);
        if (holders.length === 2) both++; else if (holders[0] === 1) onlyHigh++;
      }
    }
  }
  assert.ok(both > 0 && onlyHigh > 0, `both ${both}, only seat 1 ${onlyHigh}`);
});

test("a seat's stored beam is used, whoever holds the seat (Captain bonus is 0 since the guards moved on dice)", () => {
  const v = makeVault(HALL, cellOf(5, 5));
  const echo: EchoSeat = { kind: "echo", seat: 0, id: "c0", uid: "u0", moves: "DDUU", beam: 2, captain: true };
  const w = buildWorld(v, [echo], plan("bm", [cellOf(3, 3), UP]), null);
  assert.deepEqual(litAt(w, 0).sort(), [cellOf(3, 1), cellOf(3, 2), cellOf(3, 3)].sort());
  const w1 = buildWorld(v, [{ ...echo, beam: 1 }], plan("bm", [cellOf(3, 3), UP]), null);
  assert.deepEqual(litAt(w1, 0).sort(), [cellOf(3, 2), cellOf(3, 3)].sort());
});

test("gem test: unlit share and the 2-tick gap, over the horizon", () => {
  const open = gemOpen(buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 1)], plan("gm", [cellOf(1, 3), RIGHT]), null));
  assert.equal(open.P, HORIZON);
  assert.ok(open.ok, "a gem far from a lone guard is dark almost all the time");
  // a gem in a small pocket that a guard patrols: over many dice some worlds light it too often, and gemOpen agrees
  // with its definition
  const POCKET = parseLayout([
    "..#D#..",
    ".......",
    ".##.##.",
    ".#...#.",
    ".#####.",
    ".......",
    ".......",
  ]);
  const v = makeVault(POCKET, cellOf(3, 3));
  const defn = (w: ReturnType<typeof buildWorld>) => {
    let unlit = 0, gap = 0, run = 0;
    for (let t = 0; t < w.P; t++) { if (!isLit(w, t, v.gem)) { unlit++; run++; gap = Math.max(gap, run); } else run = 0; }
    return { unlit, ok: unlit >= 0.3 * w.P && gap >= 2 };
  };
  let ok = 0, notOk = 0;
  for (let i = 0; i < 40; i++) {
    // one guard in the pocket leaves the gem dark often enough; three guards fill it with light
    const one = buildWorld(v, [night(0, 3)], plan(`gm${i}`, [cellOf(2, 3), RIGHT]), null);
    const three = buildWorld(v, [night(0, 3), night(1, 3), night(2, 3)], plan(`gm${i}`, [cellOf(2, 3), RIGHT], [cellOf(4, 3), LEFT], [cellOf(3, 2), DOWN]), null);
    for (const w of [one, three]) {
      const g = gemOpen(w), d = defn(w);
      assert.equal(g.unlit, d.unlit);
      assert.equal(g.ok, d.ok);
      if (g.ok) ok++; else notOk++;
    }
    assert.equal(gemOpen(one).ok, true);
    assert.equal(gemOpen(three).ok, false);
  }
  assert.ok(ok > 0 && notOk > 0);
});

test("run: moves, blocked moves cost no tick, a catch sends the thief to the door at tick 0 with one more seen, restart keeps seen", () => {
  const v = makeVault(HALL, cellOf(3, 4));
  const w = buildWorld(v, [night(0, 1)], plan("run", [cellOf(3, 3), UP]), null);
  let r = newRun(w);
  assert.deepEqual([r.t, r.pos, r.gem, r.spots, r.log], [0, D, false, 0, ""]);
  let res = stepRun(w, r, "L"); // wall next to the door
  assert.equal(res.event.kind, "blocked");
  assert.equal(res.state.t, 0);
  assert.equal(res.state.log, "");
  // a thief that walks down the column a guard patrols is caught on some dice
  let caught = 0;
  for (let sd = 0; sd < 40; sd++) {
    const ww = buildWorld(v, [night(0, 2)], plan(`run${sd}`, [cellOf(3, 3), UP]), null);
    let a = newRun(ww);
    for (let i = 0; i < 60; i++) {
      const m = (["D", "D", "D", "W", "W"] as Move[])[i % 5];
      const st = stepRun(ww, a, m);
      if (st.event.kind === "spotted") {
        caught++;
        assert.deepEqual([st.state.t, st.state.pos, st.state.moves, st.state.gem, st.state.escaped], [0, D, "", false, false]);
        assert.equal(st.state.spots, a.spots + 1);
        assert.equal(st.state.log, a.log + m, "the catching step is in the log");
        assert.equal(st.event.kind === "spotted" && st.event.from, a.pos);
        break;
      }
      a = st.state;
    }
  }
  assert.ok(caught > 0, "a guard catches a thief walking its column");
  r = newRun(w);
  // restart: a no-op on the door, else back to the door at tick 0 keeping the seen count and logging X
  assert.equal(restartRun(w, r), r);
  let q = newRun(w, 2);
  q = stepRun(w, q, "D").state.moves ? stepRun(w, q, "D").state : q;
  if (q.moves.length) {
    const z = restartRun(w, q);
    assert.deepEqual([z.t, z.pos, z.moves, z.spots, z.log], [0, D, "", 2, q.log + "X"]);
  }
});

test("run: gem pickup, escape ends the run, the gem is dropped when caught", () => {
  // a guard far from the gem route: no catches in the first ticks
  const v = makeVault(HALL, cellOf(3, 2));
  const w = buildWorld(v, [night(0, 1)], plan("gem", [cellOf(6, 6), UP]), null);
  let r = newRun(w);
  r = stepRun(w, r, "D").state;
  const g = stepRun(w, r, "D");
  assert.equal(g.event.kind, "gem");
  assert.equal(g.state.gem, true);
  r = stepRun(w, g.state, "U").state;
  const e = stepRun(w, r, "U");
  assert.equal(e.event.kind, "escaped");
  assert.equal(e.state.escaped, true);
  assert.equal(e.state.log, "DDUU");
  assert.equal(stepRun(w, e.state, "D").event.kind, "blocked");
  // stepping back onto the door without the gem does not end the run
  let q = stepRun(w, newRun(w), "D").state;
  q = stepRun(w, q, "U").state;
  assert.equal(q.escaped, false);
  assert.equal(q.t, 2);
  // caught while carrying the gem: back to the door without it
  let caught = false;
  for (let s = 0; s < 40 && !caught; s++) {
    const ww = buildWorld(v, [night(0, 2)], plan(`gc${s}`, [cellOf(3, 4), UP]), null);
    let a = newRun(ww);
    a = stepRun(ww, a, "D").state;
    const got = stepRun(ww, a, "D");
    if (got.event.kind !== "gem") continue;
    for (const m of ["W", "W", "W", "W", "U", "U"] as Move[]) {
      const st = stepRun(ww, got.state, m);
      if (st.event.kind === "spotted") { caught = true; assert.equal(st.state.gem, false); assert.equal(st.state.pos, D); assert.equal(st.state.t, 0); }
      break;
    }
  }
});

test("run: a run that reaches the end of the horizon is sent home without a catch", () => {
  const w = buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 1)], plan("hz", [cellOf(0, 6), UP]), null);
  let r = newRun(w);
  let kind = "";
  for (let i = 0; i < w.P + 5; i++) { const s = stepRun(w, r, "W"); r = s.state; kind = s.event.kind; if (kind === "timeout") break; assert.equal(kind, "moved"); }
  assert.equal(kind, "timeout");
  assert.deepEqual([r.t, r.pos, r.spots], [0, D, 0]);
});

test("options: the 5 moves (U R D L W) and where each leads; no safe/spot marks any more", () => {
  const w = buildWorld(makeVault(HALL, cellOf(5, 5)), [night(0, 1)], plan("op", [cellOf(1, 3), RIGHT]), null);
  let r = newRun(w);
  const opts = optionsFor(w, r);
  assert.deepEqual(opts.map((o) => o.move), ["U", "R", "D", "L", "W"]);
  assert.deepEqual(opts.map((o) => o.to), [-1, -1, T, -1, D]); // the alcove walls block, the door waits
  for (const o of opts) assert.deepEqual(Object.keys(o).sort(), ["move", "to"]);
  r = stepRun(w, r, "D").state;
  assert.deepEqual(optionsFor(w, r).map((o) => o.to), [D, cellOf(4, 1), cellOf(3, 2), cellOf(2, 1), T]);
  const done = { ...r, escaped: true };
  assert.deepEqual(optionsFor(w, done).map((o) => o.to), [-1, -1, -1, -1, -1]);
});
