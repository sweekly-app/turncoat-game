// The how-to text is shortened and made clearer. The rules do not change (the hard-day rule, the light rule); only how they are told.
// The how-to was about 110 words before the first move; target under 60.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RULES_TEXT } from "../src/server/game.ts";

const html = readFileSync(new URL("../src/client/index.html", import.meta.url), "utf8");
const text = (s: string) => s.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => s.split(/\s+/).filter((w) => /[A-Za-z0-9+]/.test(w)).length;

const howto = html.match(/<section id="howto"[\s\S]*?<div class="howto-row">/)![0];
const howtoText = text(howto);

test("how-to: under 60 words before the first move, and it states every rule a first move needs", () => {
  assert.ok(words(howtoText) < 60, `${words(howtoText)} words: ${howtoText}`);
  for (const must of [/gem/i, /door/i, /one tile/i, /wait/i, /steps? forward or turns? a quarter/i, /light/i, /caught/i, /back to the door/i, /\+1/, /echo/i]) {
    assert.match(howtoText, must);
  }
  // the light rule: what counts is the light after the guards move
  assert.match(howtoText, /after the guards move/i);
  // only top-voted echoes guard, so the card says "a chance"
  assert.match(howtoText, /Escape, then post your echo for a chance to join the watch\./);
  // no wording a first-time player does not need
  for (const cut of [/never all the way round/i, /00:00 UTC/, /Older days/i, /A lit tile that goes dark/i]) assert.doesNotMatch(howtoText, cut);
});

test("goal line: one short line, the same on top and at the side", () => {
  const top = text(html.match(/<p class="rule rule-top">([\s\S]*?)<\/p>/)![1]);
  const side = text(html.match(/<p class="rule rule-side">([\s\S]*?)<\/p>/)![1]);
  assert.equal(top, side);
  assert.ok(words(top) <= 12, top);
  assert.doesNotMatch(top, /never end a move in the light/i, "the light now does not catch, so this line misled");
});

test("rules text (watch board): three short paragraphs, the same rules, under 90 words", () => {
  const paras = RULES_TEXT.split("\n\n");
  assert.equal(paras.length, 3);
  assert.ok(words(RULES_TEXT) < 90, `${words(RULES_TEXT)} words`);
  assert.match(RULES_TEXT, /after the guards move/i);
  assert.match(RULES_TEXT, /walk into a guard/i);
  assert.match(RULES_TEXT, /no undo/i);
  assert.match(RULES_TEXT, /00:00 UTC/);
  assert.doesNotMatch(RULES_TEXT, /vote for|upvote/i);
});

test("play strip: the hint bar tells the same rule as the goal line", () => {
  const main = readFileSync(new URL("../src/client/main.ts", import.meta.url), "utf8");
  assert.doesNotMatch(main, /end each move out of the light/, "it read as the old light-of-now rule");
  assert.match(main, /const GOAL = "gem → door · dodge where the light goes next"/);
});
