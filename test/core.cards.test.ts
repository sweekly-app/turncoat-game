// Calling cards: 8 emblems × 12 preset lines, ids only, validated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMBLEMS, CARD_LINES, DEFAULT_CARD, parseCard, cardText, emblemOf, cardLineOf } from "../src/core/cards.ts";
import { catchLine } from "../src/core/share.ts";

test("8 distinct emblems and 12 distinct preset lines", () => {
  assert.equal(EMBLEMS.length, 8);
  assert.equal(CARD_LINES.length, 12);
  assert.equal(new Set(EMBLEMS.map((e) => e.id)).size, 8);
  assert.equal(new Set(EMBLEMS.map((e) => e.glyph)).size, 8);
  assert.equal(new Set(CARD_LINES.map((l) => l.id)).size, 12);
  assert.equal(new Set(CARD_LINES.map((l) => l.text)).size, 12);
  assert.ok(!EMBLEMS.some((e) => /crown/i.test(e.id)), "the crown is the Captain's mark");
});

test("lines: short, playful, never first person, no hostility, no platform jargon, no real people", () => {
  for (const { text } of CARD_LINES) {
    assert.ok(text.length <= 28, text);
    assert.ok(!/\b(I|me|my|mine|we|us|our)\b/i.test(text), `player's voice: ${text}`);
    assert.ok(!/upvote|downvote|karma|reddit|\bu\/|\br\/|\bOP\b|\bmods?\b|subreddit|cake ?day/i.test(text), `jargon: ${text}`);
    assert.ok(!/stupid|idiot|loser|dumb|hate|kill|die|trash|noob|suck/i.test(text), `hostile: ${text}`);
  }
});

test("parseCard accepts exactly the listed ids and returns ids only", () => {
  for (const e of EMBLEMS) for (const l of CARD_LINES) {
    assert.deepEqual(parseCard({ emblem: e.id, line: l.id }), { emblem: e.id, line: l.id });
  }
  assert.deepEqual(parseCard({ emblem: "fox", line: "gotcha", text: "free text", name: "x" }), { emblem: "fox", line: "gotcha" });
  for (const bad of [null, undefined, "fox", 7, {}, { emblem: "fox" }, { line: "gotcha" }, { emblem: "crown", line: "gotcha" },
    { emblem: "fox", line: "Gotcha!" }, { emblem: "FOX", line: "gotcha" }, { emblem: ["fox"], line: "gotcha" }, { emblem: "toString", line: "gotcha" },
    { emblem: "__proto__", line: "constructor" }]) {
    assert.equal(parseCard(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(parseCard(DEFAULT_CARD), DEFAULT_CARD);
});

test("cardText: emblem glyph and name, then the quoted line", () => {
  assert.equal(cardText({ emblem: "fox", line: "gotcha" }), `${emblemOf("fox").glyph} Fox · "Gotcha!"`);
  assert.equal(cardLineOf("not-this-watch").text, "Not on this watch.");
});

test("catchLine: a plain count, the time it went on watch, never a prompt to vote", () => {
  const date = "2026-12-03";
  assert.equal(catchLine(0, null, date), "No thieves caught yet");
  assert.equal(catchLine(0, Date.parse("2026-12-03T14:05:00Z"), date), "No thieves caught yet");
  assert.equal(catchLine(1, Date.parse("2026-12-03T14:05:00Z"), date), "Caught 1 thief so far · on watch since 14:05 UTC");
  assert.equal(catchLine(7, Date.parse("2026-12-03T09:00:00Z"), date), "Caught 7 thieves so far · on watch since 09:00 UTC");
  assert.equal(catchLine(3, Date.parse("2026-12-04T01:02:00Z"), date), "Caught 3 thieves so far · on watch since 4 Dec 01:02 UTC");
  assert.equal(catchLine(2, null, date), "Caught 2 thieves so far");
  for (const l of [catchLine(0, null, date), catchLine(9, 0, date)]) assert.ok(!/vote/i.test(l));
});
