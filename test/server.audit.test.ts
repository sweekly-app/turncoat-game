// Regression tests for two roster fixes: M1 and M2 (b).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  K, start, submit, postEcho, removeEcho, refreshRoster, getState, claimDailyPost, recordDailyPost, addDays, dayFor,
  REMOVED, type Ctx, type PostRef,
} from "../src/server/game.ts";
import { MemoryStore } from "../dev/memory-store.ts";
import { FakePlatform } from "../dev/fake-platform.ts";
import { rosterWorld, solve, seenLog, type RosterSpec } from "../src/core/index.ts";

const DATE = "2026-12-03";
const N = 4;
const NOW = Date.parse(`${DATE}T12:00:00Z`);
const POST: PostRef = { id: `t3_post${N}`, n: N, date: DATE };

/** listComments can be held open once, to let another request run in the middle of a refresh. */
class SlowPlatform extends FakePlatform {
  hold: Promise<void> | null = null;
  override async listComments(postId: string) {
    const h = this.hold; this.hold = null;
    const out = await super.listComments(postId);
    if (h) await h;
    return out;
  }
}
/** hSet on one key fails once. */
class FailingStore extends MemoryStore {
  failKey: string | null = null;
  override async hSet(key: string, v: Record<string, string>) {
    if (key === this.failKey) { this.failKey = null; throw new Error("redis down"); }
    return super.hSet(key, v);
  }
}

async function setup<S extends MemoryStore, P extends FakePlatform>(store: S, platform: P) {
  await store.hSet(K.posts, { _first: addDays(DATE, -(N - 1)) });
  assert.equal(await claimDailyPost(store, DATE), N);
  await recordDailyPost(store, POST);
  return { store, platform };
}
const ctxOf = (s: { store: MemoryStore; platform: FakePlatform }, uid?: string): Ctx => {
  let seq = uid ? uid.length * 7 : 1;
  return { store: s.store, platform: s.platform, post: POST, uid, now: NOW, random: () => { seq++; return new Uint8Array([seq * 37 & 255, seq * 11 & 255, seq * 5 & 255, seq & 255]); } };
};
async function escapeAndPost(s: { store: MemoryStore; platform: FakePlatform }, uid: string, name: string) {
  const c = ctxOf(s, uid);
  const st = await start(c);
  const moves = solve(rosterWorld(dayFor(POST).vault, st.roster))!.moves;
  const log = seenLog(rosterWorld(dayFor(POST).vault, st.roster), moves, 1);
  assert.ok((await submit(c, { log })).ok);
  return postEcho(c, name, {});
}
async function storedVersions(store: MemoryStore): Promise<RosterSpec[]> {
  const all = await store.hGetAll(K.roster(N));
  return Object.entries(all).filter(([f]) => f.startsWith("v")).map(([, raw]) => JSON.parse(raw) as RosterSpec);
}

test("M1: an echo removed while a refresh lists comments is not seated again under its owner's id", async () => {
  const s = await setup(new MemoryStore(), new SlowPlatform());
  assert.ok((await escapeAndPost(s, "t2_a", "alpha")).ok);
  assert.ok((await escapeAndPost(s, "t2_b", "bravo")).ok);
  let release!: () => void;
  s.platform.hold = new Promise<void>((r) => { release = r; });
  const refreshing = refreshRoster({ store: s.store, platform: s.platform, post: POST, now: NOW + 60_000 });
  await new Promise((r) => setImmediate(r));
  assert.ok((await removeEcho(ctxOf(s, "t2_a"))).ok);
  release();
  await refreshing;
  for (const r of await storedVersions(s.store)) {
    assert.ok(!r.walkers.some((w) => w.kind === "echo" && w.uid === "t2_a"), "t2_a stands in no stored version");
    assert.notEqual(r.captain, "t2_a");
  }
  assert.ok((await storedVersions(s.store)).some((r) => r.walkers.some((w) => w.kind === "echo" && w.uid === "t2_b")), "bravo still guards");
});

test("M1: the roster sent to clients carries no player ids", async () => {
  const s = await setup(new MemoryStore(), new FakePlatform());
  assert.ok((await escapeAndPost(s, "t2_a", "alpha")).ok);
  await refreshRoster({ store: s.store, platform: s.platform, post: POST, now: NOW + 60_000 });
  const stored = await storedVersions(s.store);
  assert.ok(stored.some((r) => r.walkers.some((w) => w.kind === "echo" && w.uid === "t2_a")), "the server keeps the id");
  const st = await getState(ctxOf(s, "t2_c"));
  const sr = await start(ctxOf(s, "t2_c"));
  for (const r of [st.roster, sr.roster]) {
    assert.doesNotMatch(JSON.stringify(r), /t2_/);
    assert.equal(r.captain, null);
  }
  assert.ok(st.roster.walkers.some((w) => w.kind === "echo"), "the echo still walks");
});

test("M2 (b): when a write after the echo comment fails, the comment is deleted and nothing is left half-posted", async () => {
  const s = await setup(new FailingStore(), new FakePlatform());
  s.store.failKey = K.comments(N);
  await assert.rejects(escapeAndPost(s, "t2_a", "alpha"), /redis down/);
  assert.equal(s.platform.byBody(/posted by alpha/).length, 0, "no echo comment with the username stays up");
  assert.deepEqual(await s.store.hGetAll(K.echo(N)), {});
  assert.equal(await s.store.hGet(K.mine(N), "t2_a"), undefined);
  // the player can post again
  const again = await postEcho(ctxOf(s, "t2_a"), "alpha", {});
  assert.ok(again.ok, JSON.stringify(again));
  assert.equal(s.platform.byBody(/posted by alpha/).length, 1);
});
