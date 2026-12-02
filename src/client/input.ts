// Input during the "Break in" intro (review round 1, item 4): between the press and the first playable frame the
// client may wait up to 2.5 s for /api/start, and the first build dropped every tap and key made then (a tap at
// 300 ms did nothing). The gate queues them in order and hands them over when play starts. It also recognises the
// second half of a double tap on a tile: tap a tile, you step onto it, and the second tap lands on your own tile,
// which would otherwise be a Wait. Pure (no DOM, no clock): the caller passes the time of each input.
import { optionsFor, type World, type RunState } from "../core/sim.ts";
import type { Move } from "../core/types.ts";

export type QueuedInput =
  | { readonly kind: "cell"; readonly i: number; readonly at: number }
  | { readonly kind: "key"; readonly m: Move | "restart"; readonly at: number };

export class InputGate {
  private queue: QueuedInput[] = [];
  private intro = false;
  private lastCell = { i: -1, at: -Infinity, moved: false };

  /** Two taps closer than this (ms) are one double tap. */
  readonly doubleTapMs: number;
  /** Inputs kept during the intro. */
  readonly max: number;

  constructor(doubleTapMs = 450, max = 4) {
    this.doubleTapMs = doubleTapMs;
    this.max = max;
  }

  /** "Break in" (or "Try for par") was pressed: inputs are queued until endIntro. */
  beginIntro(): void {
    this.intro = true;
    this.queue = [];
    this.lastCell = { i: -1, at: -Infinity, moved: false };
  }

  get inIntro(): boolean { return this.intro; }

  /** During the intro, queues the input (up to `max`) and returns true; otherwise returns false. */
  hold(input: QueuedInput): boolean {
    if (!this.intro) return false;
    if (this.queue.length < this.max) this.queue.push(input);
    return true;
  }

  /** Play has started (or the intro was abandoned): the queued inputs, oldest first. */
  endIntro(): QueuedInput[] {
    const q = this.queue;
    this.queue = [];
    this.intro = false;
    return q;
  }

  /** True when a tap on cell `i` (your own tile `pos`) at `at` is the second half of a double tap that moved you there. */
  isDoubleTap(i: number, pos: number, at: number): boolean {
    const l = this.lastCell;
    return i === pos && l.moved && l.i === i && at - l.at < this.doubleTapMs;
  }

  /** Records a tap on cell `i` at `at`, and whether it moved the player onto that cell. */
  noteCell(i: number, at: number, moved: boolean): void {
    this.lastCell = { i, at, moved };
  }
}

/**
 * What a tap on cell `i` at time `at` asks for: your own tile is Wait, a neighbour is a step towards it, "double"
 * is the second tap of a double tap (ignored), null is not a move (the caller may show a walker's route).
 */
export function cellInput(gate: InputGate, w: World, r: RunState, i: number, at: number): Move | "double" | null {
  if (gate.isDoubleTap(i, r.pos, at)) return "double";
  if (i === r.pos) return "W";
  return optionsFor(w, r).find((o) => o.to === i && o.move !== "W")?.move ?? null;
}
