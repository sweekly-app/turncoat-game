// Stand-in for the Reddit comment and user APIs (tests and the local preview only; never deployed).
import type { CommentInfo, Platform } from "../src/server/store.ts";

export interface FakeComment {
  id: string;
  postId: string;
  parentId: string;
  body: string;
  score: number;
  removed: boolean;
  byApp: boolean;
  stickied: boolean;
}

export class FakePlatform implements Platform {
  comments = new Map<string, FakeComment>();
  /** Usernames whose accounts are deleted (userExists -> false). */
  deleted = new Set<string>();
  /** Usernames whose lookup fails (userExists -> undefined). */
  failing = new Set<string>();
  /** When true, stickyComment throws (the app is not a moderator). */
  noSticky = false;
  calls = { submit: 0, delete: 0, list: 0, lookups: 0, edit: 0 };
  /** Every edit, in order: [comment id, new body]. */
  edits: [string, string][] = [];
  private seq = 0;

  /** A comment by someone other than the app (votes, chatter, a fake code). */
  addUserComment(postId: string, body: string, score: number): string {
    const id = `t1_u${++this.seq}`;
    this.comments.set(id, { id, postId, parentId: postId, body, score, removed: false, byApp: false, stickied: false });
    return id;
  }
  setScore(id: string, score: number) { const c = this.comments.get(id); if (c) c.score = score; }
  byBody(re: RegExp): FakeComment[] { return [...this.comments.values()].filter((c) => re.test(c.body)); }

  async listComments(postId: string): Promise<CommentInfo[]> {
    this.calls.list++;
    return [...this.comments.values()].filter((c) => c.postId === postId)
      .map((c) => ({ id: c.id, score: c.score, body: c.body, removed: c.removed, byApp: c.byApp }));
  }
  async submitComment(parentId: string, text: string): Promise<string> {
    this.calls.submit++;
    const parent = this.comments.get(parentId);
    if (parentId.startsWith("t1_") && !parent) throw new Error("parent comment not found");
    const postId = parent ? parent.postId : parentId;
    const id = `t1_a${++this.seq}`;
    // a new comment starts at 1 point, like on Reddit
    this.comments.set(id, { id, postId, parentId, body: text, score: 1, removed: false, byApp: true, stickied: false });
    return id;
  }
  async stickyComment(id: string): Promise<void> {
    if (this.noSticky) throw new Error("not a moderator");
    const c = this.comments.get(id);
    if (c) c.stickied = true;
  }
  async deleteComment(id: string): Promise<void> {
    this.calls.delete++;
    this.comments.delete(id);
  }
  async editComment(id: string, text: string): Promise<void> {
    this.calls.edit++;
    const c = this.comments.get(id);
    if (!c) throw new Error("comment not found");
    if (!c.byApp) throw new Error("only the app's own comments can be edited");
    c.body = text;
    this.edits.push([id, text]);
  }
  async userExists(username: string): Promise<boolean | undefined> {
    this.calls.lookups++;
    if (this.failing.has(username)) return undefined;
    return !this.deleted.has(username);
  }
  async commentRemoved(commentId: string): Promise<boolean | undefined> {
    this.calls.lookups++;
    const c = this.comments.get(commentId);
    return c ? c.removed : true;
  }
}
