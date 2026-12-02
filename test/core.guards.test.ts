// Guards step forward or turn a quarter each round on the day's dice, the
// board shows only the light of now, a catch sends the thief back to the door, and there is no undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellOf, stepCell } from "../src/core/grid.ts";
import { parseLayout, makeVault } from "../src/core/layouts.ts";
import { guardPaths, guardLight, threatened } from "../src/core/guards.ts";
import { buildWorld, walkersAt, litAt, isLit, seenBy, newRun, stepRun, restartRun } from "../src/core/sim.ts";
import { applyInput, parseRunLog, replayLog, seenLog } from "../src/core/runlog.ts";
import { solve } from "../src/core/solver.ts";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld, selectRoster } from "../src/core/roster.ts";
import { HORIZON } from "../src/core/tuning.ts";
import type { GuardPlan, NightSeat } from "../src/core/types.ts";
import type { Weekday } from "../src/core/tuning.ts";

const HALL = parseLayout([
  "..#D#..",
  ".......",
  ".......",
  ".......",
  ".......",
  ".......",
  ".......",
]);
const V = makeVault(HALL, cellOf(3, 5));
const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;
const night = (seat: number, beam = 2): NightSeat => ({ kind: "night", seat, id: `nw:${seat}`, beam, captain: false });

test("guards only step forward or turn a quarter, never through walls, the door, the threshold or each other", () => {
  for (let s = 0; s < 40; s++) {
    const plan: GuardPlan = { seed: `t${s}`, starts: [{ cell: cellOf(0, 3), face: RIGHT }, { cell: cellOf(6, 3), face: LEFT }, { cell: cellOf(3, 6), face: UP }] };
    const paths = guardPaths(V, plan, HORIZON);
    for (let t = 0; t + 1 < HORIZON; t++) {
      const cells = new Set<number>();
      paths.forEach((p, i) => {
        const a = p.pos[t], b = p.pos[t + 1], fa = p.face[t], fb = p.face[t + 1];
        assert.ok(!V.walls[b] && b !== V.door && b !== V.threshold, `guard ${i} on a forbidden cell`);
        if (a !== b) {
          assert.equal(fa, fb, "a step keeps the facing");
          assert.equal(stepCell(V.walls, a, fa), b, "a step goes the way the guard faces");
        } else {
          assert.ok(fb === (fa + 1) % 4 || fb === (fa + 3) % 4, `turn of guard ${i} at ${t} is a quarter turn`);
        }
        assert.ok(!cells.has(b), "two guards never share a cell");
        cells.add(b);
      });
      // no two guards swap cells
      for (let i = 0; i < paths.length; i++) for (let j = 0; j < paths.length; j++) {
        if (i !== j) assert.ok(!(paths[i].pos[t] === paths[j].pos[t + 1] && paths[j].pos[t] === paths[i].pos[t + 1]));
      }
    }
  }
});

test("the dice are the same for the same seed and differ between seeds", () => {
  const plan = (seed: string): GuardPlan => ({ seed, starts: [{ cell: cellOf(0, 3), face: RIGHT }, { cell: cellOf(6, 3), face: LEFT }] });
  const a = guardPaths(V, plan("x"), HORIZON), b = guardPaths(V, plan("x"), HORIZON), c = guardPaths(V, plan("y"), HORIZON);
  assert.deepEqual(a.map((p) => Array.from(p.pos)), b.map((p) => Array.from(p.pos)));
  assert.notDeepEqual(a.map((p) => [...p.pos, ...p.face]), c.map((p) => [...p.pos, ...p.face]));
});

test("light: own tile and the beam ahead, stopped by walls, the door and other guards", () => {
  // guard at (1,3) facing right with beam 3, a second guard at (3,3): the beam stops before it
  const lit = guardLight(V, cellOf(1, 3), RIGHT, 3, 0, new Set([cellOf(3, 3)]));
  assert.deepEqual(lit, [cellOf(1, 3), cellOf(2, 3)]);
  // facing up from (3,2): the threshold is lit, the door is not
  assert.deepEqual(guardLight(V, cellOf(3, 2), UP, 3, 0, new Set()), [cellOf(3, 2), cellOf(3, 1)]);
  // the tile behind on a Two-faced day
  assert.deepEqual(guardLight(V, cellOf(3, 3), DOWN, 1, 1, new Set()), [cellOf(3, 3), cellOf(3, 4), cellOf(3, 2)]);
});

test("a step into a tile lit now is seen only when the tile is still lit after the move", () => {
  const plan: GuardPlan = { seed: "s1", starts: [{ cell: cellOf(1, 3), face: RIGHT }] };
  const w = buildWorld(V, [night(0, 2)], plan, null);
  let safe = 0, caught = 0;
  for (let t = 0; t < 40; t++) {
    const now = walkersAt(w, t)[0], next = walkersAt(w, t + 1)[0];
    for (const c of now.light) {
      if (c === V.door) continue;
      for (let m = 0; m < 4; m++) {
        const from = stepCell(V.walls, c, m);
        if (from < 0 || isLit(w, t, from)) continue;
        const swap = now.cell === c && next.cell === from;
        if (isLit(w, t + 1, c) || swap) { assert.ok(seenBy(w, t, from, c), `still lit at t+1, t=${t}`); caught++; }
        else { assert.equal(seenBy(w, t, from, c), null, `lit at t, dark at t+1 is safe, t=${t}`); safe++; }
      }
    }
  }
  assert.ok(safe > 0, "the guard turns or steps away from a lit tile at least once");
  assert.ok(caught > 0, "a lit tile stays lit at least once");
  // a tile that is dark now but lit next tick is seen
  for (let t = 0; t < 20; t++) {
    for (const c of litAt(w, t + 1)) {
      if (!isLit(w, t, c) && c !== V.door) assert.ok(seenBy(w, t, c, c), "a wait in light that swings onto you is seen");
    }
  }
});

test("stepping into a tile lit at t and dark at t+1 survives; light swinging onto a dark tile catches", () => {
  // the guard on (3,3) facing up lights (3,3),(3,2) at t=0; find the tick where (3,2) is lit and the guard turns away
  const w = buildWorld(V, [night(0, 1)], { seed: "det", starts: [{ cell: cellOf(3, 3), face: UP }] }, null);
  let survived = false, swung = false;
  for (let t = 0; t < 60 && !(survived && swung); t++) {
    for (let c = 0; c < 49; c++) {
      if (V.walls[c] || c === V.door) continue;
      for (let m = 0; m < 4; m++) {
        const from = stepCell(V.walls, c, m);
        if (from < 0 || from === V.door || isLit(w, t, from) || isLit(w, t + 1, from)) continue;
        const g0 = walkersAt(w, t)[0], g1 = walkersAt(w, t + 1)[0];
        if (g0.cell === c && g1.cell === from) continue; // a swap
        if (isLit(w, t, c) && !isLit(w, t + 1, c) && !survived) {
          // the full step through stepRun: the thief lands on the tile and the run goes on
          const at = { t, pos: from, gem: false, moves: "", spots: 0, escaped: false, log: "" };
          const res = stepRun(w, at, (["U", "R", "D", "L"] as const)[(m + 2) % 4]);
          assert.equal(res.event.kind, "moved", `t=${t}: lit before the move, dark after it: safe`);
          assert.equal(res.state.pos, c);
          survived = true;
        }
        if (!isLit(w, t, c) && isLit(w, t + 1, c) && !swung) {
          assert.ok(seenBy(w, t, from, c), `t=${t}: dark before the move, lit after it: caught`);
          swung = true;
        }
      }
    }
  }
  assert.ok(survived && swung, "both cases occur in 60 ticks");
});

test("a guard can never light a tile behind it or diagonal to it on its next action", () => {
  const plan: GuardPlan = { seed: "s2", starts: [{ cell: cellOf(3, 3), face: UP }] };
  const w = buildWorld(V, [night(0, 3)], plan, null);
  for (let t = 0; t + 1 < 60; t++) {
    const g = walkersAt(w, t)[0];
    const x = g.cell % 7, y = (g.cell / 7) | 0;
    const back = [[0, 1], [-1, 0], [0, -1], [1, 0]][g.face];
    const behind = cellOf(x + back[0], y + back[1]);
    const next = new Set(litAt(w, t + 1));
    if (x + back[0] >= 0 && x + back[0] < 7 && y + back[1] >= 0 && y + back[1] < 7) assert.ok(!next.has(behind), "behind stays dark");
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx > 6 || yy > 6) continue;
      // a turn lights the guard's row or column, a step lights the tiles ahead: never a diagonal tile
      assert.ok(!next.has(cellOf(xx, yy)), "diagonal stays dark");
    }
  }
});

test("threatened: every tile one action of any guard could light next round", () => {
  const plan: GuardPlan = { seed: "s3", starts: [{ cell: cellOf(3, 3), face: RIGHT }] };
  const w = buildWorld(V, [night(0, 1)], plan, null);
  for (let t = 0; t + 1 < 60; t++) {
    const th = threatened(w, t);
    for (const c of litAt(w, t + 1)) assert.ok(th.has(c), `t=${t}: what is lit next is always in the threat set`);
  }
});

test("caught: back to the door at tick 0, one more seen; there is no undo", () => {
  const plan: GuardPlan = { seed: "s4", starts: [{ cell: cellOf(3, 3), face: UP }] };
  const w = buildWorld(V, [night(0, 2)], plan, null);
  // walk into the guard's light down the column
  let r = newRun(w);
  r = stepRun(w, r, "D").state; // onto the threshold (3,1)? The guard faces up with beam 2: (3,2),(3,1) lit at t=0
  const seen = seenBy(w, 0, V.door, V.threshold);
  if (seen) {
    assert.equal(r.pos, V.door);
    assert.equal(r.t, 0);
    assert.equal(r.spots, 1);
    assert.equal(r.log, "D");
  }
  assert.equal(parseRunLog("DB"), null, "B (undo) is no longer a log input");
  assert.equal(applyInput(w, newRun(w), "restart").event.kind, "blocked");
  assert.equal(restartRun(w, newRun(w)).t, 0);
});

test("run logs replay the same on the server, with catches sending the thief home", () => {
  const day = generateDay(5, 1 as Weekday, 3);
  const w = rosterWorld(day.vault, day.v0);
  const sol = solve(w)!;
  const log = seenLog(w, sol.moves, 2);
  assert.ok(log, "a log with two catches exists");
  const rep = replayLog(w, log);
  assert.ok(rep.ok);
  if (rep.ok) { assert.equal(rep.moves, sol.moves); assert.equal(rep.seen, 2); }
});

test("a run that reaches the horizon is sent home without a catch", () => {
  const plan: GuardPlan = { seed: "s5", starts: [{ cell: cellOf(0, 6), face: UP }] };
  const w = buildWorld(V, [night(0, 1)], plan, null);
  let r = newRun(w), ev = "";
  for (let i = 0; i < HORIZON; i++) { const s = stepRun(w, r, "W"); r = s.state; ev = s.event.kind; if (ev === "timeout") break; }
  assert.equal(ev, "timeout");
  assert.equal(r.t, 0);
  assert.equal(r.spots, 0);
});

test("every roster of a day has the same guards, so par is the day's par", () => {
  for (const wd of [0, 3, 6] as Weekday[]) {
    const day = generateDay(10 + wd, wd, 3);
    const r = selectRoster(day, [{ commentId: "c1", uid: "u1", moves: solve(rosterWorld(day.vault, day.v0))!.moves, spots: 0, score: 5, createdAt: 0 }], 0);
    assert.equal(r.par, day.v0.par);
    assert.deepEqual(r.guards, day.v0.guards);
    assert.equal(r.walkers[0].kind, "echo", "the top echo holds seat 0 (Captain)");
    assert.equal(r.captain, "u1");
    assert.deepEqual(litAt(rosterWorld(day.vault, r), 7), litAt(rosterWorld(day.vault, day.v0), 7));
  }
});

test("catchHow: every catch on a day's dice is explained by what already happened", async () => {
  const { catchHow } = await import("../src/core/sim.ts");
  const kinds = new Set<string>();
  for (const wd of [1, 3, 5] as Weekday[]) {
    const day = generateDay(20 + wd, wd, 3);
    const w = rosterWorld(day.vault, day.v0);
    for (let t = 0; t < 40; t++) for (let from = 0; from < 49; from++) {
      if (day.vault.walls[from] || from === day.vault.door) continue;
      for (let m = 0; m < 5; m++) {
        const to = stepCell(day.vault.walls, from, m);
        if (to < 0 || (to !== from && isLit(w, t, from))) continue;
        const spot = seenBy(w, t, from, to);
        if (!spot) continue;
        const how = catchHow(w, t, spot, from);
        kinds.add(how);
        const g0 = walkersAt(w, t)[spot.seat], g1 = walkersAt(w, t + 1)[spot.seat];
        assert.ok(spot.swap || isLit(w, t + 1, to), "only the light after the move (or a swap) catches");
        if (how === "step") assert.notEqual(g0.cell, g1.cell);
        if (how === "turn-left") assert.equal(g1.face, (g0.face + 3) % 4);
        if (how === "turn-right") assert.equal(g1.face, (g0.face + 1) % 4);
        if (how !== "swap") assert.ok(g1.light.includes(to), "the guard's new light covers the thief");
      }
    }
  }
  for (const k of ["step", "turn-left", "turn-right"]) assert.ok(kinds.has(k), `a ${k} catch occurs`);
});

test("the board never shows the thief standing in light (any step that is not a catch ends on an unlit tile, every weekday)", async () => {
  const { GEN_CURRENT } = await import("../src/core/tuning.ts");
  const days: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
  let steps = 0, catches = 0;
  for (const wd of days) for (const post of [3, 8, 21]) {
    const day = generateDay(post, wd, GEN_CURRENT);
    const w = rosterWorld(day.vault, day.v0);
    let seed = post * 7 + Number(wd);
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let r = newRun(w);
    for (let k = 0; k < 400; k++) {
      const m = (["U", "R", "D", "L", "W"] as const)[Math.floor(rnd() * 5)];
      const { state, event } = stepRun(w, r, m);
      if (event.kind === "spotted") { catches++; assert.equal(state.t, 0, "a catch sends the thief back to the door at tick 0"); assert.equal(state.pos, w.vault.door); }
      else if (event.kind !== "blocked" && event.kind !== "timeout" && state.pos !== w.vault.door) {
        steps++;
        assert.ok(!isLit(w, state.t, state.pos), `post ${post} wd ${wd}: thief drawn in light at tick ${state.t}`);
      }
      r = event.kind === "escaped" ? newRun(w) : state;
    }
  }
  assert.ok(steps > 1000 && catches > 50, `exercised ${steps} steps and ${catches} catches`);
});
