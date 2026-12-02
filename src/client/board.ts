// The vault drawn as an architect's floor plan (art.md): poché walls with depth, keyhole silhouettes and one warm
// light language (design-critique §1): only the tiles lit after your next step are drawn (a lamp wash, a 45° hatch
// and a 2 px edge), and a radial glow sits on each lantern so the beam visibly comes from the lamp. One SVG per
// board; 48 user units per tile whatever the pixel size. Pure drawing, no game state.
//
// Drawing order, bottom to top (critique §2): floor (vignette, tiles, walls), beam (glows, wash, hatch, edge), gem
// (with a floor halo), door, route, guards, ghosts, player, move marks, pills and tags, effects. The gem is never
// covered by light or a mark.
import type { Vault } from "../core/types.ts";
import type { EmblemId } from "../core/cards.ts";

export const T = 48;
/** Door pills keep this far (user units) inside the board's frame. */
const PILL_INSET = 5;
const NS = "http://www.w3.org/2000/svg";
const xOf = (i: number) => (i % 7) * T;
const yOf = (i: number) => Math.floor(i / 7) * T;
const cx = (i: number) => xOf(i) + T / 2;
const cy = (i: number) => yOf(i) + T / 2;

export type FigureKind = "echo" | "night" | "player" | "ghost" | "you";
export interface FigureOpts {
  seat?: number;
  captain?: boolean;
  gem?: boolean;
  /** 0 Up, 1 Right, 2 Down, 3 Left, -1 none. */
  face?: number;
  letters?: boolean;
  /** Two-faced Thursday: a second lamp on the guard's back (its light also falls behind it). */
  back?: boolean;
}

const HEADS = [
  '<circle cx="24" cy="16" r="9"/>',
  '<rect x="15" y="7" width="18" height="18" rx="2"/>',
  '<path d="M24 5l11 11-11 11-11-11z"/>',
];
export const LETTERS = ["A", "B", "C", "D"];
const BODY = '<path d="M18 26h12l4 14H14z"/>';
/** The lantern's centre (tile units) for each facing: held out in front of the guard, on the side it faces, so the
 *  light visibly leaves the lantern the way the guard looks (before, an up or down guard held it at its right side). */
const LAMP_AT: readonly (readonly [number, number])[] = [[24, 2.5], [39.5, 24], [24, 44.5], [8.5, 24]];

/** The lantern's centre in tile units, for the glow. */
function lampCentre(face: number): [number, number] {
  const [x, y] = LAMP_AT[face < 0 ? 1 : face];
  return [x, y];
}

/** A keyhole silhouette in tile-local units (0..48); a guard holds its lantern on the side it faces. */
export function figure(kind: FigureKind, o: FigureOpts = {}): string {
  const seat = o.seat ?? 0;
  const head = HEADS[seat % 3];
  const lantern = (f: number, big: boolean, cls = "lamp") => {
    const [w, h] = big ? [8, 10] : [6, 8];
    const [x, y] = LAMP_AT[f < 0 ? 1 : f];
    return `<rect class="${cls}" x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="2"/>`;
  };
  if (kind === "player") return `<g class="f-player">${BODY}${HEADS[0]}</g>` + (o.gem ? '<path class="gem-in" d="M24 29l5 5-5 5-5-5z"/>' : "");
  if (kind === "ghost") return `<g class="f-ghost">${BODY}${HEADS[0]}</g>`;
  if (kind === "you") return `<g class="f-you">${BODY}${HEADS[0]}</g>${lantern(o.face ?? 1, false)}`;
  const f = o.face ?? 1;
  const cls = kind === "echo" ? "f-echo" : "f-night";
  const cap = o.captain ? `<g class="f-cap">${seat % 3 === 0 ? '<circle cx="24" cy="16" r="12.5"/>' : seat % 3 === 1 ? '<rect x="11.5" y="3.5" width="25" height="25" rx="3"/>' : '<path d="M24 0.5l15.5 15.5-15.5 15.5-15.5-15.5z"/>'}</g>` : "";
  const brim = kind === "night" ? '<path class="brim" d="M13 26h22"/>' : "";
  const letter = o.letters === false ? "" : `<text class="f-letter" x="24" y="21">${LETTERS[seat % LETTERS.length]}</text>`;
  // Two-faced Thursday: a second, smaller lantern on its back (its light also falls behind it)
  const back = o.back && f >= 0 ? lantern((f + 2) % 4, false, "lamp lamp-back") : "";
  return `${cap}<g class="${cls}">${BODY}${head}</g>${brim}${letter}${back}${lantern(f, !!o.captain)}`;
}

/** The small shape + letter used by legend chips (16×24 px: the view box is cropped to the figure). */
export function chipIcon(kind: "echo" | "night" | "ghost", seat: number): string {
  const cls = kind === "echo" ? "f-echo" : kind === "night" ? "f-night" : "f-ghost";
  const letter = kind === "ghost" ? "" : `<text class="f-letter" x="24" y="21">${LETTERS[seat % LETTERS.length]}</text>`;
  return `<svg viewBox="10 1 28 42" aria-hidden="true"><g class="${cls}">${BODY}${HEADS[kind === "ghost" ? 0 : seat % 3]}</g>${letter}</svg>`;
}
export const CAPTAIN_BADGE = '<svg class="badge" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 21.5 7v10L12 22.5 2.5 17V7z" fill="#D9A441" stroke="#6E4A0E" stroke-width="1.5"/><path d="M9.5 7.5a2.5 2.5 0 0 1 5 0" fill="none" stroke="#13203A" stroke-width="1.5"/><rect x="8" y="8" width="8" height="9" rx="2" fill="#13203A"/><path d="M12 10.2c1.3 1.3 1.6 2.4.9 3.4-.5.6-1.3.6-1.8 0-.7-1-.4-2.1.9-3.4z" fill="#F2B544"/></svg>';

/** The 8 calling-card emblems as our own line drawings (24×24, currentColor; no emoji in the UI, art.md). */
const EMBLEM_PATHS: Record<EmblemId, string> = {
  ghost: '<path d="M6 20.5V11a6 6 0 0 1 12 0v9.5l-2-1.6-2 1.6-2-1.6-2 1.6-2-1.6z"/>',
  fox: '<path d="M4 4l4.5 4h7L20 4v7.5L12 20l-8-8.5z"/><path d="M9.5 15.5 12 18l2.5-2.5"/>',
  owl: '<path d="M6 4l3 2.5h6L18 4v10a6 6 0 0 1-12 0z"/><path d="M10.5 11.5 12 13.5l1.5-2M9 16.5c1 1.2 2 1.8 3 1.8s2-.6 3-1.8"/><path d="M10 20v2M14 20v2"/>',
  cat: '<path d="M8 3.5l1.5 2.5h3L14 3.5V8a3 3 0 0 1-6 0z"/><path d="M8.6 10.5C6.8 12.5 6 15.5 6 20.5h9c0-4-.6-7.5-2.6-10"/><path d="M15 20.5c3.5 0 4.5-2.5 3.5-5.5"/>',
  moon: '<path d="M15.5 3.5a8.5 8.5 0 1 0 5 14.5A7 7 0 0 1 15.5 3.5z"/>',
  key: '<circle cx="8" cy="8" r="4.5"/><path d="M11.2 11.2 20 20M16 16l2.5-2.5M18.5 18.5l2-2"/>',
  lantern: '<path d="M9 6a3 3 0 0 1 6 0"/><rect x="7" y="6" width="10" height="13" rx="2.5"/><path d="M12 9.5c1.6 1.6 2 3 1.1 4.2-.6.7-1.6.7-2.2 0-.9-1.2-.5-2.6 1.1-4.2z"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
};
export function emblemSvg(id: EmblemId, cls = "emb"): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${EMBLEM_PATHS[id] ?? EMBLEM_PATHS.ghost}</svg>`;
}

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
};
/** Restarts a one-shot CSS animation class on an element. */
function retrigger(e: Element | null | undefined, cls: string) {
  if (!e) return;
  e.classList.remove(cls);
  void (e as SVGGraphicsElement).getBoundingClientRect();
  e.classList.add(cls);
}

/** Outline segments around a set of cells (the 2 px edge of a lit region). */
function regionEdge(cells: readonly number[]): string {
  const set = new Set(cells);
  let d = "";
  for (const c of set) {
    const x = xOf(c), y = yOf(c), cx0 = c % 7, cy0 = Math.floor(c / 7);
    if (cy0 === 0 || !set.has(c - 7)) d += `M${x} ${y}h${T}`;
    if (cy0 === 6 || !set.has(c + 7)) d += `M${x} ${y + T}h${T}`;
    if (cx0 === 0 || !set.has(c - 1)) d += `M${x} ${y}v${T}`;
    if (cx0 === 6 || !set.has(c + 1)) d += `M${x + T} ${y}v${T}`;
  }
  return d;
}

export interface WalkerDraw {
  seat: number;
  kind: "echo" | "night";
  cell: number;
  face: number;
  /** On the door, not yet entered: drawn as an "in N" pill at the door, not as a figure. */
  hooded: boolean;
  captain: boolean;
  /** Ticks until a hooded walker steps in (shown on its pill). */
  enterIn?: number;
  /** Draw its lantern glow (off on a Flicker dark tick and while hooded). */
  glow?: boolean;
  /** Two-faced Thursday: a lamp on its back too. */
  back?: boolean;
}

/** `hint`: the stuck-player help (a safe way out): a still gold disc with a dark arrow. */
export interface MarkOpt { to: number; safe: boolean; wait: boolean; hint?: boolean; /** safe now, no way out after (round 7) */ dead?: boolean; /** safe, but the escape ends past the echo limit (round 10) */ slow?: boolean }

export class Board {
  readonly svg: SVGSVGElement;
  private L: Record<string, SVGGElement> = {};
  private walkerEls = new Map<string, SVGGElement>();
  private glowEls = new Map<string, SVGCircleElement>();
  private vault: Vault | null = null;
  private routeTimer = 0;
  letters = true;

  readonly id: string;
  constructor(host: HTMLElement, id: string) {
    this.id = id;
    this.svg = el("svg", { viewBox: `-2 -2 ${7 * T + 4} ${7 * T + 4}`, class: "board-svg", "aria-hidden": "true", focusable: "false" });
    const p = id;
    this.svg.innerHTML = `<defs>
      <radialGradient id="${p}-vig" cx="50%" cy="45%" r="75%"><stop offset="0" class="vig0"/><stop offset="1" class="vig1"/></radialGradient>
      <radialGradient id="${p}-glow"><stop offset="0" stop-color="#F2B544" stop-opacity=".55"/><stop offset="1" stop-color="#F2B544" stop-opacity="0"/></radialGradient>
      <pattern id="${p}-wall" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="p-wall"/><line x1="0" y1="0" x2="0" y2="6" class="p-wall-line"/></pattern>
      <pattern id="${p}-lit" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="p-lit-line"/></pattern>
      <clipPath id="${p}-gclip"></clipPath>
      <marker id="${p}-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" class="arrowhead"/></marker>
    </defs>`;
    for (const name of ["floor", "glow1", "glow", "beam", "gem", "door", "route", "marks", "walkers", "ghosts", "player", "pills", "tags", "fx"]) {
      this.L[name] = el("g", { class: `l-${name}` }, this.svg);
    }
    // the guards' glows stay inside the drawn light, so a safe tile never looks lit
    this.L.glow.setAttribute("clip-path", `url(#${p}-gclip)`);
    host.appendChild(this.svg);
  }
  private lightCells: readonly number[] = [];
  private updateClip() {
    const cells = new Set(this.lightCells);
    const clip = this.svg.querySelector(`#${this.id}-gclip`);
    if (clip) clip.innerHTML = [...cells].map((c) => `<rect x="${xOf(c)}" y="${yOf(c)}" width="${T}" height="${T}"/>`).join("");
  }

  setVault(v: Vault, gemTaken = false) {
    this.vault = v;
    const g = this.L.floor;
    g.innerHTML = "";
    this.svg.classList.remove("escaped");
    el("rect", { x: 0, y: 0, width: 7 * T, height: 7 * T, class: "floor", fill: `url(#${this.id}-vig)` }, g);
    let depth = "", hi = "", edge = "";
    for (let i = 0; i < 49; i++) {
      const x = i % 7, y = Math.floor(i / 7);
      if (v.walls[i]) {
        el("rect", { x: xOf(i), y: yOf(i), width: T, height: T, fill: `url(#${this.id}-wall)`, class: "wall" }, g);
        // depth: a 4 px band on the south edge where floor lies below, a 1 px highlight where floor lies above
        if (y < 6 && !v.walls[i + 7]) depth += `M${xOf(i)} ${yOf(i) + T - 4}h${T}v4h${-T}z`;
        if (y > 0 && !v.walls[i - 7]) hi += `M${xOf(i)} ${yOf(i) + 0.5}h${T}`;
        if (y > 0 && !v.walls[i - 7]) edge += `M${xOf(i)} ${yOf(i)}h${T}`;
        if (y < 6 && !v.walls[i + 7]) edge += `M${xOf(i)} ${yOf(i) + T}h${T}`;
        if (x > 0 && !v.walls[i - 1]) edge += `M${xOf(i)} ${yOf(i)}v${T}`;
        if (x < 6 && !v.walls[i + 1]) edge += `M${xOf(i) + T} ${yOf(i)}v${T}`;
      } else el("rect", { x: xOf(i) + 0.5, y: yOf(i) + 0.5, width: T - 1, height: T - 1, class: i === v.door ? "door-floor" : "tile" }, g);
    }
    el("path", { d: depth, class: "wall-depth" }, g);
    el("path", { d: hi, class: "wall-hi" }, g);
    el("path", { d: edge, class: "wall-edge" }, g);
    el("rect", { x: -1, y: -1, width: 7 * T + 2, height: 7 * T + 2, rx: 6, class: "frame" }, g);
    // the door: an arch opening inward; it swings open (scaleX from its hinge) on the escape
    const inward = v.threshold - v.door;
    const rot = inward === -7 ? 0 : inward === 1 ? 90 : inward === 7 ? 180 : 270;
    this.L.door.innerHTML = `<g transform="translate(${xOf(v.door)} ${yOf(v.door)}) rotate(${rot} 24 24)"><path d="M9 48V24a15 15 0 0 1 30 0V48" class="door-arch" id="${this.id}-door"/></g>`;
    // the gem, with a 2 px floor halo so light and hatch never run into it, and its per-tick sparkle
    this.L.gem.innerHTML = `<g id="${this.id}-gem" class="gem" transform="translate(${xOf(v.gem) + 8} ${yOf(v.gem) + 8})"><g class="gem-body">` +
      '<path d="M10 4h12l6 6v12l-6 6H10l-6-6V10z" class="gem-halo"/>' +
      '<path d="M10 4h12l6 6v12l-6 6H10l-6-6V10z" fill="#D9A441" stroke="#6E4A0E" stroke-width="1.5"/><path d="M11 11h10v10H11z" fill="#F0CF7A"/><path d="M10 4l1 7M22 4l-1 7M28 22l-7-1M4 22l7-1M4 10l7 1M28 10l-7 1M10 28l1-7M22 28l-1-7" stroke="#6E4A0E" stroke-width="1.25"/><path d="M13 13h3l-3 3z" fill="#FFF6DD"/></g>' +
      '<path class="sparkle" d="M27 0.5l1.3 3.2 3.2 1.3-3.2 1.3-1.3 3.2-1.3-3.2-3.2-1.3 3.2-1.3z"/></g>';
    this.gemTaken = false;
    this.setGemTaken(gemTaken);
    this.walkerEls.forEach((e) => e.remove());
    this.walkerEls.clear();
    this.glowEls.forEach((e) => e.remove());
    this.glowEls.clear();
    this.L.pills.innerHTML = "";
  }

  private gemTaken = false;
  /** Gem taken: with `animate`, it scales 1 → 1.2 → 0 into the player (220 ms) and the door arch turns brass. */
  setGemTaken(taken: boolean, animate = false) {
    const gem = this.svg.querySelector(`#${this.id}-gem`);
    if (!taken) gem?.classList.remove("pickup");
    else if (animate && !this.gemTaken) retrigger(gem, "pickup");
    gem?.classList.toggle("taken", taken);
    this.svg.querySelector(`#${this.id}-door`)?.classList.toggle("open", taken);
    this.gemTaken = taken;
  }
  /** One 4-point star at the gem's top right, scale 0 → 1 → 0 in 280 ms (called once per tick). */
  sparkle() {
    if (this.gemTaken) return;
    retrigger(this.svg.querySelector(`#${this.id}-gem .sparkle`), "on");
  }

  /** Flicker Friday: the lanterns go dark after your next step. The drawn light dims (wash at 35 %, the hatch kept,
   *  so a guard's own tile still reads as lit) and the lanterns on the figures go out. */
  setDarkNext(on: boolean) { this.svg.classList.toggle("dark-next", on); }

  /** The light: only the tiles lit after your next step (the replay board passes the echo's light at its tick). */
  drawLight(cells: readonly number[]) {
    this.lightCells = cells;
    this.updateClip();
    this.L.beam.innerHTML = cells.length
      ? cells.map((c) => `<rect x="${xOf(c)}" y="${yOf(c)}" width="${T}" height="${T}" class="beam"/>`).join("") +
        cells.map((c) => `<rect x="${xOf(c)}" y="${yOf(c)}" width="${T}" height="${T}" fill="url(#${this.id}-lit)"/>`).join("") +
        `<path d="${regionEdge(cells)}" class="lit-edge"/>`
      : "";
  }

  /** Walkers: a figure per guard on the board (two on one tile are drawn side by side at 70 %), an "in N" pill at
   *  the door's top edge for each guard not yet entered, and a radial glow on each lit lantern. */
  drawWalkers(ws: readonly WalkerDraw[], opts: { instant?: boolean } = {}) {
    const byCell = new Map<number, WalkerDraw[]>();
    for (const w of ws) if (!w.hooded) byCell.set(w.cell, [...(byCell.get(w.cell) ?? []), w]);
    const keep = new Set<string>();
    const place = (e: SVGGraphicsElement, tf: string, isNew: boolean) => {
      if (opts.instant || isNew) {
        e.style.transition = "none";
        e.style.transform = tf;
        void e.getBoundingClientRect();
        e.style.transition = "";
      } else e.style.transform = tf;
    };
    for (const w of ws) {
      if (w.hooded) continue;
      const key = `w${w.seat}`;
      keep.add(key);
      let g = this.walkerEls.get(key);
      const isNew = !g;
      if (!g) {
        g = el("g", { class: "walker" }, this.L.walkers);
        this.walkerEls.set(key, g);
      }
      const stack = byCell.get(w.cell)!;
      const n = stack.length, idx = stack.indexOf(w);
      const scale = n > 2 ? 0.6 : n > 1 ? 0.7 : 1;
      const off = n > 1 ? (idx - (n - 1) / 2) * (n > 2 ? 15 : 22) : 0;
      const fig = figure(w.kind, { seat: w.seat, captain: w.captain, face: w.face, letters: this.letters, back: w.back });
      g.innerHTML = scale === 1 ? fig : `<g transform="translate(24 26) scale(${scale}) translate(-24 -24)">${fig}</g>`;
      g.setAttribute("data-seat", String(w.seat));
      place(g, `translate(${xOf(w.cell) + off}px, ${yOf(w.cell)}px)`, isNew);
      // the glow sits on the lantern, under the light and the figures
      let glow = this.glowEls.get(key);
      const gNew = !glow;
      if (!glow) {
        glow = el("circle", { r: T * 1.5, cx: 0, cy: 0, class: "glow", fill: `url(#${this.id}-glow)` }, this.L.glow);
        this.glowEls.set(key, glow);
      }
      const [lx, ly] = lampCentre(w.face);
      const gx = xOf(w.cell) + off + (lx - 24) * scale + 24, gy = yOf(w.cell) + (ly - 24) * scale + 26 - (scale === 1 ? 2 : 0);
      glow.classList.toggle("off", w.glow === false);
      place(glow, `translate(${gx}px, ${gy}px)`, gNew);
    }
    for (const [key, g] of this.walkerEls) if (!keep.has(key)) { g.remove(); this.walkerEls.delete(key); }
    for (const [key, g] of this.glowEls) if (key.startsWith("w") && !keep.has(key)) { g.remove(); this.glowEls.delete(key); }
    // guards waiting at the door: one pill each at the door's top edge, always with the guard's letter ("A in 3")
    const v = this.vault;
    const waiting = ws.filter((w) => w.hooded && w.enterIn !== undefined);
    if (!v || !waiting.length) { this.L.pills.innerHTML = ""; return; }
    const texts = waiting.map((w) => `${LETTERS[w.seat % LETTERS.length]} in ${w.enterIn}`);
    const dc = v.door % 7, dr = Math.floor(v.door / 7);
    if ((dc === 0 || dc === 6) && dr > 0 && dr < 6) {
      // a side door (Two-faced Thursday): the pill sat on the door's top edge and touched the option ring on the door
      // tile (round 10); compact pills stacked inside the wall tile above the door, clear of every ring
      const w = T - 4, x = xOf(v.door) + 2;
      this.L.pills.innerHTML = texts.map((t, k) => {
        const y = yOf(v.door) - 22 - 22 * k;
        return `<rect x="${x}" y="${y}" width="${w}" height="20" rx="10" class="pill"/><text x="${x + w / 2}" y="${y + 10.5}" class="pill-text pill-side">${t}</text>`;
      }).join("");
      return;
    }
    const widths = texts.map((t) => 8.6 * t.length + 14);
    const total = widths.reduce((a, b) => a + b, 0) + 4 * (texts.length - 1);
    // clamped inside the board's frame (round 3: a pill at a right-edge door ran off the board)
    let x = Math.max(PILL_INSET, Math.min(7 * T - PILL_INSET - total, cx(v.door) - total / 2));
    const y = yOf(v.door) - 12;
    this.L.pills.innerHTML = texts.map((t, k) => {
      const s = `<rect x="${x}" y="${y}" width="${widths[k]}" height="20" rx="10" class="pill"/><text x="${x + widths[k] / 2}" y="${y + 10.5}" class="pill-text">${t}</text>`;
      x += widths[k] + 4;
      return s;
    }).join("");
  }

  /** A lone lantern glow (the replay's echo, the error screen), keyed apart from the walkers. */
  glowAt(key: string, cell: number | null, face = 1, instant = false) {
    let g = this.glowEls.get(key);
    if (cell === null) { g?.remove(); this.glowEls.delete(key); return; }
    if (!g) { g = el("circle", { r: T * 1.5, cx: 0, cy: 0, class: "glow", fill: `url(#${this.id}-glow)` }, this.L.glow1); this.glowEls.set(key, g); instant = true; }
    const [lx, ly] = lampCentre(face);
    if (instant) g.style.transition = "none";
    g.style.transform = `translate(${xOf(cell) + lx}px, ${yOf(cell) + ly}px)`;
    if (instant) { void g.getBoundingClientRect(); g.style.transition = ""; }
  }

  private playerEl: SVGGElement | null = null;
  drawPlayer(cell: number | null, gem: boolean, instant = false) {
    if (cell === null) { this.playerEl?.remove(); this.playerEl = null; return; }
    if (!this.playerEl) {
      this.playerEl = el("g", { class: "player" }, this.L.player);
      instant = true;
    }
    const g = this.playerEl;
    g.classList.remove("out");
    g.innerHTML = figure("player", { gem });
    if (instant) g.style.transition = "none";
    g.style.transform = `translate(${xOf(cell)}px, ${yOf(cell)}px)`;
    if (instant) { void g.getBoundingClientRect(); g.style.transition = ""; }
  }

  /** Move marks (critique §2): on each neighbour you can step to, a 30 px ring with a chevron pointing the way
   *  (safe) or a 28 px ✕ on a floor disc (seen); on your own tile a ring around you (Wait is safe) or a ✕ (seen).
   *  Shape, not colour, carries safe vs seen. */
  drawMarkers(from: number | null, opts: readonly MarkOpt[] | null) {
    if (!opts || from === null) { this.L.marks.innerHTML = ""; return; }
    let s = "";
    const x = (c: number, k: number) => `<path d="M${-k} ${-k}L${k} ${k}M${k} ${-k}L${-k} ${k}" class="mk-x-halo"/><path d="M${-k} ${-k}L${k} ${k}M${k} ${-k}L${-k} ${k}" class="mk-x"/>`;
    for (const o of opts) {
      if (o.to < 0) continue;
      const tf = `translate(${cx(o.to)} ${cy(o.to)})`;
      const hc = (o.hint ? " mk-hint" : "") + (o.slow && o.safe ? " mk-slow" : "");
      // a slow step: a second, outer ring (shape, not colour, carries it)
      const outer = o.slow && o.safe ? `<circle r="${o.wait ? 25 : 19}" class="mk-ring mk-outer"/>` : "";
      // a dead end: a dashed ring with a bar across it (a "no through road" sign), no chevron
      if (o.safe && o.dead) {
        s += `<g transform="${tf}" class="mk mk-dead${o.wait ? " mk-wait" : ""}"><circle r="${o.wait ? 21 : 15}" class="mk-ring-halo"/><circle r="${o.wait ? 21 : 15}" class="mk-ring"/>${o.wait ? "" : `<path d="M-7 0H7" class="mk-bar"/>`}</g>`;
        continue;
      }
      if (o.wait) {
        s += o.safe
          ? `<g transform="${tf}" class="mk mk-wait${hc}"><circle r="21" class="mk-ring-halo"/><circle r="21" class="mk-ring"/>${outer}</g>`
          // round 9: on your own tile the ✕ hid the pawn; a small corner badge instead
          : `<g transform="${tf} translate(14 -14)" class="mk mk-bad"><circle r="9" class="mk-disc"/>${x(o.to, 5)}</g>`;
        continue;
      }
      if (o.safe) {
        const dx = (o.to % 7) - (from % 7), dy = Math.floor(o.to / 7) - Math.floor(from / 7);
        const rot = dy < 0 ? 0 : dx > 0 ? 90 : dy > 0 ? 180 : 270;
        s += `<g transform="${tf}" class="mk mk-go${hc}"><circle r="15" class="mk-ring-halo"/><circle r="15" class="mk-ring"/>${outer}<path d="M-6 3L0 -3L6 3" class="mk-chev" transform="rotate(${rot})"/></g>`;
      } else {
        s += `<g transform="${tf}" class="mk mk-bad"><circle r="17" class="mk-disc"/>${x(o.to, 11)}</g>`;
      }
    }
    this.L.marks.innerHTML = s;
  }

  /** Ghost thieves (dotted outlines) keyed by id. */
  private ghostEls = new Map<string, SVGGElement>();
  drawGhost(id: string, cell: number | null, kind: "ghost" | "you" = "ghost", face = 1, instant = false) {
    let g = this.ghostEls.get(id);
    if (cell === null) { g?.remove(); this.ghostEls.delete(id); return; }
    if (!g) { g = el("g", { class: `ghost ${kind}` }, this.L.ghosts); this.ghostEls.set(id, g); instant = true; }
    g.innerHTML = figure(kind, { face });
    if (instant) g.style.transition = "none";
    g.style.transform = `translate(${xOf(cell)}px, ${yOf(cell)}px)`;
    if (instant) { void g.getBoundingClientRect(); g.style.transition = ""; }
  }
  fadeGhost(id: string) { this.ghostEls.get(id)?.classList.add("caught"); }
  clearGhosts() { this.ghostEls.forEach((g) => g.remove()); this.ghostEls.clear(); }

  /** Spotted: the beam that saw you flashes (fill to .9 for 80 ms, back over 160 ms), its outline stays strong,
   *  the ✕ is drawn in two strokes over you and the board nudges 2 px. */
  spot(cell: number, beam: readonly number[]) {
    const k = 14, x = cx(cell), y = cy(cell);
    this.L.fx.innerHTML =
      beam.map((c) => (c === cell ? "" : `<rect x="${xOf(c)}" y="${yOf(c)}" width="${T}" height="${T}" class="beam-flash"/>`)).join("") +
      (beam.length ? `<path d="${regionEdge(beam)}" class="beam-edge"/>` : "") +
      `<path d="M${x - k} ${y - k}L${x + k} ${y + k}" class="spot-x halo s1"/><path d="M${x + k} ${y - k}L${x - k} ${y + k}" class="spot-x halo s2"/>` +
      `<path d="M${x - k} ${y - k}L${x + k} ${y + k}" class="spot-x s1"/><path d="M${x + k} ${y - k}L${x - k} ${y + k}" class="spot-x s2"/>`;
    retrigger(this.svg, "nudge");
  }
  /** A ✕ that stays (replay catches): 24 units (18 px on the 36 px mini board), numbered in a corner badge. */
  mark(cell: number, n?: number) {
    const k = 12, x = cx(cell), y = cy(cell), bx = xOf(cell) + T - 11, by = yOf(cell) + 11;
    this.L.fx.insertAdjacentHTML("beforeend", `<path d="M${x - k} ${y - k}L${x + k} ${y + k}M${x + k} ${y - k}L${x - k} ${y + k}" class="spot-x halo small"/><path d="M${x - k} ${y - k}L${x + k} ${y + k}M${x + k} ${y - k}L${x - k} ${y + k}" class="spot-x small"/>` +
      (n ? `<circle cx="${bx}" cy="${by}" r="11.5" class="fx-badge"/><text x="${bx}" y="${by}" class="fx-num">${n}</text>` : ""));
  }
  clearFx() { this.L.fx.innerHTML = ""; this.svg.classList.remove("nudge", "shake"); }

  /** A walker's whole loop as a polyline with arrowheads, shown for `ms` (0 = until cleared), with optional tick
   *  numbers in small circles in the tiles' top-right corners. */
  showRoute(cells: readonly number[], ms = 2000, labels: readonly { cell: number; text: string }[] = []) {
    clearTimeout(this.routeTimer);
    const pts = cells.map((c) => `${cx(c)},${cy(c)}`).join(" ");
    const tags = labels.map((l) => {
      const x = xOf(l.cell) + T - 11, y = yOf(l.cell) + 11;
      return `<circle cx="${x}" cy="${y}" r="9" class="route-tag"/><text x="${x}" y="${y}" class="route-num">${l.text}</text>`;
    }).join("");
    this.L.route.innerHTML = `<polyline points="${pts}" class="route" marker-mid="url(#${this.id}-arrow)" marker-end="url(#${this.id}-arrow)"/>`;
    this.L.tags.innerHTML = tags;
    if (ms > 0) this.routeTimer = window.setTimeout(() => this.clearRoute(), ms);
  }
  clearRoute() { clearTimeout(this.routeTimer); this.L.route.innerHTML = ""; this.L.tags.innerHTML = ""; }

  /** Idle nudge: the threshold pulses and the gem glints once (no text). */
  nudge(threshold: number) {
    this.L.fx.insertAdjacentHTML("beforeend", `<rect x="${xOf(threshold) + 3}" y="${yOf(threshold) + 3}" width="${T - 6}" height="${T - 6}" class="idle-pulse"/>`);
    retrigger(this.svg.querySelector(`#${this.id}-gem`), "glint");
  }
  /** A burst of shards out of a tile (round 15: a feel layer on the 3 big moments). `kind` sets colour and size:
   *  gem = brass shards, catch = red shards, escape = a bigger brass and white burst. Pure decoration (aria-hidden). */
  burst(cell: number, kind: "gem" | "catch" | "escape") {
    const n = kind === "escape" ? 18 : 10, reach = kind === "escape" ? 58 : 30;
    let s = "";
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (i % 2) * 0.25, r = reach * (0.7 + 0.3 * ((i * 7) % 5) / 4);
      const dx = Math.round(Math.cos(a) * r), dy = Math.round(Math.sin(a) * r);
      const c = kind === "catch" ? "shard-catch" : kind === "escape" && i % 3 === 0 ? "shard-white" : "shard-gem";
      s += `<circle cx="${cx(cell)}" cy="${cy(cell)}" r="${kind === "escape" ? 3.8 : 3.2}" class="shard ${c}" style="--dx:${dx}px;--dy:${dy}px"/>`;
    }
    // the escape also rings out of the door (a wide gold ring under the shards)
    const ring = kind === "escape" ? `<circle cx="${cx(cell)}" cy="${cy(cell)}" r="6" class="escape-ring"/>` : "";
    this.L.fx.insertAdjacentHTML("beforeend", `<g class="burst">${ring}${s}</g>`);
    if (kind === "catch") retrigger(this.svg, "shake");
  }
  /** Gem pickup: one brass ring ripples out of the tile. */
  ripple(cell: number) {
    this.L.fx.insertAdjacentHTML("beforeend", `<circle cx="${cx(cell)}" cy="${cy(cell)}" r="4" class="ripple"/>`);
  }
  /** The escape: the door arch swings open from its hinge (180 ms), the player slides out through it (140 ms)
   *  and the board fades to .4 (200 ms). */
  escape() {
    const v = this.vault;
    if (!v) return;
    retrigger(this.svg.querySelector(`#${this.id}-door`), "swing");
    // the thief slid a whole tile out of the board and was drawn over the status line; it now
    // fades on the door tile, inside the board, and the board dims only after the burst has played
    window.setTimeout(() => this.playerEl?.classList.add("out"), 160);
    window.setTimeout(() => this.svg.classList.add("escaped"), 700);
  }
}

export { cx as cellCx, cy as cellCy };
