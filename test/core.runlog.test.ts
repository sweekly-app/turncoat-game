import { test } from "node:test";
import assert from "node:assert/strict";
import { cellOf } from "../src/core/grid.ts";
import { parseLayout, makeVault } from "../src/core/layouts.ts";
import { buildWorld, newRun, stepRun } from "../src/core/sim.ts";
import { solve } from "../src/core/solver.ts";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { replayRoute } from "../src/core/route.ts";
import { RUN_LOG_MAX } from "../src/core/tuning.ts";
import { applyInput, foldLog, parseRunLog, replayLog, seenLog, LOG_RESTART, type RunInput } from "../src/core/runlog.ts";
import type { Move } from "../src/core/types.ts";

// A day's world (Tuesday, two guards on the day's dice) and its par route; a catch sends the thief back to the door.
const DAY = generateDay(8, 1, 3); // post 8: its par route passes tiles a guard lights after a move
const W = rosterWorld(DAY.vault, DAY.v0);
const SOL = solve(W)!.moves;
/** A log that plays SOL after being caught `k` times: every catching step is in it, then the thief starts over. */
const caught = (k: number) => seenLog(W, SOL, k)!;

test("run log: the input codes and their syntax; B (undo) is gone", () => {
  assert.equal(LOG_RESTART, "X");
  assert.equal(parseRunLog("URDLWX"), "URDLWX");
  for (const bad of ["", "Q", "urdl", "U D", "DB", "B", 7, null, undefined, "U".repeat(RUN_LOG_MAX + 1)]) assert.equal(parseRunLog(bad), null, String(bad));
  assert.equal(parseRunLog("W".repeat(RUN_LOG_MAX)), "W".repeat(RUN_LOG_MAX));
  assert.deepEqual(replayLog(W, SOL + "B"), { ok: false, reason: "syntax" });
});

test("run log: a clean escape replays to itself with seen 0", () => {
  assert.ok(replayRoute(W, SOL).ok);
  const r = replayLog(W, SOL);
  assert.ok(r.ok);
  assert.equal(r.moves, SOL);
  assert.equal(r.seen, 0);
  assert.deepEqual(r.spots, []);
});

test("run log: each catching step counts one seen and sends the thief back to the door at tick 0", () => {
  const log = caught(2);
  const r = replayLog(W, log);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.seen, 2);
  assert.equal(r.spots.length, 2);
  assert.ok(r.spots.every((s) => s.seat >= 0 && s.seat < DAY.knobs.k));
  assert.equal(r.moves, SOL, "the catching steps are not in the route");
  // after the first catching attempt the run is on the door at tick 0, the step in the log, nothing taken back
  const attempt = (log.length - SOL.length) / 2;
  assert.ok(Number.isInteger(attempt) && attempt >= 1);
  const first = foldLog(W, log.slice(0, attempt));
  assert.deepEqual([first.state.t, first.state.pos, first.state.moves, first.state.spots, first.state.log], [0, W.vault.door, "", 1, log.slice(0, attempt)]);
});

test("run log: seen is counted from the log's own catching steps, never taken from a claim", () => {
  const counts = [1, 2, 5].map((k) => { const r = replayLog(W, caught(k)); assert.ok(r.ok); return r.seen; });
  assert.deepEqual(counts, [1, 2, 5]);
  // dropping a catching step from a log changes the count: it cannot be hidden
  const two = caught(2), one = caught(1);
  assert.ok(two.length > one.length);
});

test("run log: restart resets the position and keeps the seen count", () => {
  const log = caught(1);
  const catchLen = log.length - SOL.length;
  const f = foldLog(W, log.slice(0, catchLen) + SOL.slice(0, 2) + LOG_RESTART);
  assert.deepEqual([f.state.t, f.state.pos, f.state.moves, f.state.spots], [0, W.vault.door, "", 1]);
  const r = replayLog(W, SOL.slice(0, 2) + LOG_RESTART + SOL);
  assert.ok(r.ok);
  assert.deepEqual([r.seen, r.moves], [0, SOL]);
  const s = replayLog(W, log.slice(0, catchLen) + SOL.slice(0, 2) + LOG_RESTART + SOL);
  assert.ok(s.ok);
  assert.equal(s.seen, 1);
});

test("run log: rejects logs that do not end on the escape, malformed logs and oversize logs", () => {
  assert.deepEqual(replayLog(W, SOL[0]), { ok: false, reason: "not-escaped" });
  assert.deepEqual(replayLog(W, SOL + "W"), { ok: false, reason: "after-escape", at: SOL.length + 1 });
  assert.deepEqual(replayLog(W, SOL + LOG_RESTART), { ok: false, reason: "after-escape", at: SOL.length + 1 });
  assert.deepEqual(replayLog(W, "Q"), { ok: false, reason: "syntax" });
  assert.deepEqual(replayLog(W, 12), { ok: false, reason: "syntax" });
  assert.deepEqual(replayLog(W, "W".repeat(RUN_LOG_MAX + 1)), { ok: false, reason: "too-long" });
  // the cap counts every input, so an escape padded past it is refused too
  assert.deepEqual(replayLog(W, SOL[0] + LOG_RESTART.repeat(RUN_LOG_MAX) + SOL), { ok: false, reason: "too-long" });
});

test("run log: the client's inputs (applyInput) and the server's replay of the log agree on every state", () => {
  let checked = 0, catches = 0;
  for (const post of [2, 9, 21]) {
    for (const wd of [0, 3, 6] as const) {
      const day = generateDay(post, wd, 3);
      const w = rosterWorld(day.vault, day.v0);
      let seed = post * 31 + wd;
      let r = newRun(w);
      for (let i = 0; i < 200 && !r.escaped; i++) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        const k = seed % 22;
        const input: RunInput = k < 20 ? ("URDLW"[k % 5] as Move) : "restart";
        const res = applyInput(w, r, input);
        if (res.event.kind === "spotted") catches++;
        r = res.state;
        const f = foldLog(w, r.log);
        assert.deepEqual(f.state, r, `post ${post} wd ${wd} input ${i}`);
        assert.equal(f.spots.length, r.spots);
        checked++;
      }
      // and the solver's escape from wherever the walk left off, after a restart
      if (!r.escaped) r = applyInput(w, r, "restart").state;
      else r = newRun(w);
      for (const m of solve(w)!.moves) r = applyInput(w, r, m as Move).state;
      assert.ok(r.escaped);
      const v = replayLog(w, r.log);
      assert.ok(v.ok && v.seen === r.spots && v.moves === r.moves, JSON.stringify(v));
    }
  }
  assert.ok(checked > 500, `checked ${checked}`);
  assert.ok(catches > 10, `catches ${catches}`);
});

test("run log: applyInput is stepRun for moves and logs only inputs that changed the run", () => {
  const w = buildWorld(makeVault(parseLayout(["..#D#..", ".......", ".......", ".......", ".......", ".......", "......."]), cellOf(5, 4)),
    [{ kind: "night", seat: 0, id: "nw:0", beam: 1, captain: false }], { seed: "al", starts: [{ cell: cellOf(0, 6), face: 0 }] });
  const a = applyInput(w, newRun(w), "D");
  assert.deepEqual(a, stepRun(w, newRun(w), "D"));
  assert.equal(a.state.log, "D");
  const blocked = applyInput(w, newRun(w), "L"); // the alcove wall
  assert.equal(blocked.event.kind, "blocked");
  assert.equal(blocked.state.log, "");
  assert.equal(applyInput(w, newRun(w), "restart").event.kind, "blocked");
  assert.equal(applyInput(w, newRun(w), "restart").state.log, "");
  assert.equal(applyInput(w, a.state, "restart").state.log, "D" + LOG_RESTART);
  assert.equal(applyInput(w, a.state, "restart").event.kind, "restart");
});

test("seenLog: inserts catching steps into a clean escape so the replay counts exactly that many", () => {
  assert.equal(seenLog(W, SOL, 0), SOL);
  for (const k of [1, 2, 5]) {
    const log = seenLog(W, SOL, k)!;
    const r = replayLog(W, log);
    assert.ok(r.ok && r.seen === k && r.moves === SOL, `${k}: ${log}`);
  }
  // restricting to one seat: only that guard's catches are used, and the log names it
  const bySeat = seenLog(W, SOL, 1, 0);
  if (bySeat) { const r = replayLog(W, bySeat); assert.ok(r.ok); assert.equal(r.spots[0].seat, 0); }
  // a world nobody watches has no light to step into
  const empty = buildWorld(W.vault, [], { seed: "none", starts: [] });
  assert.equal(seenLog(empty, solve(empty)!.moves, 1), null);
  // the last step of the first attempt really is a catch at that tick
  const log = seenLog(W, SOL, 1)!, at = log.length - SOL.length - 1;
  const before = foldLog(W, log.slice(0, at)).state;
  assert.equal(before.t, at);
  const cell = stepRun(W, before, log[at] as Move);
  assert.equal(cell.event.kind, "spotted");
});
