// The lantern shows which way the light goes. The guard keeps its figure; its lantern is
// held on the side it faces (an up or down guard used to hold it at its right side), the side its light goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { figure } from "../src/client/board.ts";

/** Centres of the lantern rects in a figure, in drawing order. */
function lamps(svg: string): { x: number; y: number; back: boolean }[] {
  return [...svg.matchAll(/<rect class="(lamp[^"]*)" x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => ({ x: +m[2] + +m[4] / 2, y: +m[3] + +m[5] / 2, back: m[1].includes("lamp-back") }));
}
// the figure: head centred at x 24 from y 5, body down to y 40 (tile units 0..48)
const onSide = (face: number, p: { x: number; y: number }) =>
  face === 0 ? p.y < 7 && Math.abs(p.x - 24) < 1 : face === 1 ? p.x > 34 && Math.abs(p.y - 24) < 1
    : face === 2 ? p.y > 40 && Math.abs(p.x - 24) < 1 : p.x < 14 && Math.abs(p.y - 24) < 1;

test("a guard holds its lantern on the side it faces (0 up, 1 right, 2 down, 3 left)", () => {
  for (const face of [0, 1, 2, 3]) for (const kind of ["night", "echo"] as const) for (const captain of [false, true]) {
    const l = lamps(figure(kind, { seat: 1, face, captain }));
    assert.equal(l.length, 1, "one lantern on a normal day");
    assert.ok(onSide(face, l[0]), `${kind} face ${face}: lantern at ${l[0].x},${l[0].y}`);
  }
});

test("Two-faced Thursday: a second lantern on the guard's back, the side its back light goes", () => {
  for (const face of [0, 1, 2, 3]) {
    const l = lamps(figure("night", { seat: 0, face, back: true }));
    assert.equal(l.length, 2);
    assert.ok(onSide(face, l.find((x) => !x.back)!), "front lantern in front");
    assert.ok(onSide((face + 2) % 4, l.find((x) => x.back)!), "back lantern behind");
  }
});
