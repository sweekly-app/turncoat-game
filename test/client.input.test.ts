import { test } from "node:test";
import assert from "node:assert/strict";
import { InputGate, cellInput, type QueuedInput } from "../src/client/input.ts";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { newRun, stepRun, type RunState } from "../src/core/sim.ts";
import { moveBetween, MOVES } from "../src/core/grid.ts";
import type { Move } from "../src/core/types.ts";

const DAY = generateDay(12, 5);
const W = rosterWorld(DAY.vault, DAY.v0);

/** Applies queued inputs the way main.ts does after the intro: taps through cellInput, keys as moves. */
function play(gate: InputGate, inputs: readonly QueuedInput[], r: RunState = newRun(W)): RunState {
  for (const q of inputs) {
    if (q.kind === "key") { if (q.m !== "restart") r = stepRun(W, r, q.m).state; continue; }
    const m = cellInput(gate, W, r, q.i, q.at);
    if (m === "double" || m === null) continue;
    const before = r.pos;
    r = stepRun(W, r, m).state;
    gate.noteCell(q.i, q.at, r.pos === q.i && before !== q.i);
  }
  return r;
}

test("intro: a tap on the threshold 300 ms after Break in is queued and moves (t = 1)", () => {
  const gate = new InputGate();
  gate.beginIntro();
  assert.equal(gate.hold({ kind: "cell", i: DAY.vault.threshold, at: 300 }), true);
  const r = play(gate, gate.endIntro());
  assert.equal(r.t, 1, "the first step off the door is always safe at tick 0");
  assert.equal(r.pos, DAY.vault.threshold);
  assert.equal(r.moves, (MOVES[moveBetween(DAY.vault.door, DAY.vault.threshold)] as Move));
  assert.equal(gate.hold({ kind: "cell", i: 0, at: 900 }), false, "after the intro nothing is queued");
});

test("intro: a double tap on a tile is one step, never a step and a Wait", () => {
  const gate = new InputGate(450);
  gate.beginIntro();
  gate.hold({ kind: "cell", i: DAY.vault.threshold, at: 300 });
  gate.hold({ kind: "cell", i: DAY.vault.threshold, at: 420 });
  const r = play(gate, gate.endIntro());
  assert.equal(r.t, 1);
  assert.doesNotMatch(r.moves, /W/);
  // after play started too: tap a tile, then tap it again quickly
  const g2 = new InputGate(450);
  let s = play(g2, [{ kind: "cell", i: DAY.vault.threshold, at: 1000 }]);
  s = play(g2, [{ kind: "cell", i: DAY.vault.threshold, at: 1200 }], s);
  assert.equal(s.t, 1);
  // a deliberate tap on your own tile later is a Wait
  s = play(g2, [{ kind: "cell", i: DAY.vault.threshold, at: 1700 }], s);
  assert.equal(s.moves.at(-1), "W");
});

test("intro: keys are queued in order, at most `max`; nothing is kept once the intro is over", () => {
  const gate = new InputGate(450, 2);
  gate.beginIntro();
  const m = (MOVES[moveBetween(DAY.vault.door, DAY.vault.threshold)] as Move);
  gate.hold({ kind: "key", m, at: 100 });
  gate.hold({ kind: "key", m: "W", at: 200 });
  gate.hold({ kind: "key", m: "W", at: 250 });
  const q = gate.endIntro();
  assert.deepEqual(q.map((x) => (x.kind === "key" ? x.m : x.i)), [m, "W"]);
  assert.equal(gate.endIntro().length, 0);
  assert.equal(gate.inIntro, false);
});
