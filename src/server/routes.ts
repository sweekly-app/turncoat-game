// HTTP routing shared by the Devvit server and the local preview server.
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  getState, start, submit, postEcho, removeEcho, refreshRoster, onCommentDeleted, scheduledRefresh, postById,
  type Ctx, type Platform, type PostRef, type Store,
} from "./game.ts";

export type Env = {
  store: Store;
  platform?: Platform;
  /** The post this request plays (from the Devvit context); null for scheduler and trigger calls. */
  post: PostRef | null;
  userId: string | undefined;
  /** The current player's username, read only when they press "Post my echo". */
  username?: () => Promise<string | undefined>;
  now?: number;
  random?: () => Uint8Array;
  /** Creates today's post; Devvit and the preview only. */
  createDailyPost?: (reason: string) => Promise<{ created: boolean; url?: string }>;
};

export const MAX_BODY = 4096;

export async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("bad json"), { status: 400 });
  }
}

export function send(res: ServerResponse, status: number, body: unknown) {
  // Devvit requires an explicit Content-Length on every response.
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

const noPost = () => Object.assign(new Error("This post is not a Turncoat vault"), { status: 404 });

/** The post id named by a comment trigger body (CommentSubmit: comment.postId; CommentDelete: postId). */
function triggerPostId(body: unknown): string | null {
  const b = body as { postId?: unknown; comment?: { postId?: unknown } } | null;
  const id = b?.postId ?? b?.comment?.postId;
  return typeof id === "string" && id ? id : null;
}

/** The request's URL, never throwing: Node passes the raw request target, and one starting with "//" (or any other
 *  string the URL parser rejects) used to throw before the handler's try block. */
export function requestUrl(raw: string | undefined): URL {
  const target = (raw ?? "/").replace(/^\/{2,}/, "/");
  try { return new URL(target, "http://local"); } catch { return new URL("http://local/"); }
}

export async function handle(req: IncomingMessage, res: ServerResponse, env: Env): Promise<boolean> {
  const url = requestUrl(req.url);
  const path = url.pathname;
  const now = env.now ?? Date.now();
  const ctx = (): Ctx => {
    if (!env.post) throw noPost();
    return { store: env.store, platform: env.platform, post: env.post, uid: env.userId, now, random: env.random };
  };
  try {
    if (req.method === "GET" && path === "/api/state") {
      send(res, 200, await getState(ctx()));
      return true;
    }
    if (req.method === "POST" && path.startsWith("/api/")) {
      const body = await readJson(req);
      switch (path) {
        case "/api/start": send(res, 200, await start(ctx())); return true;
        case "/api/submit": {
          const r = await submit(ctx(), body);
          send(res, !r.ok && (r.reason === "bad-request" || r.reason === "too-long") ? 400 : 200, r);
          return true;
        }
        case "/api/echo": {
          const c = ctx();
          const r = await postEcho(c, c.uid && env.username ? await env.username() : undefined, body);
          send(res, !r.ok && r.reason === "bad-card" ? 400 : 200, r);
          return true;
        }
        case "/api/echo/remove": send(res, 200, await removeEcho(ctx())); return true;
      }
      return false;
    }
    if (req.method === "POST" && path.startsWith("/internal/")) {
      const body = await readJson(req);
      switch (path) {
        case "/internal/scheduler/roster-refresh":
          send(res, 200, { ...(await scheduledRefresh(env.store, env.platform, now)) });
          return true;
        case "/internal/triggers/on-comment-submit":
        case "/internal/triggers/on-comment-delete": {
          const pid = triggerPostId(body);
          const post = pid ? await postById(env.store, pid) : null;
          if (post) {
            const c = { store: env.store, platform: env.platform, post, now };
            const commentId = (body as { commentId?: unknown }).commentId;
            if (path.endsWith("delete") && typeof commentId === "string") await onCommentDeleted(c, commentId);
            else await refreshRoster(c);
          }
          send(res, 200, {});
          return true;
        }
      }
      if (!env.createDailyPost) return false;
      switch (path) {
        case "/internal/scheduler/daily-post": await env.createDailyPost("scheduler"); send(res, 200, {}); return true;
        case "/internal/triggers/on-app-install": await env.createDailyPost("install"); send(res, 200, {}); return true;
        case "/internal/menu/post-today": {
          const r = await env.createDailyPost("menu");
          send(res, 200, r.created && r.url
            ? { showToast: { text: "Today's Turncoat vault is posted", appearance: "success" }, navigateTo: r.url }
            : { showToast: "Today's Turncoat vault is already posted" });
          return true;
        }
      }
    }
    return false;
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    if (status === 500) console.error("turncoat error", e);
    send(res, status, { type: "error", status, message: status === 500 ? "Something went wrong" : (e as Error).message });
    return true;
  }
}
