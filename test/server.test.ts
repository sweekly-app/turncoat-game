import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  K, TTL, getState, start, submit, postEcho, removeEcho, refreshRoster, sweepDeletedUsers, onCommentDeleted,
  scheduledRefresh, claimDailyPost, recordDailyPost, releaseDailyPost, addDays, dayFor, echoHeadline,
  WATCH_BOARD_TEXT, RULES_TEXT, openWatchBoard, REMOVED, ECHO_DAYS, HAND_DELETE_DAY, expireEchoes, postTitle, type Ctx, type PostRef,
} from "../src/server/game.ts";
import { handle, requestUrl, MAX_BODY } from "../src/server/routes.ts";
import { MemoryStore } from "../dev/memory-store.ts";
import { FakePlatform } from "../dev/fake-platform.ts";
import {
  rosterWorld, solve, shortestRoutes, echoLimit, selectRoster, replayRoute, routeGlyph, seenLog, replayLog, seenBy, stepCell, RUN_LOG_MAX, ROUTE_MAX, LOG_RESTART,
  ECHO_CODE_RE, DEFAULT_CARD, EMBLEMS, CARD_LINES, cardText, type Candidate, type RosterSpec, type CallingCard,
} from "../src/core/index.ts";

const DATE = "2026-12-03"; // a Thursday: 3 walkers
const N = 4; // a hand-made layout slot (post 4) on a Two-faced Thursday
const NOW = Date.parse(`${DATE}T12:00:00Z`);
const POST: PostRef = { id: `t3_post${N}`, n: N, date: DATE };

async function setup(n = N, date = DATE, id = POST.id) {
  const store = new MemoryStore();
  const platform = new FakePlatform();
  await store.hSet(K.posts, { _first: addDays(date, -(n - 1)) });
  const got = await claimDailyPost(store, date);
  assert.equal(got, n);
  await recordDailyPost(store, { id, n, date });
  return { store, platform };
}
const ctxOf = (s: { store: MemoryStore; platform: FakePlatform }, uid?: string, extra: Partial<Ctx> = {}): Ctx =>
  ({ store: s.store, platform: s.platform, post: POST, uid, now: NOW, ...extra });

/** A spot-free escape on a roster (the solver's route). */
const escapeOn = (r: RosterSpec) => solve(rosterWorld(dayFor(POST).vault, r))!.moves;
/** The submit body for a run on roster `r` that escapes by `moves` after being seen `seen` times (by `seat`, if given). */
function runOn(r: RosterSpec, moves: string, seen = 0, seat?: number, post = POST) {
  const log = seenLog(rosterWorld(dayFor(post).vault, r), moves, seen, seat);
  assert.ok(log, `no step into light along ${moves}`);
  return { log };
}
/** Distinct escapes on roster v0, for several players. */
const v0Routes = (k: number) => shortestRoutes(rosterWorld(dayFor(POST).vault, dayFor(POST).v0), k);
let seq = 0;
const bytes = () => { seq++; return new Uint8Array([seq * 37 & 255, seq * 11 & 255, seq * 5 & 255, seq & 255]); };

async function escapeAndPost(s: { store: MemoryStore; platform: FakePlatform }, uid: string, name: string, moves?: string, card?: CallingCard) {
  const c = ctxOf(s, uid, { random: bytes });
  const st = await start(c);
  const m = moves ?? escapeOn(st.roster);
  const r = await submit(c, runOn(st.roster, m, 1));
  assert.ok(r.ok, `escape for ${uid}: ${JSON.stringify(r)}`);
  const e = await postEcho(c, name, card ? { card } : {});
  assert.ok(e.ok, JSON.stringify(e));
  return { moves: m, code: e.ok ? e.echo!.code : "" };
}

test("a fresh post serves roster v0 (night watch) and a logged-out player gets nothing saved", async () => {
  const s = await setup();
  const st = await getState(ctxOf(s));
  assert.equal(st.post, N);
  assert.equal(st.weekday, "Thu");
  assert.equal(st.version, 0);
  assert.equal(st.roster.walkers.length, 3);
  assert.ok(st.labels.every((l) => l.kind === "night" && l.name === null));
  assert.equal(st.captainName, null);
  assert.equal(st.boardUrl, null, "no watch board before the first echo");
  assert.equal(st.me.loggedIn, false);
  assert.equal(st.archive, false);
  assert.equal(st.end, null);
  assert.equal(st.nextPostAt, Date.parse("2026-12-04T00:00:00Z"));

  // logged out: plays, the escape is checked and the end card shown, nothing is stored
  const before = s.store.keys().sort();
  const anon = ctxOf(s);
  await start(anon);
  const r = await submit(anon, runOn(st.roster, escapeOn(st.roster), 2));
  assert.ok(r.ok && !r.saved && r.end.ticks === st.roster.par);
  assert.ok(r.ok && r.end.replay!.line.startsWith("Your escape"));
  assert.deepEqual(s.store.keys().sort(), before, "no new keys for a logged-out player");
  assert.ok(!s.store.keys().some((k) => k.startsWith("tc:best") || k.startsWith("tc:user") || k.startsWith("tc:play")));
  const e = await postEcho(anon, "someone");
  assert.equal(!e.ok && e.reason, "login");
  assert.equal(s.platform.calls.submit, 0);
});

test("submit validates the run log against the frozen roster", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_a");
  const st = await start(c);
  // the old body (a bare route and a claimed seen count) is no longer accepted
  for (const bad of [null, {}, { log: "" }, { log: "Q" }, { log: 7 }, { spots: 0, moves: escapeOn(st.roster) }]) {
    const r = await submit(c, bad);
    assert.equal(!r.ok && r.reason, "bad-request", JSON.stringify(bad));
  }
  assert.deepEqual(await submit(c, { log: "W" }), { type: "submit", ok: false, reason: "not-escaped" });
  assert.equal((await submit(c, { log: escapeOn(st.roster) + "W" })).ok, false, "inputs after the escape");
  assert.equal((await submit(c, { log: "U".repeat(31) })).ok, false);
  const day = dayFor(POST);
  // a route that walks into light is refused with the tick
  const naive = solve(rosterWorld(day.vault, { ...st.roster, walkers: [], guards: { ...st.roster.guards, starts: [] } }))!.moves;
  const v = replayRoute(rosterWorld(day.vault, st.roster), naive);
  if (!v.ok) {
    // a caught step sends the thief back to the door, so the naive route no longer reaches the escape
    const r = await submit(c, { log: naive });
    assert.equal(r.ok, false);
  }
  assert.equal(await s.store.hGet(K.best(N), "t2_a"), undefined, "nothing stored for refused routes");
  const ok = await submit(c, runOn(st.roster, escapeOn(st.roster), 3));
  assert.ok(ok.ok && ok.saved && ok.improved);
  assert.ok(ok.ok && ok.me.streak === 1 && ok.me.best!.ticks === st.roster.par && ok.me.best!.spots === 3);
});

test("par teeth: each time seen adds a tick to the score; best = lowest score; rank from stored results only", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_a");
  const st = await start(c);
  const moves = escapeOn(st.roster);
  const par = st.roster.par;
  const first = await submit(c, runOn(st.roster, moves, 2));
  assert.ok(first.ok);
  if (!first.ok) return;
  assert.equal(first.end.score, par + 2);
  assert.equal(first.end.result, `${par} ticks + 2 caught = ${par + 2} · par ${par}`);
  assert.equal(first.end.parLabel, "+2", "par length but seen twice is not on par");
  assert.equal(first.end.rank, null, "the first player gets no rank line");
  // the same route seen once scores par + 1: a better best; seen 3 times is not stored
  const second = await submit(c, runOn(st.roster, moves, 1));
  assert.ok(second.ok && second.improved && second.end.score === par + 1 && second.end.result === `${par} ticks + 1 caught = ${par + 1} · par ${par}`);
  const third = await submit(c, runOn(st.roster, moves, 3));
  assert.ok(third.ok && !third.improved && third.end.score === par + 3 && third.end.best?.score === par + 1);
  // a second player: on par beats the first; the first then beats no one (no line), the third beats both
  const b = ctxOf(s, "t2_b");
  await start(b);
  const rb = await submit(b, { log: moves });
  assert.ok(rb.ok && rb.end.parLabel === "On par");
  if (rb.ok) assert.deepEqual(rb.end.rank, { beaten: 1, of: 1, pct: 100, line: "Best score today so far" });
  const again = await getState(c);
  assert.equal(again.end!.rank, null, "beats no one: nothing shown");
  const z = ctxOf(s, "t2_z");
  await start(z);
  const rz = await submit(z, runOn(st.roster, moves, 5));
  assert.ok(rz.ok && rz.end.rank === null, "last of three: nothing shown");
  const st2 = await getState(c);
  assert.deepEqual(st2.end!.rank, { beaten: 1, of: 2, pct: 50, line: "Faster than 50% of today's thieves" });
  // a logged-out run is ranked against stored results but not stored
  const anon = await submit(ctxOf(s), runOn(st.roster, moves, 1));
  assert.ok(anon.ok && !anon.saved && anon.end.rank !== null && anon.end.rank.of === 3);
});

/** A clean escape `extra` ticks longer than `moves` (guards do not loop, so a depth-first search for a clean
 *  escape of exactly that length on the day's dice, not waits inserted into the par route). */
function longerEscape(r: RosterSpec, moves: string, extra: number): string {
  const w = rosterWorld(dayFor(POST).vault, r);
  const v = w.vault, L = moves.length + extra;
  const dead = new Set<string>();
  const dfs = (pos: number, t: number, gem: boolean, path: string): string | null => {
    if (t === L) return gem && pos === v.door ? path : null;
    if (gem && pos === v.door) return null;
    const key = `${pos}:${t}:${gem}`;
    if (dead.has(key)) return null;
    for (const m of ["W", "U", "R", "D", "L"] as const) {
      const to = stepCell(v.walls, pos, "URDLW".indexOf(m));
      if (to < 0 || seenBy(w, t, pos, to)) continue;
      const got = dfs(to, t + 1, gem || to === v.gem, path + m);
      if (got) return got;
    }
    dead.add(key);
    return null;
  };
  const found = dfs(v.door, 0, false, "");
  if (found && replayRoute(w, found, RUN_LOG_MAX).ok) return found;
  throw new Error(`no clean escape ${extra} ticks longer than ${moves}`);
}

test("the end card shows the run just played (caught, seen, unseen, any length), the stored best beside it", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_e");
  const st = await start(c);
  const par = st.roster.par;
  const fast = escapeOn(st.roster);
  // on this day's dice the only clean escapes within 30 ticks take 16 and 17 ticks
  const X = 1;
  const slow = longerEscape(st.roster, fast, X);
  // 1. a clean par escape: the card says so; it is the best, so no best line
  const a = await submit(c, { log: fast });
  assert.ok(a.ok);
  if (!a.ok) return;
  assert.equal(a.end.ticks, par); assert.equal(a.end.spots, 0); assert.equal(a.end.best, null);
  assert.equal(a.end.result, `${par} ticks · never caught · On par`);
  // 2. a slower clean escape: the card says the slower run, with the best beside it
  const b = await submit(c, { log: slow });
  assert.ok(b.ok && !b.improved);
  if (!b.ok) return;
  assert.equal(b.end.ticks, par + X, "this run's ticks, not the best's");
  assert.equal(b.end.spots, 0);
  assert.equal(b.end.score, par + X);
  assert.equal(b.end.parLabel, `+${X}`);
  assert.deepEqual(b.end.best, { ticks: par, spots: 0, score: par });
  // 3. the par route seen (caught by the light) twice: this run says seen twice
  const d = await submit(c, runOn(st.roster, fast, 2));
  assert.ok(d.ok && !d.improved);
  if (!d.ok) return;
  assert.equal(d.end.ticks, par); assert.equal(d.end.spots, 2); assert.equal(d.end.score, par + 2);
  assert.equal(d.end.result, `${par} ticks + 2 caught = ${par + 2} · par ${par}`);
  assert.deepEqual(d.end.best, { ticks: par, spots: 0, score: par });
  // 4. slow and seen once: both differ from the best
  const e = await submit(c, runOn(st.roster, slow, 1));
  assert.ok(e.ok && e.end.ticks === par + X && e.end.spots === 1 && e.end.score === par + X + 1, JSON.stringify(e.ok && e.end));
  // one share rule (round 7): Copy shares the stored best, as Post does, not the slower run on the card
  if (e.ok) assert.equal(e.end.share, `Turncoat #${N} · ${par} ticks · never caught · On par`);
  // the echo is the stored best: its replay walks the best route
  if (e.ok) assert.equal(e.end.moves, fast);
  // a reload shows the stored best, marked as the best
  const again = await getState(c);
  assert.equal(again.end!.ticks, par); assert.equal(again.end!.best, null);
  // a second player whose first escape is seen and slow: the card says so, and it is that player's best
  const f = ctxOf(s, "t2_f");
  await start(f);
  const g = await submit(f, runOn(st.roster, slow, 3));
  assert.ok(g.ok && g.improved && g.end.ticks === par + X && g.end.spots === 3 && g.end.best === null);
  // logged out: the run itself, no best
  const anon = await submit(ctxOf(s), runOn(st.roster, slow, 1));
  assert.ok(anon.ok && anon.end.ticks === par + X && anon.end.spots === 1 && anon.end.best === null);
});

test("past vaults are reachable from the post (the day before) and an old post links to today's", async () => {
  const s = await setup();
  // post 4 (DATE) is today; post 3 was posted the day before; post 2's date was never posted
  await s.store.hSet(K.posts, { [addDays(DATE, -1)]: "t3_prev3" });
  const today = await getState(ctxOf(s, "t2_p"));
  assert.equal(today.prevUrl, "https://www.reddit.com/comments/prev3/");
  assert.equal(today.todayUrl, null, "the newest post needs no link to itself");
  const old: PostRef = { id: "t3_prev3", n: N - 1, date: addDays(DATE, -1) };
  const st3 = await getState(ctxOf(s, "t2_p", { post: old }));
  assert.equal(st3.archive, true);
  assert.equal(st3.prevUrl, null, "no post the day before post 3");
  assert.equal(st3.todayUrl, `https://www.reddit.com/comments/post${N}/`);
  // a date still being posted ("pending") is no link
  await s.store.hSet(K.posts, { [addDays(DATE, -1)]: "pending" });
  assert.equal((await getState(ctxOf(s, "t2_p"))).prevUrl, null);
});

test("the watch board opens with the daily post and starts with the 3-line rules", async () => {
  const s = await setup();
  const id = await openWatchBoard(ctxOf(s), s.platform);
  const board = s.platform.comments.get(id)!;
  assert.ok(board && board.stickied && board.parentId === POST.id && board.byApp);
  assert.ok(board.body.startsWith(RULES_TEXT), "the rules come first");
  assert.equal(RULES_TEXT.split("\n\n").length, 3, "three lines (blank lines between, as Reddit needs)");
  assert.ok(!/upvote/i.test(board.body), "the board never asks for upvotes");
  // a second call (and the first echo) reuse it
  assert.equal(await openWatchBoard(ctxOf(s), s.platform), id);
  await escapeAndPost(s, "t2_r", "rules");
  assert.equal(s.platform.byBody(/watch board/).length, 1);
});

test("review round 6: a posted echo says when it walks an earlier escape than today's best", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_q", { random: bytes });
  const st = await start(c);
  const fast = escapeOn(st.roster);
  const slow = longerEscape(st.roster, fast, 1);
  assert.ok((await submit(c, { log: slow })).ok);
  const e = await postEcho(c, "quill", {});
  assert.ok(e.ok);
  const me1 = (await getState(c)).me;
  assert.deepEqual({ current: me1.echo!.current, ticks: me1.echo!.ticks }, { current: true, ticks: st.roster.par + 1 });
  const better = await submit(c, { log: fast });
  assert.ok(better.ok && better.improved);
  if (better.ok) assert.deepEqual({ current: better.me.echo!.current, ticks: better.me.echo!.ticks }, { current: false, ticks: st.roster.par + 1 });
});

test("L-003: 20 parallel identical submits by one user count once", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_par");
  const st = await start(c);
  const moves = escapeOn(st.roster);
  const rs = await Promise.all(Array.from({ length: 20 }, () => submit(c, { log: moves })));
  assert.ok(rs.every((r) => r.ok), JSON.stringify(rs.filter((r) => !r.ok)));
  assert.equal(rs.filter((r) => r.ok && r.improved).length, 1, "exactly one write of the best");
  const u = await s.store.hGetAll(K.user("t2_par"));
  assert.equal(u.streak, "1");
  assert.equal(await s.store.hGet(K.stats(N), "thieves"), "1");
  assert.equal(Object.keys(await s.store.hGetAll(K.best(N))).length, 1);
  assert.equal((await s.store.hGetAll(K.lock(N)))["t2_par"], undefined, "lock released");

  // 20 parallel "Post my echo" presses post one comment
  const es = await Promise.all(Array.from({ length: 20 }, () => postEcho({ ...c, random: bytes }, "parallel_pat")));
  assert.equal(es.filter((e) => e.ok).length, 1);
  assert.ok(es.filter((e) => !e.ok).every((e) => !e.ok && e.reason === "already-posted"));
  assert.equal(s.platform.byBody(/echo posted by/).length, 1);
  assert.equal(Object.keys(await s.store.hGetAll(K.echo(N))).length, 1);
});

test("legal: the echo comment comes from the app account in the exact format, under a sticky watch board", async () => {
  const s = await setup();
  const { code, moves } = await escapeAndPost(s, "t2_a", "night_owl_7", undefined, { emblem: "fox", line: "gotcha" });
  assert.match(code, ECHO_CODE_RE);
  const [echo] = s.platform.byBody(/echo posted by/);
  const lines = echo.body.split("\n");
  assert.equal(lines[0], `Turncoat · echo posted by night\\_owl\\_7 · route ${code}`);
  assert.equal(lines[0], echoHeadline("night_owl_7", code));
  assert.equal(lines[2], `Calling card: 🦊 Fox · "Gotcha!"`);
  assert.match(lines[4], new RegExp(`^Escaped #${N} · \\d+ ticks \\+ 1 caught = \\d+ · par \\d+$`));
  assert.equal(lines[6], `>!${routeGlyph(moves)}!<`);
  assert.equal(lines[8], "No thieves caught yet");
  // legal item 3: the name "Turncoat" always travels with the tagline
  assert.equal(lines[10], "Rob the vault. Then guard it.");
  assert.equal(lines.length, 11);
  assert.ok(lines.every((l, i) => (i % 2 === 1) === (l === "")), "paragraphs separated by blank lines");
  assert.ok(!/vote/i.test(echo.body), "no vote prompt");
  assert.ok(!/u\//.test(echo.body), "never u/");
  assert.ok(!/\bI\b|\bmy\b/i.test(echo.body), "never in the player's voice");
  assert.equal(echo.byApp, true);
  const board = s.platform.comments.get(echo.parentId)!;
  assert.equal(board.body, WATCH_BOARD_TEXT);
  assert.ok(!/upvote/i.test(WATCH_BOARD_TEXT), "the board never asks for upvotes");
  assert.equal(board.stickied, true);
  assert.equal(board.parentId, POST.id);
  // the first screen links to the board once it exists
  const url = (await getState(ctxOf(s, "t2_other"))).boardUrl;
  assert.equal(url, `https://www.reddit.com/comments/${POST.id.slice(3)}/_/${board.id.replace(/^t1_/, "")}/`);
  // a second player replies under the same board
  await escapeAndPost(s, "t2_b", "second");
  assert.equal(s.platform.byBody(/watch board/).length, 1);
  assert.ok(s.platform.byBody(/echo posted by/).every((c) => c.parentId === board.id));
  // a name that is not a Reddit username is refused before anything is posted
  const bad = await postEcho(ctxOf(s, "t2_c"), "u/evil name");
  assert.equal(!bad.ok && bad.reason, "no-escape");
});

test("without moderator rights the board is a plain comment; if it is gone the echo goes top-level", async () => {
  const s = await setup();
  s.platform.noSticky = true;
  await escapeAndPost(s, "t2_a", "alpha");
  const board = s.platform.byBody(/watch board/)[0];
  assert.equal(board.stickied, false);
  await s.platform.deleteComment(board.id);
  await escapeAndPost(s, "t2_b", "bravo");
  const b = s.platform.byBody(/posted by bravo/)[0];
  assert.equal(b.parentId, POST.id);
});

test("a failed comment releases the claim, so the player can try again", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_a", { random: bytes });
  await submit(c, { log: escapeOn((await start(c)).roster) });
  const orig = s.platform.submitComment.bind(s.platform);
  let fail = true;
  s.platform.submitComment = async (p, t) => { if (fail && t.includes("echo posted")) throw new Error("rate limited"); return orig(p, t); };
  await assert.rejects(postEcho(c, "alpha"));
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  assert.deepEqual(await s.store.hGetAll(K.echo(N)), {});
  fail = false;
  assert.ok((await postEcho(c, "alpha")).ok);
});

test("remove-echo deletes the comment, the route and the username at once", async () => {
  const s = await setup();
  const { code } = await escapeAndPost(s, "t2_a", "alpha");
  const st = await getState(ctxOf(s, "t2_z"));
  const alphaId = s.platform.byBody(/posted by alpha/)[0].id;
  assert.ok(st.roster.walkers.some((w) => w.kind === "echo" && w.id === alphaId), "the echo stands watch");
  assert.equal(st.captainName, "alpha");
  const commentId = s.platform.byBody(/posted by alpha/)[0].id;

  const r = await removeEcho(ctxOf(s, "t2_a"));
  assert.ok(r.ok);
  assert.equal(s.platform.comments.has(commentId), false, "comment deleted");
  assert.equal(await s.store.hGet(K.echo(N), code), undefined, "route and username gone");
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  assert.equal(await s.store.hGet(K.score(N), code), undefined);
  const best = JSON.parse((await s.store.hGet(K.best(N), "t2_a"))!);
  assert.equal(best.moves, undefined, "route stripped from the best record");
  assert.ok(best.ticks > 0, "score stays under the user id");
  assert.equal((await s.store.hGetAll(K.user("t2_a"))).streak, "1", "streak stays");
  const all = JSON.stringify(s.store.hashes.get(K.roster(N)) ? Object.fromEntries(s.store.hashes.get(K.roster(N))!) : {});
  assert.ok(!all.includes("t2_a"), "uid unlinked from every stored roster version");
  assert.ok(!JSON.stringify([...s.store.hashes.values()].map((m) => [...m.values()])).includes("alpha"), "username nowhere in the store");
  const after = await getState(ctxOf(s, "t2_new"));
  assert.ok(!after.roster.walkers.some((w) => w.kind === "echo"), "the latest roster is back to the night watch");
  assert.equal(after.captainName, null);
  assert.equal((await removeEcho(ctxOf(s, "t2_a"))).ok, false);
  // a player frozen on the old version keeps a playable world, with the owner anonymised
  const frozen = await getState(ctxOf(s, "t2_z"));
  assert.ok(frozen.roster.walkers.some((w) => w.kind === "echo" && w.uid === REMOVED) || frozen.version === after.version);
  assert.ok(frozen.labels.every((l) => l.name === null));
});

test("roster refresh: comments with scores elect the watch in vote order; other comments are ignored", async () => {
  const s = await setup();
  const routes = v0Routes(6);
  const names = ["ann", "bob", "cyd", "dee"];
  const posted: { uid: string; code: string; moves: string }[] = [];
  for (const [i, nm] of names.entries()) {
    const uid = `t2_${nm}`;
    // every player freezes v0 before anyone posts, so all routes are v0 escapes
    await start(ctxOf(s, uid));
    posted.push({ uid, moves: routes[i % routes.length], code: "" });
  }
  for (const p of posted) {
    const r = await submit(ctxOf(s, p.uid), { log: p.moves });
    assert.ok(r.ok, `${p.uid} ${JSON.stringify(r)}`);
  }
  for (const [i, p] of posted.entries()) {
    const e = await postEcho(ctxOf(s, p.uid, { random: bytes, now: NOW + i * 60_000 }), names[i]);
    assert.ok(e.ok);
    p.code = e.ok ? e.echo!.code : "";
  }
  const commentOf = (nm: string) => s.platform.byBody(new RegExp(`posted by ${nm} `))[0];
  // noise: a user comment quoting a real code, a fake code, an unrelated comment
  s.platform.addUserComment(POST.id, `look: route ${posted[3].code}`, 99);
  s.platform.addUserComment(POST.id, "route TC-AAAAAA", 50);
  s.platform.addUserComment(POST.id, "nice vault", 200);

  const expect = (votes: number[]): RosterSpec => {
    const cands: Candidate[] = posted.map((p, i) => ({
      commentId: commentOf(names[i]).id, uid: p.uid, moves: p.moves, spots: 0, score: votes[i], createdAt: NOW + i * 60_000,
    }));
    return selectRoster(dayFor(POST), cands, NOW + 3_600_000);
  };
  const vote = async (votes: number[]) => {
    votes.forEach((v, i) => s.platform.setScore(commentOf(names[i]).id, v));
    return refreshRoster({ store: s.store, platform: s.platform, post: POST, now: NOW + 3_600_000 });
  };

  const a = await vote([2, 9, 4, 1]);
  assert.deepEqual(a.roster, expect([2, 9, 4, 1]));
  assert.equal(a.roster.captain, "t2_bob", "the most-upvoted echo is Captain");
  const again = await vote([2, 9, 4, 1]);
  assert.equal(again.written, false, "unchanged roster: no new version");
  assert.equal(again.version, a.version);
  const b = await vote([30, 0, 4, 1]);
  assert.deepEqual(b.roster, expect([30, 0, 4, 1]));
  assert.equal(b.roster.captain, "t2_ann");
  assert.ok(!b.roster.walkers.some((w) => w.kind === "echo" && w.uid === "t2_bob"), "score 0 is below MIN_SCORE");
  assert.ok(b.written && b.version === a.version + 1);
  assert.equal(await s.store.hGet(K.score(N), posted[0].code), "30", "scores kept for the return lines");
  // a removed comment drops out
  s.platform.comments.get(commentOf("ann").id)!.removed = true;
  const c = await vote([30, 0, 4, 1]);
  assert.notEqual(c.roster.captain, "t2_ann");
  // players frozen earlier keep their version
  const st = await getState(ctxOf(s, "t2_ann"));
  assert.equal(st.version, 0);
});

test("onCommentDelete drops the echo the comment carried", async () => {
  const s = await setup();
  const { code } = await escapeAndPost(s, "t2_a", "alpha");
  const id = s.platform.byBody(/posted by alpha/)[0].id;
  await s.platform.deleteComment(id); // a moderator deleted it on Reddit
  assert.equal(await onCommentDeleted({ store: s.store, platform: s.platform, post: POST, now: NOW }, id), true);
  assert.equal(await s.store.hGet(K.echo(N), code), undefined);
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  assert.equal(await onCommentDeleted({ store: s.store, platform: s.platform, post: POST, now: NOW }, "t1_other"), false);
});

test("deleted accounts: the name, the echo and the comment are dropped; failed lookups are retried", async () => {
  const s = await setup();
  const a = await escapeAndPost(s, "t2_a", "gone_user");
  const b = await escapeAndPost(s, "t2_b", "flaky");
  s.platform.deleted.add("gone_user");
  s.platform.failing.add("flaky");
  const ctx = { store: s.store, platform: s.platform, post: POST, now: NOW + 60_000 };
  const r = await sweepDeletedUsers(ctx);
  assert.deepEqual(r, { checked: 2, dropped: 1 });
  assert.equal(await s.store.hGet(K.echo(N), a.code), undefined);
  assert.equal(s.platform.byBody(/gone\\_user/).length, 0, "its comment is deleted");
  assert.ok(await s.store.hGet(K.echo(N), b.code), "a failed lookup keeps the echo");
  const st = await getState(ctxOf(s, "t2_x"));
  assert.ok(st.labels.every((l) => l.name !== "gone_user"));
  // the failed lookup is retried on the next run; a resolved one waits a day
  s.platform.failing.clear();
  const r2 = await sweepDeletedUsers(ctx);
  assert.deepEqual(r2, { checked: 1, dropped: 0 });
  assert.deepEqual(await sweepDeletedUsers(ctx), { checked: 0, dropped: 0 });
});

test("deleted accounts through the 15-minute job", async () => {
  const s = await setup();
  const a = await escapeAndPost(s, "t2_a", "later_gone");
  s.platform.deleted.add("later_gone");
  const job = await scheduledRefresh(s.store, s.platform, NOW + 86_400_000 + 1);
  assert.equal(job.dropped, 1);
  assert.equal(await s.store.hGet(K.echo(N), a.code), undefined);
});

test("retention: on a 29-day-old post the job deletes every echo comment; no username survives", async () => {
  const s = await setup();
  const a = await escapeAndPost(s, "t2_a", "alpha_name");
  await escapeAndPost(s, "t2_b", "bravo_name");
  const board = s.platform.byBody(/watch board/)[0].id;
  assert.equal(s.platform.byBody(/posted by/).length, 2);
  // the comment-id list holds ids and codes only
  assert.ok(!JSON.stringify(await s.store.hGetAll(K.comments(N))).includes("_name"));
  const day = 86_400_000;
  // day 28: nothing is cut yet
  const early = await scheduledRefresh(s.store, s.platform, NOW + (ECHO_DAYS - 1) * day);
  assert.equal(early.expired, 0);
  assert.equal(s.platform.byBody(/posted by/).length, 2);
  // "Post my echo" closes at day 29
  const late = ctxOf(s, "t2_c", { now: NOW + ECHO_DAYS * day, random: bytes });
  assert.deepEqual(await postEcho(late, "charlie"), { type: "echo", ok: false, reason: "no-escape" });
  await s.store.hSet(K.best(N), { t2_c: JSON.stringify({ ticks: 9, spots: 0, par: 9, moves: a.moves }) });
  assert.deepEqual(await postEcho(late, "charlie"), { type: "echo", ok: false, reason: "closed" });
  // day 29: the sweep deletes both echo comments; the nameless watch board stays
  const job = await scheduledRefresh(s.store, s.platform, NOW + ECHO_DAYS * day);
  assert.equal(job.expired, 2);
  assert.equal(s.platform.byBody(/posted by/).length, 0, "no echo comment left");
  assert.ok(s.platform.comments.has(board), "the watch board stays");
  assert.ok(!/posted by|_name/.test(s.platform.comments.get(board)!.body));
  const stored = JSON.stringify([...s.store.strings.values(), ...[...s.store.hashes.values()].map((m) => [...m.entries()])]);
  assert.ok(!/alpha_name|bravo_name/.test(stored), "no username anywhere in the store");
  assert.equal(s.store.keys().includes(K.comments(N)), false, "the comment-id list is emptied");
  assert.ok(!JSON.stringify(await getState(ctxOf(s, "t2_z", { now: NOW + ECHO_DAYS * day }))).includes("_name"));
  assert.deepEqual(s.store.keysWithoutTtl(), []);
  // a second run has nothing left to do
  assert.equal((await scheduledRefresh(s.store, s.platform, NOW + ECHO_DAYS * day + 900_000)).expired, 0);
});

test("retention: after the echo records expire, the comment-id list still reaches the comment, and a failed delete is retried", async () => {
  const s = await setup();
  await escapeAndPost(s, "t2_a", "alpha_name");
  const id = s.platform.byBody(/posted by alpha/)[0].id;
  // the 30-day records are gone (Redis expired them); only the longer-lived comment-id list remains
  for (const k of [K.echo(N), K.mine(N), K.score(N)]) await s.store.del(k);
  const del = s.platform.deleteComment.bind(s.platform);
  let fail = true;
  s.platform.deleteComment = async (c: string) => { if (fail) throw new Error("Reddit is down"); return del(c); };
  const at = NOW + 30 * 86_400_000;
  assert.deepEqual(await expireEchoes(s.store, s.platform, at), { deleted: 0 });
  assert.ok(s.platform.comments.has(id), "still there after a failed delete");
  fail = false;
  assert.deepEqual(await expireEchoes(s.store, s.platform, at + 900_000), { deleted: 1 });
  assert.equal(s.platform.comments.has(id), false);
  assert.equal(s.store.keys().includes(K.comments(N)), false);
});

test("remove-echo and onCommentDelete take the comment off the comment-id list", async () => {
  const s = await setup();
  await escapeAndPost(s, "t2_a", "alpha");
  await escapeAndPost(s, "t2_b", "bravo");
  const b = s.platform.byBody(/posted by bravo/)[0].id;
  assert.equal(Object.keys(await s.store.hGetAll(K.comments(N))).length, 2);
  assert.ok((await removeEcho(ctxOf(s, "t2_a"))).ok);
  await s.platform.deleteComment(b);
  await onCommentDeleted({ store: s.store, platform: s.platform, post: POST, now: NOW }, b);
  assert.deepEqual(await s.store.hGetAll(K.comments(N)), {});
});

test("TTLs: every key the game writes expires, with the documented lengths", async () => {
  const s = await setup();
  await escapeAndPost(s, "t2_a", "alpha");
  await escapeAndPost(s, "t2_b", "bravo");
  // an echo catches a thief only by holding a guard, so the echoes are seated before the third thief starts
  await refreshRoster({ store: s.store, platform: s.platform, post: POST, now: NOW });
  const st = await start(ctxOf(s, "t2_c"));
  assert.equal(st.roster.walkers[0].kind, "echo");
  await submit(ctxOf(s, "t2_c"), runOn(st.roster, escapeOn(st.roster), 1, 0));
  await refreshRoster({ store: s.store, platform: s.platform, post: POST, now: NOW });
  await sweepDeletedUsers({ store: s.store, platform: s.platform, post: POST, now: NOW + 1 });
  await removeEcho(ctxOf(s, "t2_b"));
  assert.ok(s.store.keys().includes(K.comments(N)), "the comment-id list is written");
  assert.deepEqual(s.store.keysWithoutTtl(), []);
  const ttl = (k: string) => s.store.ttl.get(k);
  // per-post records expire a fixed time after the post's date (NOW is 12:00 UTC on that date)
  const sinceDate = (NOW - Date.parse(`${DATE}T00:00:00Z`)) / 1000;
  for (const k of [K.roster(N), K.play(N), K.best(N), K.stats(N), K.echo(N), K.mine(N), K.score(N), K.spots(N)]) assert.equal(ttl(k), TTL.post - sinceDate, k);
  assert.equal(ttl(K.comments(N)), TTL.comments - sinceDate);
  assert.ok(TTL.comments > TTL.post && TTL.comments <= TTL.post + 10 * 86400, "a little longer than the post's records");
  assert.equal(ttl(K.user("t2_a")), TTL.user);
  assert.equal(ttl(K.posts), TTL.index);
  assert.equal(ttl(K.meta), TTL.index);
  assert.equal(TTL.post, 30 * 86400);
  assert.equal(TTL.user, 365 * 86400);
});

test("TTLs are anchored to the post date: later writes never push a post's records past date + 30 days", async () => {
  const s = await setup();
  const anchor = Date.parse(`${DATE}T00:00:00Z`) + TTL.post * 1000;
  const keys = [K.roster(N), K.play(N), K.best(N), K.stats(N), K.echo(N), K.mine(N), K.score(N)];
  // record each key's absolute expiry at the moment it is set (the memory store keeps only the seconds)
  let now = NOW;
  const expiresAt = new Map<string, number>();
  const orig = s.store.expire.bind(s.store);
  s.store.expire = async (k: string, sec: number) => { expiresAt.set(k, now + sec * 1000); return orig(k, sec); };
  for (const days of [0, 10, 25]) {
    now = NOW + days * 86400_000;
    const uid = `t2_late${days}`;
    const c = ctxOf(s, uid, { now, random: bytes });
    const st = await start(c);
    assert.ok((await submit(c, { log: escapeOn(st.roster) })).ok);
    assert.ok((await postEcho(c, `late${days}`)).ok);
    await refreshRoster({ store: s.store, platform: s.platform, post: POST, now });
    for (const k of keys) assert.equal(expiresAt.get(k), anchor, `${k} written on day ${days}`);
    assert.equal(expiresAt.get(K.comments(N)), anchor + (TTL.comments - TTL.post) * 1000);
  }
  // played after the anchor (an archive replay on day 31): nothing outlives it
  now = anchor + 86400_000;
  const late = ctxOf(s, "t2_after", { now });
  const st = await start(late);
  await submit(late, { log: escapeOn(st.roster) });
  for (const k of [K.play(N), K.best(N), K.stats(N)]) assert.ok(expiresAt.get(k)! <= now + 1000, k);
});

test("spot attribution: the submit replay credits each echo that saw the thief, once per post per thief", async () => {
  const s = await setup();
  await escapeAndPost(s, "t2_a", "alpha");
  const st = await start(ctxOf(s, "t2_c"));
  const alphaId = s.platform.byBody(/posted by alpha/)[0].id; // clients get no uids, only comment ids
  const seat = st.roster.walkers.findIndex((w) => w.kind === "echo" && w.id === alphaId);
  assert.ok(seat >= 0);
  const moves = escapeOn(st.roster);
  // seen 3 times by alpha's echo, on two escapes: alpha is credited one thief
  for (let i = 0; i < 2; i++) assert.ok((await submit(ctxOf(s, "t2_c"), runOn(st.roster, moves, 3, seat))).ok);
  const sd = await start(ctxOf(s, "t2_d"));
  await Promise.all(Array.from({ length: 10 }, () => submit(ctxOf(s, "t2_d"), runOn(sd.roster, moves, 1, seat))));
  // a clean run credits no one; a refused run credits no one
  await start(ctxOf(s, "t2_e"));
  await submit(ctxOf(s, "t2_e"), { log: moves });
  await start(ctxOf(s, "t2_f"));
  assert.equal((await submit(ctxOf(s, "t2_f"), { log: runOn(st.roster, moves, 2, seat).log.slice(0, -1) })).ok, false);
  assert.equal(await s.store.hGet(K.spots(N), "t2_a"), "2");
  // your own echo does not count, and a logged-out run stores nothing
  await submit(ctxOf(s, "t2_a"), runOn((await start(ctxOf(s, "t2_a"))).roster, moves, 1, seat));
  await submit(ctxOf(s), runOn(st.roster, moves, 1, seat));
  assert.equal(await s.store.hGet(K.spots(N), "t2_a"), "2");
});

test("seen is derived by the server: claimed counts are ignored, an undo code is refused, restart keeps it, an oversize log is refused", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_s");
  const st = await start(c);
  const moves = escapeOn(st.roster);
  const par = st.roster.par;
  const w = rosterWorld(dayFor(POST).vault, st.roster);
  // two steps into light: seen 2, whatever the body claims alongside the log
  const two = runOn(st.roster, moves, 2).log;
  const r = await submit(c, { log: two, spots: 0, seen: 0, moves });
  assert.ok(r.ok && r.end.spots === 2 && r.end.score === par + 2, JSON.stringify(r));
  assert.equal(JSON.parse((await s.store.hGet(K.best(N), "t2_s"))!).spots, 2);
  // there is no undo; a log with the old undo code B is refused
  const one = runOn(st.roster, moves, 1).log;
  await start(ctxOf(s, "t2_u"));
  const bad = await submit(ctxOf(s, "t2_u"), { log: moves.slice(0, 2) + "B" + moves });
  assert.equal(!bad.ok && bad.reason, "bad-request");
  // a few steps, a restart, then a caught attempt and the escape: seen 1
  const restartLog = moves.slice(0, 2) + LOG_RESTART + one;
  assert.equal((replayLog(w, restartLog) as { seen: number }).seen, 1);
  const u = await submit(ctxOf(s, "t2_u"), { log: restartLog, spots: 0 });
  assert.ok(u.ok && u.end.spots === 1, JSON.stringify(u));
  // the stored best is only lowered by a run that really was seen less
  const clean = await submit(c, { log: moves });
  assert.ok(clean.ok && clean.improved && clean.end.score === par);
  // an oversize log is refused before anything is read or stored
  const big = await submit(ctxOf(s, "t2_big"), { log: LOG_RESTART.repeat(RUN_LOG_MAX) + moves });
  assert.deepEqual(big, { type: "submit", ok: false, reason: "too-long" });
  assert.equal(await s.store.hGet(K.best(N), "t2_big"), undefined);
});

test("streak follows daily posts; archive posts do not count; day-2 return lines", async () => {
  const s = await setup(1, "2026-11-29", "t3_p1");
  const p1: PostRef = { id: "t3_p1", n: 1, date: "2026-11-29" };
  const p2: PostRef = { id: "t3_p2", n: 2, date: "2026-11-30" };
  const at = (d: string) => Date.parse(`${d}T09:00:00Z`);
  const c1 = (uid: string): Ctx => ({ store: s.store, platform: s.platform, post: p1, uid, now: at(p1.date), random: bytes });
  // day 1: cap posts an echo and becomes Captain; me escapes without posting
  const r1 = await start(c1("t2_cap"));
  await submit(c1("t2_cap"), { log: solve(rosterWorld(dayFor(p1).vault, r1.roster))!.moves });
  assert.ok((await postEcho(c1("t2_cap"), "captain_c")).ok);
  const rm = await start(c1("t2_me"));
  const meMoves = solve(rosterWorld(dayFor(p1).vault, rm.roster))!.moves;
  // seen once by the Captain's echo (seat 0) on the way: the server's replay credits the Captain
  const done = await submit(c1("t2_me"), runOn(rm.roster, meMoves, 1, 0, p1));
  assert.ok(done.ok && done.me.streak === 1);
  // day 2
  assert.equal(await claimDailyPost(s.store, p2.date), 2);
  await recordDailyPost(s.store, p2);
  const c2 = (uid?: string): Ctx => ({ store: s.store, platform: s.platform, post: p2, uid, now: at(p2.date) });
  const capState = await getState(c2("t2_cap"));
  assert.equal(capState.returnLines.personal, "You were Captain of #1 · spotted 1 thief");
  assert.equal(capState.returnLines.captain, "Yesterday's Captain: u/captain_c (1 upvote)");
  const meState = await getState(c2("t2_me"));
  assert.match(meState.returnLines.personal!, /^#1: scored \d+ \(par \d+\) · post today's echo to stand watch$/);
  assert.equal(meState.me.streak, 1, "streak alive the next day");
  const anon = await getState(c2());
  assert.equal(anon.returnLines.personal, null);
  assert.equal(anon.returnLines.captain, capState.returnLines.captain);
  // escaping post 2 makes 2; replaying post 1 (archive now) does not count
  const r2 = await start(c2("t2_me"));
  const d2 = await submit(c2("t2_me"), { log: solve(rosterWorld(dayFor(p2).vault, r2.roster))!.moves });
  assert.ok(d2.ok && d2.me.streak === 2 && d2.me.bestStreak === 2);
  const arch = await getState({ ...c2("t2_me"), post: p1 });
  assert.equal(arch.archive, true);
  // a missed post breaks the streak
  const p4: PostRef = { id: "t3_p4", n: 4, date: "2026-12-02" };
  assert.equal(await claimDailyPost(s.store, p4.date), 4);
  await recordDailyPost(s.store, p4);
  const st4 = await getState({ store: s.store, post: p4, uid: "t2_me", now: at(p4.date) });
  assert.equal(st4.me.streak, 0);
  assert.equal(st4.me.bestStreak, 2);
  assert.equal(st4.returnLines.captain, null, "no post #3: no return lines");
});

test("daily post: claim-or-release, one post per date, numbered from the first", async () => {
  const store = new MemoryStore();
  assert.equal(await claimDailyPost(store, "2026-12-01"), 1);
  assert.equal(await claimDailyPost(store, "2026-12-01"), null, "pending blocks a second post");
  await releaseDailyPost(store, "2026-12-01");
  const both = await Promise.all([claimDailyPost(store, "2026-12-01"), claimDailyPost(store, "2026-12-01")]);
  assert.deepEqual(both.filter((x) => x !== null), [1], "parallel claims: one wins");
  await recordDailyPost(store, { id: "t3_x", n: 1, date: "2026-12-01" });
  assert.equal(await claimDailyPost(store, "2026-12-04"), 4);
});

test("end card: the replay beside stored escapes names only players who posted", async () => {
  const s = await setup();
  // three distinct clean escapes: the shortest ones, topped up with one extra Wait (light rule: post 4 has two at par)
  const routes = [...v0Routes(4)], wv = rosterWorld(dayFor(POST).vault, dayFor(POST).v0);
  for (const r of [...routes]) for (let i = 0; i <= r.length && routes.length < 3; i++) {
    const m = r.slice(0, i) + "W" + r.slice(i);
    if (!routes.includes(m) && replayRoute(wv, m).ok) routes.push(m);
  }
  for (const uid of ["t2_p", "t2_q", "t2_me"]) await start(ctxOf(s, uid));
  await submit(ctxOf(s, "t2_p"), { log: routes[1 % routes.length] });
  await submit(ctxOf(s, "t2_q"), { log: routes[2 % routes.length] });
  assert.ok((await postEcho(ctxOf(s, "t2_p", { random: bytes }), "poster")).ok);
  const r = await submit(ctxOf(s, "t2_me"), { log: routes[0] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const labels = r.end.replay!.shown.map((g) => g.label);
  assert.ok(labels.every((l) => l === "u/poster" || l === "a thief" || l === "practice thief"), labels.join());
  assert.ok(!r.end.replay!.line.includes("t2_"));
  assert.match(r.end.result, /^\d+ ticks · never caught · /);
  assert.match(r.end.share, new RegExp(`^Turncoat #${N} · `)); assert.match(r.end.share, /^Turncoat #\d+ · \d+ ticks /);
  assert.match(r.end.replay!.line, /^Your escape beside 2 other thieves today( and a practice thief)?\.$/);
  assert.ok(r.end.replay!.shown.every((g) => g.moves !== routes[0]), "the player's own route is not a ghost");
  const st = await getState(ctxOf(s, "t2_me"));
  assert.deepEqual(st.end, r.end, "the done-today state carries the same end card");
});

// ---------- HTTP ----------

function call(method: string, url: string, body: unknown, env: Parameters<typeof handle>[2]) {
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const req = Object.assign(Readable.from(text ? [Buffer.from(text)] : []), { method, url }) as unknown as IncomingMessage;
  return new Promise<{ status: number; headers: Record<string, unknown>; json: any; handled: boolean }>((resolve) => {
    let status = 0, headers: Record<string, unknown> = {};
    const res = {
      writeHead(s: number, h: Record<string, unknown>) { status = s; headers = h; return res; },
      end(t: string) { resolve({ status, headers, json: JSON.parse(t), handled: true }); },
    } as unknown as ServerResponse;
    handle(req, res, env).then((h) => { if (!h) resolve({ status: 0, headers: {}, json: null, handled: false }); });
  });
}

test("routes: Content-Length on every response, body cap, 404 off-post, triggers resolve the post", async () => {
  const s = await setup();
  const env = { store: s.store, platform: s.platform, post: POST, userId: "t2_h", now: NOW, username: async () => "httpuser", random: bytes };
  const st = await call("GET", "/api/state", undefined, env);
  assert.equal(st.status, 200);
  assert.equal(st.headers["content-length"], Buffer.byteLength(JSON.stringify(st.json)));
  const sr = await call("POST", "/api/start", {}, env);
  const sub = await call("POST", "/api/submit", { log: escapeOn(sr.json.roster) }, env);
  assert.equal(sub.json.ok, true);
  assert.equal((await call("POST", "/api/submit", { log: "?" }, env)).status, 400);
  const long = await call("POST", "/api/submit", { log: "W".repeat(RUN_LOG_MAX + 1) }, env);
  assert.deepEqual([long.status, long.json.reason], [400, "too-long"]);
  assert.equal((await call("POST", "/api/spot", { seat: 0 }, env)).handled, false, "spot credit comes from the submit replay");
  assert.equal((await call("POST", "/api/submit", "x".repeat(MAX_BODY + 1), env)).status, 413);
  assert.equal((await call("POST", "/api/submit", "{bad", env)).status, 400);
  const echo = await call("POST", "/api/echo", {}, env);
  assert.equal(echo.json.ok, true);
  assert.equal((await call("GET", "/api/state", undefined, { ...env, post: null })).status, 404);
  // onCommentSubmit with the trigger's body shape refreshes that post's roster
  const id = s.platform.byBody(/posted by httpuser/)[0].id;
  s.platform.setScore(id, 5);
  const t = await call("POST", "/internal/triggers/on-comment-submit", { comment: { id, postId: POST.id } }, { ...env, post: null });
  assert.equal(t.status, 200);
  assert.equal(await s.store.hGet(K.score(N), echo.json.echo.code), "5");
  const d = await call("POST", "/internal/triggers/on-comment-delete", { commentId: id, postId: POST.id }, { ...env, post: null });
  assert.equal(d.status, 200);
  assert.equal(await s.store.hGet(K.echo(N), echo.json.echo.code), undefined);
  assert.equal((await call("GET", "/nope", undefined, env)).handled, false);
  // the menu item, without a Devvit post creator, is not handled here
  assert.equal((await call("POST", "/internal/menu/post-today", {}, env)).handled, false);
  let made = 0;
  const m = await call("POST", "/internal/menu/post-today", {}, { ...env, createDailyPost: async () => ({ created: ++made === 1, url: "https://x" }) });
  assert.equal(m.json.navigateTo, "https://x");
});

test("routes: a request target the URL parser rejects is answered, never thrown (the preview crash)", async () => {
  const s = await setup();
  const env = { store: s.store, platform: s.platform, post: POST, userId: "t2_h", now: NOW };
  // "//" used to throw ERR_INVALID_URL outside the handler's try block: an unhandled rejection ends a Node server
  assert.throws(() => new URL("//", "http://local"));
  for (const target of ["//", "//?user=t2_x&day=3", "///api/state"]) {
    const r = await call("GET", target, undefined, env);
    assert.ok(r.handled === false || r.status === 200, target);
  }
  assert.equal((await call("GET", "//api/state", undefined, env)).status, 200);
  assert.equal(requestUrl("//").pathname, "/");
  assert.equal(requestUrl(undefined).pathname, "/");
  assert.equal(requestUrl("/api/state?day=3").searchParams.get("day"), "3");
});

// ---------- calling cards, the live catch record, twists ----------

test("calling card: ids are validated, stored as ids only, default when absent, shown on labels and me", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_a", { random: bytes });
  const st = await start(c);
  assert.ok((await submit(c, runOn(st.roster, escapeOn(st.roster), 1))).ok);
  // a bad card is refused before anything is claimed or posted
  for (const card of [{ emblem: "crown", line: "gotcha" }, { emblem: "fox", line: "free text here" }, "fox", 3, { emblem: "fox" }]) {
    assert.deepEqual(await postEcho(c, "alpha", { card }), { type: "echo", ok: false, reason: "bad-card" }, JSON.stringify(card));
  }
  assert.equal(s.platform.calls.submit, 0);
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  // a valid card: only the two ids are stored, whatever else the body carries
  const r = await postEcho(c, "alpha", { card: { emblem: "owl", line: "peekaboo", text: "ignored" }, note: "ignored" });
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.echo!.card, { emblem: "owl", line: "peekaboo" });
  const rec = JSON.parse((await s.store.hGet(K.echo(N), r.ok ? r.echo!.code : ""))!);
  assert.deepEqual(rec.card, { emblem: "owl", line: "peekaboo" });
  assert.ok(!JSON.stringify(rec).includes("ignored"));
  assert.ok(s.platform.byBody(/posted by alpha/)[0].body.includes(`Calling card: ${cardText({ emblem: "owl", line: "peekaboo" })}`));
  // labels carry the card for the echo's badge and speech bubble; the night watch has none
  const view = await getState(ctxOf(s, "t2_z"));
  const lab = view.labels.find((l) => l.name === "alpha");
  assert.deepEqual(lab?.card, { emblem: "owl", line: "peekaboo" });
  assert.ok(view.labels.filter((l) => l.kind === "night").every((l) => l.card === null));
  const me = (await getState(c)).me.echo!;
  assert.deepEqual({ code: me.code, posted: me.posted, card: me.card, current: me.current }, { code: r.ok ? r.echo!.code : "", posted: true, card: { emblem: "owl", line: "peekaboo" }, current: true });
  // no card in the body: the default
  const b = await escapeAndPost(s, "t2_b", "bravo");
  assert.deepEqual(JSON.parse((await s.store.hGet(K.echo(N), b.code))!).card, DEFAULT_CARD);
  assert.equal(EMBLEMS.length * CARD_LINES.length, 96);
});

test("routes: /api/echo takes the card from the body; a bad card is a 400", async () => {
  const s = await setup();
  const env = { store: s.store, platform: s.platform, post: POST, userId: "t2_h", now: NOW, username: async () => "httpuser", random: bytes };
  const sr = await call("POST", "/api/start", {}, env);
  assert.equal((await call("POST", "/api/submit", { log: escapeOn(sr.json.roster) }, env)).json.ok, true);
  const bad = await call("POST", "/api/echo", { card: { emblem: "nope", line: "gotcha" } }, env);
  assert.deepEqual([bad.status, bad.json.reason], [400, "bad-card"]);
  const ok = await call("POST", "/api/echo", { card: { emblem: "star", line: "lights-on" } }, env);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.echo.card, { emblem: "star", line: "lights-on" });
});

/** Alpha's echo on watch, and a thief run that alpha's echo sees. */
async function alphaOnWatch() {
  const s = await setup();
  const { code } = await escapeAndPost(s, "t2_a", "alpha", undefined, { emblem: "cat", line: "tiptoe" });
  const comment = s.platform.byBody(/posted by alpha/)[0];
  const st = await start(ctxOf(s, "t2_c"));
  const alphaId = s.platform.byBody(/posted by alpha/)[0].id; // clients get no uids, only comment ids
  const seat = st.roster.walkers.findIndex((w) => w.kind === "echo" && w.id === alphaId);
  assert.ok(seat >= 0, "alpha stands watch");
  const caught = async (uid: string) => {
    const r = await start(ctxOf(s, uid));
    assert.ok((await submit(ctxOf(s, uid), runOn(r.roster, escapeOn(r.roster), 1, seat))).ok);
  };
  const refresh = (now = NOW + 900_000) => refreshRoster({ store: s.store, platform: s.platform, post: POST, now });
  return { s, code, comment, caught, refresh };
}

test("live catch record: the refresh edits the echo comment only when the count changed, once per comment per refresh", async () => {
  const { s, code, comment, caught, refresh } = await alphaOnWatch();
  const since = Number(await s.store.hGet(K.score(N), `${code}@since`));
  assert.equal(since, NOW, "on watch since the refresh that seated it (right after posting)");
  assert.equal((await refresh()).edited, 0, "count unchanged (0): no edit");
  assert.equal(s.platform.calls.edit, 0);
  await caught("t2_c");
  const r1 = await refresh();
  assert.equal(r1.edited, 1);
  assert.equal(s.platform.calls.edit, 1);
  const body = s.platform.comments.get(comment.id)!.body.split("\n");
  assert.equal(body[0], echoHeadline("alpha", code), "the legal first line stays");
  assert.equal(body[2], `Calling card: ${cardText({ emblem: "cat", line: "tiptoe" })}`);
  assert.equal(body[8], "Caught 1 thief so far · on watch since 12:00 UTC");
  assert.equal(body[10], "Rob the vault. Then guard it.");
  assert.ok(!/vote/i.test(body.join("\n")));
  // nothing changed: no edit, however often the refresh runs
  for (let i = 0; i < 3; i++) assert.equal((await refresh()).edited, 0);
  assert.equal(s.platform.calls.edit, 1);
  // two more thieves between refreshes: one edit, with the new count
  await caught("t2_d");
  await caught("t2_e");
  assert.equal((await refresh()).edited, 1);
  assert.equal(s.platform.calls.edit, 2);
  assert.equal(s.platform.comments.get(comment.id)!.body.split("\n")[8], "Caught 3 thieves so far · on watch since 12:00 UTC");
  assert.ok(s.platform.edits.every(([id]) => id === comment.id));
});

test("live catch record: a failed edit is retried; no edits once the post is 29 days old; removal clears the marks", async () => {
  const { s, code, comment, caught, refresh } = await alphaOnWatch();
  await caught("t2_c");
  const orig = s.platform.editComment.bind(s.platform);
  s.platform.editComment = async () => { throw new Error("rate limited"); };
  assert.equal((await refresh()).edited, 0);
  s.platform.editComment = orig;
  assert.equal((await refresh()).edited, 1, "retried on the next refresh");
  await caught("t2_d");
  assert.equal((await refresh(NOW + ECHO_DAYS * 86_400_000)).edited, 0, "the retention cut owns the comment now");
  assert.ok((await removeEcho(ctxOf(s, "t2_a"))).ok);
  assert.equal(s.platform.comments.has(comment.id), false);
  const marks = await s.store.hGetAll(K.score(N));
  assert.deepEqual(Object.keys(marks).filter((k) => k.startsWith(code)), [], "score, since and shown marks gone");
  assert.equal(await s.store.hGet(K.echo(N), code), undefined, "the card ids went with the echo record");
});

test("deleted accounts and the 29-day cut also clear the card ids and the catch-record marks", async () => {
  const s = await setup();
  const a = await escapeAndPost(s, "t2_a", "gone_user", undefined, { emblem: "moon", line: "too-slow" });
  const b = await escapeAndPost(s, "t2_b", "stays", undefined, { emblem: "key", line: "floorboard" });
  s.platform.deleted.add("gone_user");
  await sweepDeletedUsers({ store: s.store, platform: s.platform, post: POST, now: NOW + 60_000 });
  assert.equal(await s.store.hGet(K.echo(N), a.code), undefined);
  assert.deepEqual(Object.keys(await s.store.hGetAll(K.score(N))).filter((k) => k.startsWith(a.code)), []);
  assert.ok(!JSON.stringify([...s.store.hashes.values()].map((m) => [...m.values()])).includes("too-slow"), "no trace of the card");
  await scheduledRefresh(s.store, s.platform, NOW + ECHO_DAYS * 86_400_000);
  assert.equal(await s.store.hGet(K.echo(N), b.code), undefined);
  assert.ok(!JSON.stringify([...s.store.hashes.values()].map((m) => [...m.values()])).includes("floorboard"));
  assert.deepEqual(Object.keys(await s.store.hGetAll(K.score(N))).filter((k) => k.startsWith(b.code)), []);
});

test("a generator-4 post has no twist: state, roster and title are plain (Thursday titled by its weekday)", async () => {
  const s = await setup();
  const post: PostRef = { ...POST, gen: 4 };
  const st = await getState(ctxOf(s, "t2_a", { post }));
  assert.equal(st.twist, null);
  assert.equal(st.roster.twist, undefined);
  assert.equal(postTitle(N, DATE, 4), `Turncoat #${N} (Thu) · Rob the vault. Then guard it.`);
});

test("twists reach the client: state names the twist, the roster carries it (so its world and replay apply it), the title says it", async () => {
  const s = await setup(); // a Thursday
  const st = await getState(ctxOf(s, "t2_a"));
  assert.deepEqual(st.twist && [st.twist.id, st.twist.name], ["twofaced", "Two-faced Thursday"]);
  assert.equal(st.roster.twist, "twofaced");
  assert.equal(postTitle(N, DATE, 1), `Turncoat #${N} (Two-faced Thursday) · Rob the vault. Then guard it.`, "a generator-1 post keeps its twist");
  assert.equal(postTitle(1, "2026-11-30"), "Turncoat #1 (Mon) · Rob the vault. Then guard it.");
  const r = await submit(ctxOf(s, "t2_a"), runOn((await start(ctxOf(s, "t2_a"))).roster, escapeOn(st.roster), 1));
  assert.ok(r.ok && r.end.replay !== null);
  // a Friday post: Flicker, P a multiple of 6 (the dark ticks line up)
  const fri = await setup(5, "2026-12-04", "t3_fri");
  const fs = await getState({ store: fri.store, platform: fri.platform, post: { id: "t3_fri", n: 5, date: "2026-12-04" }, now: NOW + 86_400_000 });
  assert.equal(fs.twist?.name, "Flicker Friday");
  assert.equal(fs.roster.twist, "flicker");
  assert.equal(fs.roster.P % 6, 0);
  const mon = await setup(7, "2026-12-07", "t3_mon");
  assert.equal((await getState({ store: mon.store, platform: mon.platform, post: { id: "t3_mon", n: 7, date: "2026-12-07" }, now: NOW })).twist, null);
});

test("any escape can be posted as an echo, however long; it has a replay", async () => {
  const s = await setup();
  const c = ctxOf(s, "t2_careful", { random: bytes });
  const st = await start(c);
  assert.equal(echoLimit(st.roster.par), 118, "the whole shift");
  const fast = escapeOn(st.roster);
  let moves = "";
  // a slow, careful escape: at least par + 16 ticks (a reviewer's 35 on par 19 was refused at par + 15)
  for (let x = st.roster.par + 16 - fast.length; !moves && x < 80; x++) { try { moves = longerEscape(st.roster, fast, x); } catch { /* none of that length */ } }
  assert.ok(moves.length >= st.roster.par + 16, `a careful escape of ${moves.length} ticks (par ${st.roster.par})`);
  const r = await submit(c, { log: moves });
  assert.ok(r.ok && r.saved && r.end.replay !== null, "a replay and Post my echo");
  const e = await postEcho(c, "careful", {});
  assert.equal(e.ok, true, JSON.stringify(e));
  const again = await getState(c);
  assert.ok(again.end?.replay, "the end card after a reload has the replay too");
});

test("an echo whose comment a moderator removed is dropped by the daily sweep, with its name", async () => {
  const s = await setup();
  const a = await escapeAndPost(s, "t2_a", "removed_by_mod");
  const b = await escapeAndPost(s, "t2_b", "kept");
  const id = s.platform.byBody(/removed\\_by\\_mod/)[0].id;
  s.platform.comments.get(id)!.removed = true; // removed on Reddit, still listed
  const ctx = { store: s.store, platform: s.platform, post: POST, now: NOW + 60_000 };
  assert.deepEqual(await sweepDeletedUsers(ctx), { checked: 2, dropped: 1 });
  assert.equal(await s.store.hGet(K.echo(N), a.code), undefined);
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  assert.ok(await s.store.hGet(K.echo(N), b.code));
  const st = await getState(ctxOf(s, "t2_x"));
  assert.ok(st.labels.every((l) => l.name !== "removed_by_mod"));
});

test("retention: from day 33 a still-failing comment delete is logged with its id for a hand delete; retries go on to day 40", async () => {
  const s = await setup();
  await escapeAndPost(s, "t2_a", "alpha_name");
  const id = s.platform.byBody(/posted by alpha/)[0].id;
  for (const k of [K.echo(N), K.mine(N), K.score(N)]) await s.store.del(k);
  s.platform.deleteComment = async () => { throw new Error("Reddit is down"); };
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(String(a[0])); };
  try {
    await expireEchoes(s.store, s.platform, NOW + 32 * 86_400_000);
    assert.equal(logged.some((l) => l.includes("DELETE BY HAND")), false, "not before day 33");
    await expireEchoes(s.store, s.platform, NOW + HAND_DELETE_DAY * 86_400_000);
    assert.ok(logged.some((l) => l.includes("DELETE BY HAND") && l.includes(id)), "day 33 logs the comment id");
    logged.length = 0;
    await expireEchoes(s.store, s.platform, NOW + 39 * 86_400_000);
    assert.ok(logged.some((l) => l.includes(id)), "still retried on day 39");
  } finally { console.error = orig; }
});

test("H1: the 15-minute job plays a generator-2 post as generator 2 (v0, and echoes kept)", async () => {
  const { GEN_CURRENT, rosterSignature } = await import("../src/core/index.ts");
  const { recentPosts } = await import("../src/server/game.ts");
  // a Tuesday post whose generator-2 day differs from generator 1
  let n = 20, date = "";
  for (; n < 60; n++) {
    date = addDays("2026-12-01", n - 20); // 2026-12-01 is a Tuesday
    const a = dayFor({ n, date }), b = dayFor({ n, date, gen: GEN_CURRENT });
    if (Array.from(a.vault.walls).join("") !== Array.from(b.vault.walls).join("") || a.vault.gem !== b.vault.gem) break;
  }
  const post: PostRef = { id: `t3_g2_${n}`, n, date, gen: GEN_CURRENT };
  const now = Date.parse(`${date}T12:00:00Z`);
  const store = new MemoryStore(), platform = new FakePlatform();
  await store.hSet(K.posts, { _first: addDays(date, -(n - 1)) });
  assert.equal(await claimDailyPost(store, date), n);
  await recordDailyPost(store, post);
  const listed = (await recentPosts(store, now)).find((p) => p.id === post.id);
  assert.equal(listed?.gen, GEN_CURRENT, "recentPosts carries the post's generator");
  // (1) the job runs before any player: the served roster is generator 2's v0
  await scheduledRefresh(store, platform, now);
  const st = await getState({ store, platform, post, uid: "t2_g2a", now });
  assert.equal(rosterSignature(st.roster), rosterSignature(dayFor(post).v0));
  // (2) after a refresh on the post itself, the job does not change the latest version
  await refreshRoster({ store, platform, post, now });
  const before = await store.hGet(K.roster(n), "latest");
  await scheduledRefresh(store, platform, now + 60_000);
  assert.equal(await store.hGet(K.roster(n), "latest"), before);
});

test("a roster version stored before the guards moved on dice is never served; the day's night watch replaces it", async () => {
  const s = await setup();
  const legacy = { P: 16, par: 9, base: 8, captain: null, walkers: [{ kind: "night", seat: 0, id: "nw:0", rail: [8, 9, 10, 11], start: 0, beam: 1, captain: false }] };
  await s.store.hSet(K.roster(N), { v0: JSON.stringify(legacy), latest: "0" });
  await s.store.hSet(K.play(N), { t2_old: "0" }); // a player frozen on the legacy version
  const st = await getState(ctxOf(s, "t2_new"));
  assert.equal(st.version, 1);
  assert.deepEqual(st.roster.guards, dayFor(POST).v0.guards);
  const old = await start(ctxOf(s, "t2_old"));
  assert.deepEqual(old.roster.guards, dayFor(POST).v0.guards, "a frozen legacy version falls back to the served one");
  const r = await submit(ctxOf(s, "t2_old"), { log: escapeOn(old.roster) });
  assert.ok(r.ok, JSON.stringify(r));
});

test("M1: a best stored by an older build whose route no longer fits the post's board is ignored (state, echo, new best)", async () => {
  for (const gen of [1, 2, undefined]) {
    const s = await setup();
    const post: PostRef = gen ? { ...POST, gen } : POST;
    const c = ctxOf(s, "t2_old", { post, random: bytes });
    // what 0.0.3 stored on a live post: a short "best" on the old board (here a route that is no escape on this board)
    await s.store.hSet(K.best(N), { t2_old: JSON.stringify({ ticks: 3, spots: 0, par: 3, moves: "URD" }) });
    const st = await getState(c);
    assert.equal(st.end, null, `gen ${gen}: no end card from the stale best`);
    assert.equal(st.me.best, null, "and no best in me");
    assert.deepEqual(await postEcho(c, "oldie", {}), { type: "echo", ok: false, reason: "no-escape" }, "never posts the stale route");
    const roster = (await start(c)).roster;
    const r = await submit(c, { log: solve(rosterWorld(dayFor(post).vault, roster))!.moves });
    assert.ok(r.ok && r.improved, `gen ${gen}: a real escape replaces the stale best (score above 3)`);
    const e = await postEcho(c, "oldie", {});
    assert.equal(e.ok, true, JSON.stringify(e));
  }
});
