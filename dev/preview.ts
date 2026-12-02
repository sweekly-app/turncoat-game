// Local preview: the real routes and game logic over the in-memory store and a fake Reddit comments API,
// serving the preview client build. For user-sim, playtesters, screenshots and the demo video; never deployed.
//
// Usage: npm run preview   then open http://localhost:5173/?user=t2_you&day=12
//   ?user=<id>   the player (default t2_preview; "anon" = logged out)
//   ?day=<n>     the daily post number (default 12 = today; day n is today + (n - 12) days), or a weekday name
//                ("monday", "sun"): the latest post on that weekday
//   ?demo=0      no demo players on new posts (env PREVIEW_DEMO=0 does the same for every post)
//   env PORT (default 5173), PREVIEW_ROOT (default dist/preview: the client build it serves)
// Demo players are named "demo-…" and exist only in the preview: on every post (today and archive days alike) all
// five break in, those with a real escape on roster v0 post an echo comment to the fake comments API, and the
// echoes get fixed upvotes, so the roster job has something to elect and no day looks empty.
//
// Robustness (round 1: the server died once in each of three runs): one bad request used to end the process,
// because the request handler is async and had no error handling. A request line Node cannot parse into a URL
// (any path starting with "//", e.g. a harness joining "http://host:5173/" and "/?user=…") or a Referer that is
// not a URL threw before any await, the rejection was unhandled, and Node exits on an unhandled rejection. Now
// every request is parsed defensively, every error is answered with a 500 and logged, and a stray rejection is
// logged instead of ending the server.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handle, requestUrl } from "../src/server/routes.ts";
import {
  K, isoDay, claimDailyPost, recordDailyPost, start, submit, postEcho, refreshRoster, dayFor, type PostRef,
} from "../src/server/game.ts";
import { rosterWorld, seenLog, GEN_CURRENT } from "../src/core/index.ts";
import { demoRoutes } from "./demo.ts";
import { TODAY_N, previewDate, resolveDay } from "./preview-day.ts";
import { MemoryStore } from "./memory-store.ts";
import { FakePlatform } from "./fake-platform.ts";

const store = new MemoryStore();
const platform = new FakePlatform();
const root = process.env.PREVIEW_ROOT ?? new URL("../dist/preview/", import.meta.url).pathname;
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const today = isoDay(Date.now());
const demoOn = process.env.PREVIEW_DEMO !== "0";

const DEMO = [
  { uid: "t2_demo1", name: "demo-wren", votes: 14, spots: 1 },
  { uid: "t2_demo2", name: "demo-ash", votes: 9, spots: 3 },
  { uid: "t2_demo3", name: "demo-ivy", votes: 6, spots: 0 },
  { uid: "t2_demo4", name: "demo-kit", votes: 3, spots: 2 },
  { uid: "t2_demo5", name: "demo-moss", votes: 2, spots: 4 },
];

const dateOf = (n: number) => previewDate(n, today);
/** Same time of day as the real clock, on the post's date (so "New vault in Xh" is live). */
const nowFor = (n: number) => Date.parse(dateOf(n) + "T00:00:00Z") + (Date.now() % 86_400_000);

async function seedDemo(post: PostRef) {
  const now = nowFor(post.n) - 2 * 3_600_000;
  const routes = demoRoutes(post, DEMO.length);
  const players = DEMO.map((d, i) => ({ d, i, ctx: { store, platform, post, uid: d.uid, now: now + i * 600_000 } }));
  // everyone breaks in on roster v0 before anyone posts, so every demo route is a v0 escape; on a tight vault with
  // fewer distinct escapes than players, the rest only break in (they still count as today's thieves)
  for (const p of players) await start(p.ctx);
  const escapers = players.filter((p) => routes[p.i]);
  const v0 = rosterWorld(dayFor(post).vault, dayFor(post).v0);
  // each demo run is seen p.d.spots times on the way (when the route passes any light), as the server replays it
  for (const p of escapers) await submit(p.ctx, { log: seenLog(v0, routes[p.i], p.d.spots) ?? routes[p.i] });
  for (const p of escapers) await postEcho(p.ctx, p.d.name);
  for (const d of DEMO) {
    const code = await store.hGet(K.mine(post.n), d.uid);
    const c = code && platform.byBody(new RegExp(`route ${code}`))[0];
    if (c) platform.setScore(c.id, d.votes);
  }
  platform.addUserComment(post.id, "demo comment (preview only): nice vault", 4);
  await refreshRoster({ store, platform, post, now: nowFor(post.n) });
}

const ensuring = new Map<number, Promise<PostRef>>();
function ensurePost(n: number, demo: boolean): Promise<PostRef> {
  let p = ensuring.get(n);
  if (!p) {
    p = (async () => {
      const date = dateOf(n);
      const post: PostRef = { id: `t3_preview${n}`, n, date, gen: GEN_CURRENT };
      const got = await claimDailyPost(store, date);
      if (got !== null) {
        await recordDailyPost(store, post);
        if (demo) {
          try { await seedDemo(post); } catch (e) { console.error(`preview: demo seeding failed for #${n}`, e); }
        }
      }
      return post;
    })();
    // a failure is not cached: the next request for this day tries again
    p.catch(() => ensuring.delete(n));
    ensuring.set(n, p);
  }
  return p;
}

/** The page's own query (?user=&day=) comes back in the Referer of its fetches; a Referer that is not a URL is ignored. */
function refererQuery(ref: string | undefined): URLSearchParams {
  if (!ref) return new URLSearchParams();
  try { return new URL(ref).searchParams; } catch { return new URLSearchParams(); }
}

await store.hSet(K.posts, { _first: dateOf(1) });

async function serve(req: IncomingMessage, res: ServerResponse) {
  const url = requestUrl(req.url);
  const ref = refererQuery(req.headers.referer);
  const q = (k: string) => url.searchParams.get(k) ?? ref.get(k);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/internal/")) {
    const user = q("user") ?? process.env.PREVIEW_USER ?? "t2_preview";
    const n = resolveDay(q("day"), today);
    const demo = demoOn && q("demo") !== "0";
    if (n > 1) await ensurePost(n - 1, demo);
    // round 7: an older preview day is an archive post, as on Reddit (today's post exists, the clock is today's),
    // so its landing and end card link back to today
    if (n < TODAY_N) await ensurePost(TODAY_N, demo);
    const post = await ensurePost(n, demo);
    const uid = user === "anon" ? undefined : user;
    const handled = await handle(req, res, {
      store, platform, post, userId: uid, now: nowFor(Math.max(n, TODAY_N)),
      username: async () => (uid ? uid.replace(/^t2_/, "") : undefined),
    });
    if (handled) return;
    res.writeHead(404).end();
    return;
  }
  const path = normalize(url.pathname).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "") || "index.html";
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream", "content-length": body.length });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}

// a stray rejection or exception is logged, never the end of the preview (it is a shared dev server)
process.on("unhandledRejection", (e) => console.error("preview: unhandled rejection", e));
process.on("uncaughtException", (e) => console.error("preview: uncaught exception", e));

const port = Number(process.env.PORT ?? 5173);
const server = createServer((req, res) => {
  serve(req, res).catch((e) => {
    console.error("preview: request failed", req.method, req.url, e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end("preview error");
  });
});
server.on("clientError", (e, socket) => { if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); });
server.on("error", (e: NodeJS.ErrnoException) => {
  // another preview (often another session's, sharing this folder) already has the port: say so plainly
  console.error(e.code === "EADDRINUSE" ? `preview: port ${port} is in use (another preview?). Set PORT to use another port.` : "preview: server error", e.code === "EADDRINUSE" ? "" : e);
  if (e.code === "EADDRINUSE") process.exit(1);
});
server.listen(port, () => console.log(`Turncoat preview on http://localhost:${port}/?user=t2_you&day=${TODAY_N}`));
