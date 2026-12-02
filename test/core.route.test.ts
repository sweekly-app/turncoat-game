import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseMoves, routeCells, cellsToMoves, isWellFormedEscape, replayRoute,
  routeGlyph, glyphToMoves, formatEchoCode, findEchoCode, ECHO_CODE_RE,
} from "../src/core/route.ts";
import { generateDay } from "../src/core/daily.ts";
import { rosterWorld } from "../src/core/roster.ts";
import { solve } from "../src/core/solver.ts";
import { naiveRoute } from "../src/core/bots.ts";
import { moveBetween } from "../src/core/grid.ts";
import { resultLine, shareLine, commentText, scoreOf, parLabel, betterResult, rankAmong, rankLine } from "../src/core/share.ts";

test("parseMoves accepts U R D L W only, 1..118 long (ROUTE_MAX: the whole shift)", () => {
  assert.equal(parseMoves("RRUWL"), "RRUWL");
  for (const bad of ["", "rrU", "RRX", "R R", "R".repeat(119), 42 as unknown as string, null as unknown as string]) {
    assert.equal(parseMoves(bad), null, String(bad));
  }
  assert.equal(parseMoves("R".repeat(118)), "R".repeat(118));
});

test("route encoding round-trips: moves -> cells -> moves", () => {
  for (const post of [1, 2, 3, 4, 5, 6, 7]) {
    const day = generateDay(post, ((post - 1) % 7) as 0);
    const w = rosterWorld(day.vault, day.v0);
    const sol = solve(w)!;
    const cells = routeCells(day.vault, sol.moves)!;
    assert.deepEqual(cells, sol.cells);
    assert.equal(cellsToMoves(cells), sol.moves);
    assert.equal(glyphToMoves(routeGlyph(sol.moves)), sol.moves);
  }
  assert.equal(cellsToMoves([0, 2]), null); // not adjacent
});

test("glyph: arrows with · for wait", () => {
  assert.equal(routeGlyph("RRUUWL"), "→→↑↑·←");
  assert.equal(routeGlyph("D"), "↓");
  assert.equal(glyphToMoves("→x"), null);
});

test("validation by replay: escapes pass, everything else is rejected with a reason", () => {
  const day = generateDay(4, 3);
  const w = rosterWorld(day.vault, day.v0);
  const sol = solve(w)!;
  const ok = replayRoute(w, sol.moves);
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.ticks, sol.par);
  assert.ok(isWellFormedEscape(day.vault, sol.moves));

  // the naive run is seen on this day (generator guarantee)
  const naive = replayRoute(w, naiveRoute(day.vault));
  assert.equal(naive.ok, false);
  assert.equal(!naive.ok && naive.reason, "seen");
  assert.ok(isWellFormedEscape(day.vault, naiveRoute(day.vault)));

  assert.equal((replayRoute(w, "xyz") as { reason: string }).reason, "syntax");
  assert.equal((replayRoute(w, sol.moves.slice(0, -1)) as { reason: string }).reason, "not-escaped");
  const out = "URDL"[moveBetween(day.vault.door, day.vault.threshold)];
  assert.equal((replayRoute(w, sol.moves + out) as { reason: string }).reason, "after-escape");
  // walking into the alcove wall is a blocked move
  const side = day.vault.threshold - day.vault.door;
  const wallMove = Math.abs(side) === 1 ? "U" : "L";
  assert.equal((replayRoute(w, wallMove + sol.moves) as { reason: string }).reason, "blocked");
  assert.equal(isWellFormedEscape(day.vault, sol.moves.slice(0, -1)), false);
});

test("echo codes: TC- plus 6 base32 chars from server randomness; parse from comment text", () => {
  const a = formatEchoCode(new Uint8Array([0, 0, 0, 0]));
  const b = formatEchoCode(new Uint8Array([255, 255, 255, 255]));
  const c = formatEchoCode(new Uint8Array([0x12, 0x34, 0x56, 0x78]));
  for (const code of [a, b, c]) assert.match(code, ECHO_CODE_RE);
  assert.equal(a, "TC-AAAAAA");
  assert.equal(b, "TC-777777");
  assert.notEqual(c, a);
  assert.throws(() => formatEchoCode(new Uint8Array([1, 2])));
  assert.equal(findEchoCode(`Escaped #12 in 15\n>!→→!<\necho ${c}`), c);
  assert.equal(findEchoCode("echo TC-abcdef"), null);
  assert.equal(findEchoCode("echo TC-ABCDE1"), null);
  assert.equal(findEchoCode("no code"), null);
});

test("share line is spoiler-free; comment text hides the route glyph inside >!…!<", () => {
  assert.equal(resultLine({ ticks: 17, par: 16, spots: 2 }), "17 ticks + 2 caught = 19 · par 16");
  assert.equal(resultLine({ ticks: 13, par: 13, spots: 0 }), "13 ticks · never caught · On par");
  assert.equal(resultLine({ ticks: 14, par: 13, spots: 0 }), "14 ticks · never caught · par 13");
  const share = shareLine({ post: 12, ticks: 15, par: 13, spots: 2 });
  assert.equal(share, "Turncoat #12 · 15 ticks + 2 caught = 17 · par 13");
  assert.doesNotMatch(share, /[←↑→↓·]{2}|>!|[URDLW]{3}/);
  const text = commentText({ post: 12, ticks: 15, par: 13, spots: 2, moves: "RRUUWL", code: "TC-7KQ2MX" });
  assert.equal(text, "Escaped #12 · 15 ticks + 2 caught = 17 · par 13\n\n>!→→↑↑·←!<\n\necho TC-7KQ2MX");
  // the only place the glyph appears is inside the spoiler
  const outside = text.replace(/>!.*?!</g, "");
  assert.doesNotMatch(outside, /[←↑→↓]/);
  assert.equal(findEchoCode(text), "TC-7KQ2MX");
});

test("par teeth: score = ticks + seen; par is the clean escape; best = lowest score, then fewest seen", () => {
  assert.equal(scoreOf({ ticks: 17, spots: 2 }), 19);
  assert.equal(parLabel({ ticks: 16, par: 16, spots: 0 }), "On par");
  assert.equal(parLabel({ ticks: 16, par: 16, spots: 1 }), "+1", "a run at par length that was seen is not on par");
  assert.equal(parLabel({ ticks: 17, par: 16, spots: 2 }), "+3");
  assert.ok(betterResult({ ticks: 18, spots: 0 }, { ticks: 16, spots: 3 }), "18 clean (18) beats 16 seen 3× (19)");
  assert.ok(betterResult({ ticks: 17, spots: 1 }, { ticks: 16, spots: 2 }), "equal score: fewer seen wins");
  assert.ok(!betterResult({ ticks: 16, spots: 2 }, { ticks: 17, spots: 1 }));
  assert.ok(!betterResult({ ticks: 17, spots: 1 }, { ticks: 17, spots: 1 }));
});

test("rank: the share of other stored results beaten on score over par; nothing when first, only or last", () => {
  const me = { ticks: 17, spots: 2, par: 16 }; // +3
  assert.equal(rankAmong(me, []), null, "first or only player: no rank");
  const others = [
    { ticks: 16, spots: 0, par: 16 }, // +0
    { ticks: 18, spots: 1, par: 16 }, // +3 (a tie is not beaten)
    { ticks: 20, spots: 2, par: 16 }, // +6
    { ticks: 15, spots: 3, par: 14 }, // +4 on another roster version
    { ticks: 19, spots: 4, par: 16 }, // +7
  ];
  const r = rankAmong(me, others)!;
  assert.deepEqual(r, { beaten: 3, of: 5, pct: 60 });
  assert.equal(rankLine(r), "Faster than 60% of today's thieves");
  assert.equal(rankLine(r, 12), "Faster than 60% of #12's thieves");
  assert.equal(rankLine({ pct: 100 }), "Best score today so far");
  assert.equal(rankAmong({ ticks: 30, spots: 9, par: 16 }, others), null, "beats no one: nothing, never an invented number");
  assert.equal(rankLine(null), null);
  assert.equal(rankAmong({ ticks: 16, spots: 0, par: 16 }, [{ ticks: 17, spots: 0, par: 16 }, { ticks: 17, spots: 0, par: 16 }, { ticks: 16, spots: 0, par: 16 }])!.pct, 66, "rounded down");
});
