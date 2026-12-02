// A playable copy of the local preview that runs entirely in the browser, so the game can be tested without Reddit.
// The same game and server code as dev/preview.ts, with the in-memory store and the fake
// Reddit comments API living in the page; window.fetch answers /api/* from them. Never deployed to Reddit.
(globalThis as unknown as { setImmediate?: (f: () => void) => void }).setImmediate ??= (f: () => void) => { setTimeout(f, 0); };
import { K, isoDay, claimDailyPost, recordDailyPost, start, submit, postEcho, removeEcho, getState, refreshRoster, dayFor, type PostRef } from "../src/server/game.ts";
import { rosterWorld, seenLog, GEN_CURRENT } from "../src/core/index.ts";
import { demoRoutes } from "./demo.ts";
import { TODAY_N, previewDate, resolveDay } from "./preview-day.ts";
import { MemoryStore } from "./memory-store.ts";
import { FakePlatform } from "./fake-platform.ts";

const store = new MemoryStore();
const platform = new FakePlatform();
const today = isoDay(Date.now());
const DEMO = [
  { uid: "t2_demo1", name: "demo-wren", votes: 14, spots: 1 },
  { uid: "t2_demo2", name: "demo-ash", votes: 9, spots: 3 },
  { uid: "t2_demo3", name: "demo-ivy", votes: 6, spots: 0 },
  { uid: "t2_demo4", name: "demo-kit", votes: 3, spots: 2 },
  { uid: "t2_demo5", name: "demo-moss", votes: 2, spots: 4 },
];
const dateOf = (n: number) => previewDate(n, today);
const nowFor = (n: number) => Date.parse(dateOf(n) + "T00:00:00Z") + (Date.now() % 86_400_000);

async function seedDemo(post: PostRef) {
  const now = nowFor(post.n) - 2 * 3_600_000;
  const routes = demoRoutes(post, DEMO.length);
  const players = DEMO.map((d, i) => ({ d, i, ctx: { store, platform, post, uid: d.uid, now: now + i * 600_000 } }));
  for (const p of players) await start(p.ctx);
  const escapers = players.filter((p) => routes[p.i]);
  const v0 = rosterWorld(dayFor(post).vault, dayFor(post).v0);
  for (const p of escapers) await submit(p.ctx, { log: seenLog(v0, routes[p.i], p.d.spots) ?? routes[p.i] });
  for (const p of escapers) await postEcho(p.ctx, p.d.name);
  for (const d of DEMO) {
    const code = await store.hGet(K.mine(post.n), d.uid);
    const c = code && platform.byBody(new RegExp(`route ${code}`))[0];
    if (c) platform.setScore(c.id, d.votes);
  }
  await refreshRoster({ store, platform, post, now: nowFor(post.n) });
}

const ensuring = new Map<number, Promise<PostRef>>();
function ensurePost(n: number): Promise<PostRef> {
  let p = ensuring.get(n);
  if (!p) {
    p = (async () => {
      const post: PostRef = { id: `t3_preview${n}`, n, date: dateOf(n), gen: GEN_CURRENT };
      if ((await claimDailyPost(store, post.date)) !== null) {
        await recordDailyPost(store, post);
        try { await seedDemo(post); } catch (e) { console.error(`demo seeding failed for #${n}`, e); }
      }
      return post;
    })();
    ensuring.set(n, p);
  }
  return p;
}

const ready = store.hSet(K.posts, { _first: dateOf(1) });
const realFetch = window.fetch.bind(window);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.endsWith("/api/state") && !/\/api\/(start|submit|echo|echo\/remove)$/.test(url.pathname)) return realFetch(input, init);
  await ready;
  const q = new URLSearchParams(location.search);
  const user = q.get("user") ?? "t2_you";
  const n = resolveDay(q.get("day"), today);
  if (n > 1) await ensurePost(n - 1);
  if (n < TODAY_N) await ensurePost(TODAY_N);
  const post = await ensurePost(n);
  const uid = user === "anon" ? undefined : user;
  const ctx = { store, platform, post, uid, now: nowFor(Math.max(n, TODAY_N)) };
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  try {
    const path = url.pathname.replace(/^.*\/api\//, "/api/");
    if (path === "/api/state") return json(200, await getState(ctx));
    if (path === "/api/start") return json(200, await start(ctx));
    if (path === "/api/submit") return json(200, await submit(ctx, body));
    if (path === "/api/echo") return json(200, await postEcho(ctx, uid?.replace(/^t2_/, ""), body));
    return json(200, await removeEcho(ctx));
  } catch (e) {
    return json(500, { type: "error", message: (e as Error).message });
  }
};
