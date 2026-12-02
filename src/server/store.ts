// The two seams the Turncoat server runs on, so the same logic runs on Devvit and in tests and the preview:
// a minimal Redis-like store, and the few Reddit calls the game makes.

/** The subset of Devvit Redis the server uses. Every claim is an atomic HSETNX. */
export interface Store {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, values: Record<string, string>): Promise<unknown>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hDel(key: string, fields: string[]): Promise<unknown>;
  hIncrBy(key: string, field: string, by: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

/** A comment on the post as the roster job sees it. */
export interface CommentInfo {
  readonly id: string;
  readonly score: number;
  readonly body: string;
  /** Removed by a moderator (still listed). */
  readonly removed?: boolean;
  /** Written by the app account (only those can carry a valid echo code). */
  readonly byApp?: boolean;
}

/** The Reddit calls the game makes. Comments are always written by the app account. */
export interface Platform {
  /** Every comment on the post, replies included. */
  listComments(postId: string): Promise<CommentInfo[]>;
  /** Posts a comment as the app account under a post (t3_) or a comment (t1_); returns its id. */
  submitComment(parentId: string, text: string): Promise<string>;
  /** Distinguishes and stickies one of the app's comments (needs the app to be a moderator). */
  stickyComment(commentId: string): Promise<void>;
  deleteComment(commentId: string): Promise<void>;
  /** Replaces the body of one of the app's comments (Devvit: Comment.edit({ text }), always as the app account). */
  editComment(commentId: string, text: string): Promise<void>;
  /** false when the account is deleted or suspended away; undefined when the lookup failed. */
  userExists(username: string): Promise<boolean | undefined>;
  /** true when a moderator removed the comment (or marked it spam); undefined when the lookup failed. */
  commentRemoved(commentId: string): Promise<boolean | undefined>;
}
