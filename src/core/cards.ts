// Calling cards: with "Post my echo" a player picks one of 8 emblems and one of 12 preset
// lines written by us. There is no free text, so there is nothing to moderate. Only the two ids are stored.
// The lines are playful and never hostile, never in the first person (the echo comment is the game speaking,
// legal.md item 2), and use no platform jargon. The client draws the emblem by id (glyph is the text fallback
// the echo comment uses) and shows the line in a speech bubble when that echo spots the player.

export type EmblemId = "ghost" | "fox" | "owl" | "cat" | "moon" | "key" | "lantern" | "star";
export type CardLineId =
  | "not-this-watch" | "lights-on" | "back-to-door" | "nice-try" | "never-blinks" | "tiptoe"
  | "too-slow" | "floorboard" | "spoken-for" | "peekaboo" | "gotcha" | "wrong-tile";

export interface Emblem {
  readonly id: EmblemId;
  readonly name: string;
  /** One emoji: the echo comment's text form of the emblem. */
  readonly glyph: string;
}
export interface CardLine {
  readonly id: CardLineId;
  readonly text: string;
}

/** A calling card as stored and sent: ids only. */
export interface CallingCard {
  readonly emblem: EmblemId;
  readonly line: CardLineId;
}

export const EMBLEMS: readonly Emblem[] = [
  { id: "ghost", name: "Ghost", glyph: "👻" },
  { id: "fox", name: "Fox", glyph: "🦊" },
  { id: "owl", name: "Owl", glyph: "🦉" },
  { id: "cat", name: "Cat", glyph: "🐈" },
  { id: "moon", name: "Moon", glyph: "🌙" },
  { id: "key", name: "Key", glyph: "🔑" },
  { id: "lantern", name: "Lantern", glyph: "🏮" },
  { id: "star", name: "Star", glyph: "⭐" },
];

export const CARD_LINES: readonly CardLine[] = [
  { id: "not-this-watch", text: "Not on this watch." },
  { id: "lights-on", text: "Lights on, thief." },
  { id: "back-to-door", text: "Back to the door!" },
  { id: "nice-try", text: "Nice try. Next time." },
  { id: "never-blinks", text: "This lantern never blinks." },
  { id: "tiptoe", text: "Caught mid-tiptoe." },
  { id: "too-slow", text: "Too slow, friend." },
  { id: "floorboard", text: "Heard that floorboard." },
  { id: "spoken-for", text: "This gem is spoken for." },
  { id: "peekaboo", text: "Peekaboo." },
  { id: "gotcha", text: "Gotcha!" },
  { id: "wrong-tile", text: "Wrong tile, right time." },
];

/** The card used when "Post my echo" is sent without one. */
export const DEFAULT_CARD: CallingCard = { emblem: "ghost", line: "not-this-watch" };

const EMBLEM_BY_ID = new Map(EMBLEMS.map((e) => [e.id as string, e]));
const LINE_BY_ID = new Map(CARD_LINES.map((l) => [l.id as string, l]));

export const emblemOf = (id: EmblemId): Emblem => EMBLEM_BY_ID.get(id)!;
export const cardLineOf = (id: CardLineId): CardLine => LINE_BY_ID.get(id)!;

/** A valid card (a fresh object holding only the two ids) from untrusted input, or null. */
export function parseCard(x: unknown): CallingCard | null {
  if (!x || typeof x !== "object") return null;
  const { emblem, line } = x as { emblem?: unknown; line?: unknown };
  if (typeof emblem !== "string" || typeof line !== "string") return null;
  if (!EMBLEM_BY_ID.has(emblem) || !LINE_BY_ID.has(line)) return null;
  return { emblem: emblem as EmblemId, line: line as CardLineId };
}

/** The card as one line of text: `🦊 Fox · "Gotcha!"`. */
export function cardText(c: CallingCard): string {
  const e = emblemOf(c.emblem);
  return `${e.glyph} ${e.name} · "${cardLineOf(c.line).text}"`;
}
