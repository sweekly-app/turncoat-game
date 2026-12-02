// Devvit Web server entry. Storage: Devvit Redis only; no outside servers.
import { context, createServer, getServerPort, reddit, redis } from "@devvit/web/server";
import {
  openWatchBoard,
  claimDailyPost, genOf, isoDay, isIsoDay, postById, postTitle, recordDailyPost, releaseDailyPost,
  type Platform, type PostRef, type Store,
} from "./game.ts";
import { GEN_CURRENT } from "../core/index.ts";
import type { CommentInfo } from "./store.ts";
import { handle, send } from "./routes.ts";

const store = redis as unknown as Store;
type T1 = `t1_${string}`;
type T3 = `t3_${string}`;

const notFound = (e: unknown) => /not.?found|404|doesn.?t exist|USER_DOESNT_EXIST/i.test(String((e as Error)?.message ?? e));

const platform: Platform = {
  async listComments(postId) {
    const out: CommentInfo[] = [];
    // the app account's id (its username is the app slug)
    const app = (await reddit.getAppUser().catch(() => undefined))?.id;
    const byApp = (c: { authorId?: string; authorName: string }) => (app ? c.authorId === app : c.authorName === context.appSlug);
    const add = (c: { id: string; score: number; body: string; removed: boolean; authorId?: string; authorName: string }) =>
      out.push({ id: c.id, score: c.score, body: c.body ?? "", removed: c.removed, byApp: byApp(c) });
    const top = await reddit.getComments({ postId: postId as T3, limit: 1000, pageSize: 100 }).all();
    for (const c of top) {
      add(c);
      // echoes are replies to the app's sticky watch-board comment
      if (byApp(c)) for (const r of await reddit.getComments({ postId: postId as T3, commentId: c.id, limit: 1000, pageSize: 100 }).all()) if (r.id !== c.id) add(r);
    }
    return out;
  },
  async submitComment(parentId, text) {
    const c = await reddit.submitComment({ id: parentId as T1 | T3, text, runAs: "APP" });
    return c.id;
  },
  async stickyComment(id) {
    const c = await reddit.getCommentById(id as T1);
    await c.distinguish(true);
  },
  async deleteComment(id) {
    try {
      const c = await reddit.getCommentById(id as T1);
      await c.delete();
    } catch (e) {
      if (!notFound(e)) throw e; // already gone counts as deleted
    }
  },
  async editComment(id, text) {
    const c = await reddit.getCommentById(id as T1);
    await c.edit({ text });
  },
  async userExists(username) {
    try {
      return (await reddit.getUserByUsername(username)) !== undefined;
    } catch (e) {
      return notFound(e) ? false : undefined;
    }
  },
  async commentRemoved(commentId) {
    try {
      const c = await reddit.getCommentById(commentId as T1);
      return c.removed || c.spam;
    } catch (e) {
      return notFound(e) ? true : undefined;
    }
  },
};

async function createDailyPost(): Promise<{ created: boolean; url?: string }> {
  const date = isoDay(Date.now());
  const n = await claimDailyPost(store, date);
  if (n === null) return { created: false };
  let post;
  try {
    post = await reddit.submitCustomPost({
      subredditName: context.subredditName!,
      title: postTitle(n, date, GEN_CURRENT),
      entry: "default",
      postData: { n, date, gen: GEN_CURRENT },
      textFallback: { text: `Turncoat #${n} by Sweekly Apps: today's vault is playable in the Reddit app and on reddit.com.` },
    });
  } catch (e) {
    await releaseDailyPost(store, date); // nothing was created: the date can be posted again
    throw e;
  }
  // the post exists: keep the claim (never a second vault for the date) and retry the record (M2)
  for (let i = 0; ; i++) {
    try { await recordDailyPost(store, { id: post.id, n, date, gen: GEN_CURRENT }); break; }
    catch (e) { if (i >= 2) { console.error(`turncoat DELETE BY HAND: daily post ${post.id} (#${n}, ${date}) was not recorded; remove the post from the app account`, e); throw e; } }
  }
  // the watch board carries the 3-line rules: open it with the post (best effort; the first echo opens it otherwise)
  try { await openWatchBoard({ store, platform, post: { id: post.id, n, date, gen: GEN_CURRENT }, now: Date.now() }, platform); }
  catch (e) { console.error("turncoat watch board", post.id, e); }
  return { created: true, url: post.url };
}

/** The post a request plays: its postData, else the post index. */
async function currentPost(): Promise<PostRef | null> {
  const id = context.postId;
  if (!id) return null;
  const d = context.postData as { n?: unknown; date?: unknown; gen?: unknown } | undefined;
  if (d && Number.isInteger(d.n) && (d.n as number) >= 1 && isIsoDay(d.date)) return { id, n: d.n as number, date: d.date, gen: genOf(d.gen) };
  return postById(store, id);
}

const server = createServer((req, res) => {
  // never let one request's failure become an unhandled rejection (that ends a Node server)
  (async () => {
    const handled = await handle(req, res, {
      store,
      platform,
      post: await currentPost().catch(() => null),
      userId: context.userId,
      username: () => reddit.getCurrentUsername(),
      createDailyPost,
    });
    if (!handled) send(res, 404, { type: "error", status: 404, message: "Not found" });
  })().catch((e) => {
    console.error("turncoat request failed", e);
    if (!res.headersSent) send(res, 500, { type: "error", status: 500, message: "Something went wrong" });
    else res.end();
  });
});

server.on("error", (err) => console.error("server error", err));
server.listen(getServerPort());
