// Turncoat client: framework-free TypeScript + SVG. The rules run locally from src/core (the server re-checks
// every escape against the player's frozen roster), so play never waits on the network. Every input goes through the
// core's applyInput, which also keeps the run log the server replays to derive the route and the seen count.
import { context, navigateTo, showLoginPrompt, showToast } from "@devvit/web/client";
import { createAudio } from "./audio.js";
import { Board, chipIcon, emblemSvg, CAPTAIN_BADGE, LETTERS, type WalkerDraw } from "./board.ts";
import { InputGate, cellInput, type QueuedInput } from "./input.ts";
import {
  buildWorld, rosterWorld, walkersAt, litAt, darkAt, optionsFor, applyInput, newRun, seenBy, turnedAway, catchHow,
  routeCells, naiveRoute, shortestRoutes, generateDay, weekdayOf, GEN_CURRENT, rosterSignature, twistFor, WEEKDAYS,
  EMBLEMS, CARD_LINES, cardLineOf, emblemOf, echoLimit,
  type World, type RunState, type Move, type Vault, type RosterSpec, type Option, type WalkerView, type Spot,
  type CallingCard, type EmblemId, type CardLineId,
} from "../core/index.ts";
import type { EchoResponse, EndCard, SeatLabel, StartResponse, StateResponse, SubmitRequest, SubmitResponse, TwistInfo } from "../shared/api.ts";

// ---------- tuning (design.md §7) ----------
const SPLASH_TICK = 450;
/** A caught move: the step into the light (MOVE_ANIM), then the beam flash and the ✕ held for SPOT_HOLD, then the
 *  thief is back on the door (a catch ends the attempt). */
const MOVE_ANIM = 140;
const SPOT_HOLD = 1000; // round 13: the catch frame is held long enough to read the guard's move
/** The spotted speech bubble stays this long in the status line, then the tick line comes back. */
const BUBBLE_MS = 2600;
/** The first-run status hint ("Glow = …") shows for this many steps. */
const HINT_STEPS = 0; // the stat bar from tick 0 (the full rules screen teaches before play)
/** The escape beat (door swing, slide out, board fade) before the end card rises. */
const ESCAPE_BEAT = 380;
/** Clicks on play controls right after "Break in" are the second half of a double tap, not a move; so is a second
 *  tap on a tile within this time of the tap that moved you onto it. */
const DOUBLE_TAP_MS = 450;
const IDLE_NUDGE = 8000;
const REPLAY_TICK = 250;
/** Every escape can be an echo, so the replay plays longer runs too; a long replay ticks faster (about 6 s). */
const REPLAY_MAX = 60;
const RETURN_LINE_MS = 4000;
/** "Tap again to delete your echo" stays armed this long. */
const REMOVE_CONFIRM_MS = 4000;
/** The how-to's "Got it" ignores taps this soon after it opens (the rules were skipped by accident,
 *  the second tap of a double tap on Break in landing on Got it). */
const HOWTO_GUARD_MS = 700;
const PREVIEW = import.meta.env.MODE === "preview";

// ---------- DOM ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $("app");
const strip = $("strip");
const legend = $("legend");
const statusEl = $("status");
const cellsEl = $("cells");
const muteBtn = $<HTMLButtonElement>("mute");
const board = new Board($("boardWrap"), "b");
const mini = new Board($("miniWrap"), "m");
mini.letters = false;
/** Taps and keys made during the Break in intro are queued, not dropped (review round 1, item 4). */
const gate = new InputGate(DOUBLE_TAP_MS);

type Screen = "loading" | "error" | "attract" | "play" | "submitting" | "end";
let screen: Screen = "loading";
let st: StateResponse | null = null;
let vault: Vault | null = null;
let world: World | null = null;
let roster: RosterSpec | null = null;
let labels: SeatLabel[] = [];
let run: RunState | null = null;
let lastEvent = "none";
let animOn = true;
/** A catch on screen (the run is already back on the door): the fatal move and the running timer. */
let spotting: { fatal: Move; timer: number } | null = null;
let buffered: Move | null = null;
let staleFrame = false;
let breakInAt = 0;
/** When the escape step was taken (the end card waits for the escape beat). */
let escapedAt = 0;
/** The "thieves today" count shown in this view: set once from the first state, so it never jumps mid-session. */
let thievesShown: number | null = null;
/** Header facts known before the server answers (from the post's own data). */
let head: { post: number; weekday: string } | null = null;
let stateReady: Promise<boolean> = Promise.resolve(false);
let pending: Promise<unknown> = Promise.resolve();
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const timers = { attract: 0, idle: 0, replay: 0, strip: 0, status: 0, remove: 0 };
const audio = createAudio();

const store = {
  get(k: string) { try { return window.localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { window.localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---------- network ----------
async function api<T>(path: string, body?: unknown): Promise<T> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(path, body === undefined
      ? { signal: ctl.signal }
      : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" }, signal: ctl.signal });
    const json = (await res.json()) as T & { type?: string; message?: string };
    if (!res.ok && json.type === "error") throw new Error(json.message ?? `HTTP ${res.status}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}
const track = <T>(p: Promise<T>): Promise<T> => { pending = p.catch(() => undefined); return p; };

// ---------- helpers ----------
const trunc = (s: string, n = 14) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
function seatName(seat: number): string {
  const l = labels[seat];
  if (!l) return "a guard";
  if (l.kind === "night") return "Night watch";
  return l.name ? `u/${trunc(l.name)}'s echo` : `Echo ${LETTERS[seat % LETTERS.length]}`;
}
function toDraw(v: WalkerView): WalkerDraw {
  return { seat: v.seat, kind: v.kind, cell: v.cell, face: v.face, hooded: v.hooded, captain: v.captain };
}
function setScreen(s: Screen) {
  screen = s;
  app.dataset.screen = s;
}
function vaultFrom(d: StateResponse["vault"]): Vault {
  return { ...d, walls: Uint8Array.from(d.walls) };
}
function applyRoster(r: RosterSpec, l: SeatLabel[]) {
  roster = r;
  labels = l;
  world = rosterWorld(vault!, r);
}

// ---------- header, strip and legend ----------
/** The day's twist: from the server's state, else from the post's own weekday (the early board). */
function twistInfo(): TwistInfo | null {
  if (st) return st.twist;
  return earlyTwist;
}
let earlyTwist: TwistInfo | null = null;
/** "#12 · Thu" next to the wordmark (critique §4), "· archive" on an older post. */
function renderHead() {
  const post = st?.post ?? head?.post, wd = st?.weekday ?? head?.weekday;
  $("dayTag").textContent = post ? `#${post} · ${wd}${st?.archive ? " · archive" : ""}` : "";
  // round 15: "#8 · Mon · archive" was clipped at 360 px; an archive day drops the logo mark to make room
  app.classList.toggle("archive-day", Boolean(st?.archive));
  const tw = twistInfo();
  const tEl = $("twist");
  for (const e of [tEl, $("twistTop")]) {
    e.innerHTML = tw ? `<b>${esc(tw.name)}:</b> ${esc(tw.rule)}` : "";
    e.hidden = !tw;
  }
  app.classList.toggle("has-twist", !!tw);
  app.classList.toggle("quiet", quietPost());
}
const QUIET_LINE = "No echoes yet · escape to become one";
const quietPost = () => Boolean(st?.labels.length && st.labels.every((l) => l.kind === "night"));
function stripText(): string {
  if (!st) return "";
  const s = st;
  const n = thievesShown ?? s.thieves;
  // a quiet post (review round 3): say what the night watch is waiting for
  // (review round 4: shown first, and short enough for one line at 296 px)
  if (quietPost()) return QUIET_LINE;
  // with a Captain the line drops "today" so the handle fits at 360 px (review round 1: it was cut to "u/demo-wr…")
  return n ? `${plural(n, "thief", "thieves")}${s.captainName ? "" : " today"}` : "No thieves yet today";
}
const GOAL = "gem → door · dodge where the light goes next";
const GOAL_GEM = "gem ✓ → door · dodge where the light goes next";
/** The line above the board during play: the goal, or on a twist day the twist's name (and on Flicker Friday
 *  whether the lanterns go dark after your next step: darkAt(world, t + 1)). */
function playStrip(): string {
  const tw = twistInfo();
  const goal = run?.gem ? GOAL_GEM : GOAL;
  if (!tw) return goal;
  if (world && run && darkAt(world, run.t + 1)) return `${tw.name} · lanterns dark next step`;
  return `${tw.name} · ${run?.gem ? "gem ✓ → door" : "gem → door"}`;
}
function renderStrip(personalFirst = false) {
  const s = st;
  clearTimeout(timers.strip);
  strip.classList.remove("goal", "dark", "yline");
  if (screen === "play" || screen === "submitting") {
    // during play the line over the board is the goal (round 1: the goal vanished on Break in)
    strip.classList.remove("personal");
    strip.classList.add("goal");
    strip.textContent = playStrip();
    strip.classList.toggle("dark", Boolean(world && run && darkAt(world, run.t + 1)));
    return;
  }
  const normal = () => {
    strip.innerHTML = esc(stripText()) + (s?.captainName ? ` · <span class="cap">Captain u/${esc(trunc(s.captainName, 14))}${CAPTAIN_BADGE}</span>` : "");
  };
  // day-2 return lines first, RETURN_LINE_MS each: the personal line, then "Yesterday's Captain" (at 360 px the
  // first screen has no room for a separate line under the guards line)
  // on a quiet post the quiet line comes first and "#11 was kept by the night watch" is left out (review round 4)
  const queue = personalFirst ? [s?.returnLines.personal, quietPost() ? null : s?.returnLines.captain].filter((x): x is string => !!x) : [];
  const next = () => {
    if (screen !== "attract" && screen !== "loading") return;
    const line = queue.shift();
    if (!line) { strip.classList.remove("personal", "yline"); normal(); return; }
    strip.textContent = line;
    strip.classList.add("personal");
    // "Yesterday's Captain" is a quiet line (14/450 muted); the personal line stays in ink
    strip.classList.toggle("yline", line === s?.returnLines.captain);
    timers.strip = window.setTimeout(next, RETURN_LINE_MS);
  };
  next();
}
function renderLegend(highlight = -1) {
  legend.innerHTML = labels.map((l) => {
    // the strip already says "Captain u/name"; chips show the bare handle (up to 20 characters, on two lines at 360 px)
    const name = l.kind === "night" ? "Night watch" : l.name ? l.name : `Echo ${LETTERS[l.seat % LETTERS.length]}`;
    const title = l.kind === "night" ? "Night watch" : l.name ? `u/${l.name}'s echo` : `Echo ${LETTERS[l.seat % LETTERS.length]}`;
    // the echo's calling-card emblem sits at the chip's end
    const emb = l.card ? emblemSvg(l.card.emblem, "emb chip-emb") : "";
    // four guards (Friday to Sunday): a name may wrap onto a second line at its hyphen (round 15: "dem..." x4)
    const nm = labels.length >= 4 ? esc(name) : esc(name).replace(/-/g, "\u2011");
    return `<li class="chip${l.seat === highlight ? " saw" : ""}${l.captain ? " captain" : ""}${l.kind === "night" ? " night" : l.name ? "" : " anon"}" data-seat="${l.seat}" aria-label="${esc(title)}${l.captain ? ", Captain of the watch" : ""}${l.card ? `, calling card ${emblemOf(l.card.emblem).name}` : ""}"><span class="ico">${chipIcon(l.kind, l.seat)}${l.captain ? CAPTAIN_BADGE : ""}</span><span class="tx"><span class="nm">${nm}</span></span>${emb}</li>`;
  }).join("");
  legend.classList.toggle("four", labels.length >= 4);
}

// ---------- the attract loop (first screen) ----------
/** What the board draws for the guards at tick t: figures and lantern glows (dark on a Flicker tick). The board
 *  shows the light of now; where a guard goes next is on the dice. */
function guardDraws(w: World, t: number): WalkerDraw[] {
  const dark = darkAt(w, t);
  const back = !dark && w.twist === "twofaced";
  return walkersAt(w, t).map((v) => ({ ...toDraw(v), glow: !dark, back }));
}

interface AttractPlan { t0: number; cells: number[]; seenAt: number; spot: Spot | null }
/** A ghost thief that starts beside the gem (never inside the light) and is seen on move 3–6 (critique §4: tick 0
 *  shows the player at the door, the gem and the thief clearly). */
function attractPlan(w: World): AttractPlan {
  const v = w.vault;
  const empty = buildWorld(v, [], { seed: "attract", starts: [] });
  const routes = [naiveRoute(v), ...shortestRoutes(empty, 4)];
  const fallback = routeCells(v, routes[0])!;
  let best: AttractPlan & { score: number } = { t0: 0, cells: fallback.slice(Math.max(0, fallback.indexOf(v.gem) - 1)), seenAt: 0, spot: null, score: 99 };
  for (const r of routes) {
    const full = routeCells(v, r);
    if (!full) continue;
    const g = full.indexOf(v.gem);
    if (g < 0) continue;
    for (const s of [g - 1, g + 1]) {
      if (s < 0 || s >= full.length - 1 || full[s] === v.door) continue;
      const cells = full.slice(s);
      for (let t0 = 0; t0 + cells.length + 1 < Math.min(w.P, 60); t0++) {
        // beside the gem and out of the drawn light (the board shows the light of tick t0)
        if (litAt(w, t0).includes(cells[0]) || litAt(w, t0 + 1).includes(cells[0])) continue;
        for (let k = 0; k + 1 < cells.length; k++) {
          const spot = seenBy(w, t0 + k, cells[k], cells[k + 1]);
          if (!spot) continue;
          const at = k + 1;
          // seen by a beam on an empty tile reads best: the thief stays visible next to the light
          const hidden = walkersAt(w, t0 + at).some((x) => x.cell === spot.cell) ? 0.25 : 0;
          const score = (at >= 3 && at <= 6 ? 0 : Math.abs(at - 4.5)) + hidden + (s > g ? 0.1 : 0);
          if (score < best.score) best = { t0, cells, seenAt: at, spot, score };
          break;
        }
        if (best.score === 0) break;
      }
      if (best.score === 0) break;
    }
    if (best.score === 0) break;
  }
  return best;
}

function stopAttract() { clearTimeout(timers.attract); board.clearGhosts(); board.clearFx(); }
function startAttract() {
  stopAttract();
  const w = world!;
  const plan = attractPlan(w);
  board.drawMarkers(null, null);
  board.setGemTaken(false);
  // you wait at the door: the solid figure is on the first screen from tick 0
  board.drawPlayer(vault!.door, false, true);
  const frame = (i: number, instant = false) => {
    const t = plan.t0 + i;
    board.setDarkNext(darkAt(w, t));
    board.drawLight(litAt(w, t));
    board.drawWalkers(guardDraws(w, t), { instant });
    const c = plan.cells[Math.min(i, plan.cells.length - 1)];
    board.drawGhost("thief", c, "ghost", 1, instant);
    if (!instant) board.sparkle();
  };
  const seen = () => {
    const sp = plan.spot!;
    const t = plan.t0 + plan.seenAt;
    board.spot(sp.cell, beamOf(w, t, sp));
    renderLegend(sp.seat);
    app.classList.add("cta");
  };
  if (reduced() || !animOn) {
    // a still first screen: tick 0, the player at the door, the gem and the thief beside it
    frame(0, true);
    return;
  }
  let i = 0;
  frame(0, true);
  const tickFn = () => {
    if (screen !== "attract") return;
    i++;
    if (plan.spot && i === plan.seenAt) {
      frame(i);
      seen();
      timers.attract = window.setTimeout(() => { board.clearFx(); renderLegend(); i = 0; frame(0, true); timers.attract = window.setTimeout(tickFn, SPLASH_TICK); }, SPLASH_TICK * 4);
      return;
    }
    if (!plan.spot && i >= plan.cells.length + 2) { i = 0; frame(0, true); }
    else frame(i);
    timers.attract = window.setTimeout(tickFn, SPLASH_TICK);
  };
  // first tick after 600 ms: a spot on move 3–6 lands at about 1.5–2.9 s
  timers.attract = window.setTimeout(tickFn, 600);
}

function showAttract() {
  setScreen("attract");
  // round 13 (user-sim): the tiles are play controls; on the landing they are hidden from screen readers
  cellsEl.setAttribute("aria-hidden", "true");
  // a door on the top row: room above the board for the "in N" pill
  app.classList.toggle("door-top", vault!.door < 7);
  app.classList.remove("cta");
  board.setVault(vault!);
  buildCells();
  renderHead();
  renderStrip(true);
  renderLegend();
  renderYday();
  renderDayLink();
  startAttract();
}
/** "Yesterday's Captain" (14/450 muted): under the chips at 700 px; at 360 px it rotates through the strip. */
function renderYday() {
  const line = quietPost() ? "" : st?.returnLines.captain ?? "";
  $("yday").textContent = line;
  $("yday").hidden = !line;
}

// ---------- play ----------
function buildCells() {
  cellsEl.innerHTML = "";
  for (let i = 0; i < 49; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cell";
    b.dataset.i = String(i);
    b.tabIndex = -1;
    b.addEventListener("click", () => onCell(i));
    cellsEl.appendChild(b);
  }
}

function moveWord(m: Move) { return ({ U: "up", R: "right", D: "down", L: "left", W: "wait" } as const)[m]; }

const FACE = ["up", "right", "down", "left"];
function updateCells(opts: Option[], views: WalkerView[], litNow: Set<number>) {
  const v = vault!, r = run!;
  const btns = cellsEl.children;
  for (let i = 0; i < 49; i++) {
    const b = btns[i] as HTMLButtonElement;
    const row = Math.floor(i / 7) + 1, col = (i % 7) + 1;
    const what = v.walls[i] ? "wall" : i === v.door ? (r.gem ? "the open door: escape" : "the door") : i === v.gem && !r.gem ? "the gem" : "";
    const here = views.filter((w) => w.cell === i);
    const o = opts.find((x) => x.to === i && (x.move === "W") === (i === r.pos));
    const lit = litNow.has(i) && i !== r.pos ? ", lit now" : "";
    const guards = here.map((w) => `, ${seatName(w.seat)} here, facing ${FACE[w.face] ?? "nowhere"}`).join("");
    let label: string;
    // a tile you can press says what pressing does first: "Step up, lit now", "Wait"
    if (i === r.pos) label = "Wait";
    else if (o) label = `Step ${moveWord(o.move)}${what ? `, ${what}` : ""}${lit}${guards}`;
    else label = `Row ${row}, column ${col}: ${what || "floor"}${lit}${guards}`;
    b.setAttribute("aria-label", label);
    b.classList.toggle("opt", Boolean(o) || i === r.pos);
    b.setAttribute("aria-disabled", String(!o && i !== r.pos));
  }
}

/** The play counter for screen readers and the status line: "Tick 7 · par 16", and once caught "Tick 7 · Caught 2 ·
 *  par 16" (each catch adds one to the score). On screen it is drawn as three stat tiles (renderHud). */
function hud(): string {
  const r = run!;
  return `Tick ${r.t}${r.spots ? ` · Caught ${r.spots}` : ""} · par ${roster!.par}`;
}
/** The stat bar under the board: Tick, Caught, Par. Over par turns the tick tile amber. */
function renderHud() {
  const r = run, el = $("hud");
  if (!r || !roster) { el.innerHTML = ""; return; }
  const over = r.t > roster.par;
  el.innerHTML =
    `<span class="stat${over ? " over" : ""}"><span class="k">Tick</span><span class="v">${r.t}</span></span>` +
    `<span class="stat${r.spots ? " warn" : ""}"><span class="k">Caught</span><span class="v">${r.spots}</span></span>` +
    `<span class="stat"><span class="k">Par</span><span class="v">${roster.par}</span></span>`;
}
/** The hint that replaces the old tooltip over the board (critique §1): a fixed line under the board for a
 *  player's first steps, then the tick line. */
const HINT = "Glow = what guards see now. After your step they step or turn: don't be where their light lands.";
function hinting(): boolean {
  if (!run || twistInfo() || (store.get("tc:hinted") && !rulesThisVisit)) return false;
  if (run.t >= HINT_STEPS) { store.set("tc:hinted", "1"); return false; }
  return true;
}
/** The status line between moves: the twist's full rule for a twist day's first steps, the first-run hint, else
 *  the tick line. */
function baseStatus(): { text: string; cls: string } {
  const tw = twistInfo();
  if (tw && run && run.t < HINT_STEPS) return { text: tw.rule, cls: "hint" };
  if (hinting()) return { text: HINT, cls: "hint" };
  return { text: hud(), cls: "" };
}
function showBase() { const b = baseStatus(); setStatus(b.text, 0, b.cls); }
function setStatus(text: string, hold = 0, cls = "") {
  clearTimeout(timers.status);
  statusEl.classList.remove("bubble", "hint", "help");
  statusEl.textContent = text;
  if (cls) statusEl.classList.add(cls);
  // the tick line is drawn as the stat bar; every other line (hint, catch, help) shows as text
  const isHud = Boolean(run && roster && text === hud());
  statusEl.parentElement?.classList.toggle("show-hud", isHud);
  if (isHud) renderHud();
  if (hold) timers.status = window.setTimeout(() => { if (screen === "play") showBase(); }, hold);
}
/** The spotted speech bubble in the status line: the guard's calling-card line, its tail pointing at the guard's
 *  legend chip (critique §3). It replaces the old "Seen +1 by …" line. */
function showBubble(seat: number, text: string) {
  clearTimeout(timers.status);
  statusEl.parentElement?.classList.remove("show-hud");
  statusEl.textContent = text;
  statusEl.classList.remove("hint");
  statusEl.classList.add("bubble");
  const chip = legend.querySelector<HTMLElement>(`.chip[data-seat="${seat}"]`);
  const sr = statusEl.getBoundingClientRect(), cr = chip?.getBoundingClientRect();
  const x = cr && sr.width ? Math.min(sr.width - 16, Math.max(16, cr.left + cr.width / 2 - sr.left)) : sr.width / 2;
  statusEl.style.setProperty("--tail-x", `${Math.round(x)}px`);
  timers.status = window.setTimeout(() => { if (screen === "play") showBase(); }, BUBBLE_MS);
}

function renderPlay(instant = false) {
  const w = world!, r = run!;
  cellsEl.removeAttribute("aria-hidden");
  const views = walkersAt(w, r.t);
  const litNow = litAt(w, r.t);
  board.setDarkNext(darkAt(w, r.t));
  board.drawLight(litNow);
  board.drawWalkers(guardDraws(w, r.t), { instant });
  board.drawPlayer(r.pos, r.gem, instant);
  board.setGemTaken(r.gem);
  const opts = optionsFor(w, r);
  // the rings show where you can step, never whether it is safe (that is on the dice)
  board.drawMarkers(r.pos, opts.map((o) => ({ to: o.to, safe: true, wait: o.move === "W" })));
  updateCells(opts, views, new Set(litNow));
  renderStrip();
}

function resetIdle() {
  clearTimeout(timers.idle);
  timers.idle = window.setTimeout(() => {
    if (screen !== "play" || !run) return;
    board.nudge(run.gem ? vault!.door : vault!.threshold);
  }, IDLE_NUDGE);
}

let breaking = false;
async function breakIn() {
  if (screen !== "attract" || breaking) return;
  breaking = true;
  beginIntro();
  try {
    // the board may be up before the server has answered (drawn from the post's own data): wait for it here
    if (!st && !(await Promise.race([stateReady, new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]))) return;
    if (screen !== "attract" || !st) return;
    await enterPlay(st);
  } finally {
    breaking = false;
    if (gate.inIntro) endIntro(); // play never started: drop what was queued
  }
}
function beginIntro() {
  gate.beginIntro();
  app.classList.add("intro");
}
function endIntro(): QueuedInput[] {
  app.classList.remove("intro");
  return gate.endIntro();
}
async function enterPlay(st: StateResponse) {
  if (!gate.inIntro) beginIntro();
  stopAttract();
  app.classList.remove("cta");
  if (st.me.loggedIn) {
    try {
      const r = await track(Promise.race([
        api<StartResponse>("/api/start", {}),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("slow")), 2500)),
      ]));
      applyRoster(r.roster, r.labels);
      st.captainName = r.captainName;
    } catch { /* play on the served roster; the server freezes it on submit */ }
  }
  run = newRun(world!);
  lastEvent = "start";
  breakInAt = Date.now();
  setScreen("play");
  // a fresh board (after an escape the door has swung and the board faded)
  board.setVault(vault!);
  app.classList.toggle("door-top", vault!.door < 7);
  board.clearFx();
  board.clearGhosts();
  renderLegend();
  renderPlay(true);
  showBase();
  resetIdle();
  // taps and keys made since Break in, in order (a tap at 300 ms moves: t = 1)
  for (const q of endIntro()) {
    if (q.kind === "cell") tapCell(q.i, q.at);
    else act(q.m);
  }
}

/** One input from any path (tap, keyboard, buttons, the test hook): all of them come through here. */
function act(m: Move | "restart"): string {
  if (screen !== "play" || !run || !world) return "ignored";
  if (spotting) {
    // the run is already back on the door; the board still shows you in the light
    if (m === "restart") { endSpot(false); return (lastEvent = "restart"); }
    if (m === spotting.fatal) return "ignored"; // a double tap would only be caught again
    buffered = m;
    return "buffered";
  }
  if (staleFrame) staleFrame = false;
  board.clearFx();
  board.clearRoute();
  if (legend.querySelector(".saw")) renderLegend();
  resetIdle();
  const before = run;
  const { state, event } = applyInput(world, run, m);
  run = state;
  switch (event.kind) {
    case "restart":
      renderPlay(true);
      showBase();
      return (lastEvent = "restart");
    case "blocked":
      if (m === "restart") { renderPlay(true); showBase(); return (lastEvent = "restart"); } // already on the door
      return (lastEvent = "blocked");
    case "spotted":
      // the echo that caught you is credited by the server when it replays this run's log at the escape
      audio.spotted();
      showSpot(before, m as Move, event.spot); // only a step can be caught
      return (lastEvent = "spotted");
    case "timeout":
      renderPlay(true);
      setStatus(TIMEOUT_LINE, BUBBLE_MS, "help");
      return (lastEvent = "timeout");
    case "gem":
      audio.gem();
      // the gem scales into the player, a brass ring ripples out and the door arch turns brass
      board.setGemTaken(true, animOn && !reduced());
      renderPlay();
      board.ripple(run.pos);
      if (animOn && !reduced()) board.burst(run.pos, "gem");
      showBase();
      safeCue(before);
      return (lastEvent = "gem");
    case "escaped":
      audio.escape();
      renderPlay();
      escapedAt = Date.now();
      if (animOn && !reduced()) { board.escape(); board.burst(vault!.door, "escape"); }
      void finish();
      return (lastEvent = "escaped");
    default:
      audio.step();
      renderPlay();
      board.sparkle();
      showBase();
      safeCue(before);
      return (lastEvent = "moved");
  }
}
/** A step onto a tile that was lit and went dark as the guard moved says so, which shows the
 *  rule (only the light after your move counts) in play. */
function safeCue(before: RunState) {
  if (!run || !world || run.pos === before.pos) return;
  const seat = turnedAway(world, before.t, run.pos);
  if (seat !== null) setStatus(`Guard ${LETTERS[seat % LETTERS.length]} turned away: safe.`, 1600, "help");
}
const TIMEOUT_LINE = "The guards changed shift: back to the door.";
/** The light that caught the thief: the guard's light after the step, else (a swap) its light before. */
function beamOf(w: World, t: number, spot: Spot): readonly number[] {
  const after = walkersAt(w, t)[spot.seat]?.light ?? [];
  return after.includes(spot.cell) ? after : walkersAt(w, t - 1)[spot.seat]?.light ?? after;
}

/**
 * A caught move, shown the same way for taps, keys and the test hook: you step (the guards act too), the beam that
 * caught you flashes and the ✕ is drawn, held SPOT_HOLD ms, then you are back on the door (the run already is). With
 * animations off (the test hook's skipAnimations) the board shows the door state at once, with the ✕ and the beam
 * left on it until the next input.
 */
function showSpot(before: RunState, move: Move, spot: Spot) {
  const w = world!;
  const t1 = before.t + 1;
  const beam = beamOf(w, t1, spot);
  renderLegend(spot.seat);
  const why = catchWhy(w, before.t, spot, before.pos);
  const say = () => showBubble(spot.seat, lastCatch.n >= 2 ? why : `${spotLine(spot.seat)}\n${why}`);
  if (!animOn || reduced()) {
    renderPlay(true);
    board.spot(spot.cell, beam);
    say();
    staleFrame = true;
    return;
  }
  board.drawMarkers(null, null);
  // the light after your move: the light that saw you
  board.drawLight(litAt(w, t1));
  board.drawWalkers(guardDraws(w, t1));
  board.drawPlayer(spot.cell, before.gem);
  const sp = { fatal: move, timer: 0 };
  spotting = sp;
  sp.timer = window.setTimeout(() => {
    if (spotting !== sp) return;
    board.spot(spot.cell, beam);
    board.burst(spot.cell, "catch");
    say();
    sp.timer = window.setTimeout(() => endSpot(true), SPOT_HOLD);
  }, MOVE_ANIM);
}
/** Round 13 (review: a catch must teach the rule): what the guard did, and after a second catch on the same tile at the
 *  same tick, that the guards repeat each try. Says only what already happened, never what a guard will do next. */
let lastCatch = { t: -1, cell: -1, n: 0 };
function catchWhy(w: World, t: number, spot: Spot, from: number): string {
  const same = lastCatch.t === t && lastCatch.cell === spot.cell;
  lastCatch = { t, cell: spot.cell, n: same ? lastCatch.n + 1 : 1 };
  if (lastCatch.n >= 2) return "Caught here before. Guards repeat each try: wait a turn or go another way.";
  const L = LETTERS[spot.seat % LETTERS.length];
  const how = catchHow(w, t, spot, from);
  if (how === "swap") return `Guard ${L} walked into you.`;
  if (how === "step") return `Guard ${L} stepped forward: its light landed on you.`;
  return `Guard ${L} turned ${how === "turn-right" ? "right" : "left"}: its light landed on you.`;
}
/** What the guard that saw you says: its calling-card line («u/name: "Not on this watch."»), or, for the night watch
 *  and echoes without a card, who spotted you. */
function spotLine(seat: number): string {
  const l = labels[seat];
  if (l?.kind === "echo" && l.card) {
    const who = l.name ? `u/${trunc(l.name, 14)}` : `Echo ${LETTERS[seat % LETTERS.length]}`;
    return `${who}: "${cardLineOf(l.card.line).text}"`;
  }
  return `Spotted by ${!l || l.kind === "night" ? "the night watch" : l.name ? `u/${trunc(l.name, 14)}'s echo` : `Echo ${LETTERS[seat % LETTERS.length]}`}`;
}
/** Ends a catch sequence: the board shows the run's state (on the door); a move buffered meanwhile is applied when asked. */
function endSpot(apply: boolean) {
  const sp = spotting;
  if (!sp) return;
  clearTimeout(sp.timer);
  spotting = null;
  board.clearFx();
  if (screen === "play") renderPlay();
  const b = buffered;
  buffered = null;
  if (apply && b) act(b);
}

async function finish() {
  setScreen("submitting");
  clearTimeout(timers.idle);
  const r = run!;
  setStatus("Escaped! Checking your run…");
  try {
    // the whole run's inputs: the server replays them and counts the times you were seen itself
    // the escape beat (door swing, slide out, board fade) plays out before the end card rises
    const beat = animOn && !reduced() ? Math.max(0, ESCAPE_BEAT - (Date.now() - escapedAt)) : 0;
    const res = await track(api<SubmitResponse>("/api/submit", { log: r.log } satisfies SubmitRequest)
      .then(async (x) => { if (beat) await new Promise((ok) => setTimeout(ok, Math.max(0, ESCAPE_BEAT - (Date.now() - escapedAt)))); return x; }));
    if (!res.ok) {
      setScreen("play");
      // a fresh run (as "Try for par" starts): an escaped run cannot be restarted in place (applyInput blocks it, so
      // round 3 saw the player left on the door with the gem), and its log could never be submitted again
      run = newRun(world!);
      // a visible reset (round 3: the faded board and the swung door stayed): a fresh board, you on the door
      board.setVault(vault!);
      board.clearFx();
      board.clearRoute();
      renderPlay(true);
      board.nudge(vault!.door);
      resetIdle();
      setStatus(res.reason === "busy" ? "Busy, try that escape again"
        : res.reason === "too-long" ? "That run was too long to check. Start again from the door." : "That run did not count. The vault was reset.", 4000);
      return;
    }
    st!.me = res.me;
    st!.end = res.end;
    showEnd(res.end);
  } catch {
    setStatus("Could not reach the vault to save your escape.");
    $("retrySubmit").hidden = false;
  }
}

// ---------- the end card ----------
function countdown(): string {
  const ms = (((st!.nextPostAt - Date.now()) % 86_400_000) + 86_400_000) % 86_400_000;
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return h ? `New vault in ${h}h ${m}m` : `New vault in ${m}m`;
}

/** The calling-card picker (critique §5): it replaces the mini board and the spotted line in the same card; an
 *  emblem and a line are preselected at random, so "Post with this card" is the second tap. */
let picking = false;
let card: CallingCard | null = null;
const randomCard = (): CallingCard => ({
  emblem: EMBLEMS[Math.floor(Math.random() * EMBLEMS.length)].id,
  line: CARD_LINES[Math.floor(Math.random() * CARD_LINES.length)].id,
});
function renderPicker() {
  const c = card!;
  $("emblems").innerHTML = EMBLEMS.map((e) => `<button type="button" class="emb-btn${e.id === c.emblem ? " on" : ""}" role="radio" aria-checked="${e.id === c.emblem}" aria-label="${esc(e.name)}" data-emblem="${e.id}">${emblemSvg(e.id)}</button>`).join("");
  $("lines").innerHTML = CARD_LINES.map((l) => `<button type="button" class="line-btn${l.id === c.line ? " on" : ""}" role="radio" aria-checked="${l.id === c.line}" data-line="${l.id}">${esc(l.text)}</button>`).join("");
  // the chosen emblem is named (the picker buttons are icons)
  $("cardPreview").innerHTML = `${emblemSvg(c.emblem, "emb prev-emb")}<span>${esc(emblemOf(c.emblem).name)} · "${esc(cardLineOf(c.line).text)}"</span>`;
}
/** A long escape (over the echo limit, par + 15) is scored but cannot walk as an echo: the server sends no replay, and an
 *  echo post answers "too-long". */
let tooLong = false;
// review round 4: say what an echo is and the next step, in the two-line payoff box (fits 296 px)
const longLine = (ticks: number, par: number) => `${ticks} ticks: over the ${echoLimit(par)}-tick shift, so it cannot be posted.`;
const echoable = () => Boolean(st?.end?.replay) && !tooLong;
function openPicker() {
  if (screen !== "end" || !st?.me.loggedIn || st.me.echo?.posted || !echoable()) return false;
  card ??= randomCard();
  picking = true;
  clearTimeout(timers.replay);
  renderPicker();
  renderEcho();
  return true;
}
function closePicker() {
  if (!picking) return;
  picking = false;
  renderEcho();
  skipReplay();
}
function pickCard(emblem?: string, line?: string) {
  card ??= randomCard();
  const e = EMBLEMS.find((x) => x.id === emblem), l = CARD_LINES.find((x) => x.id === line);
  card = { emblem: (e?.id ?? card.emblem) as EmblemId, line: (l?.id ?? card.line) as CardLineId };
  if (picking) renderPicker();
  return card;
}

function renderEcho() {
  const me = st!.me;
  const post = $<HTMLButtonElement>("postEcho"), remove = $<HTMLButtonElement>("removeEcho"), login = $<HTMLButtonElement>("loginBtn");
  const state = $("echoState");
  const posted = Boolean(me.echo?.posted);
  const canPost = echoable();
  if (posted || !me.loggedIn || !canPost) picking = false;
  $("end").classList.toggle("picking", picking);
  $("picker").hidden = !picking;
  post.hidden = !me.loggedIn || posted || !canPost;
  // round 7: after a slower run the echo is still the day's best; the button says so
  const bestScore = st?.end?.best?.score;
  post.textContent = picking ? "Post with this card" : bestScore !== undefined ? `Post my best run (${bestScore})` : "Post my echo";
  // one share rule (round 7): Copy carries the same best run as Post
  $("copy").textContent = bestScore !== undefined ? "Copy best" : "Copy";
  $("disclosure").hidden = post.hidden;
  login.hidden = me.loggedIn || !canPost;
  // an escape too long to post still reaches the Reddit side: the watch board, where the day's
  // echoes are listed (a link only; it never asks for votes)
  $("seeEchoes").hidden = canPost || posted || !st?.boardUrl;
  remove.hidden = !posted;
  if (!posted) disarmRemove();
  $("replayBtn").hidden = !st!.end?.replay;
  $("cancelPick").hidden = !picking;
  $("endRow").hidden = picking;
  $("countdown").hidden = picking;
  const posted_card = me.echo?.card;
  state.innerHTML = !me.loggedIn ? "Logged out: nothing is saved."
    : posted ? `${posted_card ? emblemSvg(posted_card.emblem, "emb state-emb") : ""}Echo posted · route ${esc(me.echo!.code)}${me.echo!.current || me.echo!.ticks === null ? "" : ` (your ${me.echo!.ticks}-tick escape)`}` : "";
  state.hidden = !state.innerHTML;
}

/** "par 16 · seen once (+1) · score 17": how the score adds up, the score last (it counts up). */
function seenText(n: number): string {
  return n === 0 ? "never caught" : n === 1 ? "caught once (+1)" : n === 2 ? "caught twice (+2)" : `caught ${n} times (+${n})`;
}

/** "Best today: 14, never seen (replayed below)": one line at 296 px. */
function bestLine(b: NonNullable<EndCard["best"]>): string {
  return `Best today: ${b.score}, ${b.spots ? seenText(b.spots).replace(/ \(\+\d+\)$/, "") : "never caught"} (replayed below)`;
}

function showEnd(end: EndCard) {
  const from = screen;
  setScreen("end");
  stopAttract();
  clearTimeout(timers.idle);
  $("retrySubmit").hidden = true;
  const me = st!.me;
  const onPar = end.score === end.par;
  // order and sizes (critique §5): "Escaped in 16 ticks", then "par 16 · seen once (+1) · score 17", then the rank
  // among this post's stored results, only when there is a real one
  // the run just played (the card always said the stored best); on a reload, the stored best, so named
  $("endResult").textContent = `${from === "submitting" ? "Escaped" : "Your best: escaped"} in ${plural(end.ticks, "tick", "ticks")}`;
  // round 6: when seen, the score adds up in place ("98 ticks + 1 seen = 99")
  $("endSub").innerHTML = end.spots
    ? `par ${end.par} · ${end.ticks} + ${end.spots} caught = score <b id="endScore">${end.score}</b>`
    : `par ${end.par} · never caught · score <b id="endScore">${end.score}</b>`;
  // over par, the card says by how much (one comparison line under the score)
  const over = end.score - end.par;
  if (over > 0) $("endSub").insertAdjacentHTML("beforeend", ` <span class="over" title="over par">(+${over})</span>`);
  // when this run is not the day's best, the rank's line names the best instead: the replay and the echo use it
  const rank = $("rank");
  rank.textContent = end.best ? bestLine(end.best) : end.rank?.line ?? "";
  rank.hidden = !end.best && !end.rank;
  $("again").textContent = onPar ? "Play again" : "Try for par";
  // a long escape cannot be posted: its next step is the main button (review round 4)
  $("again").classList.toggle("primary", !end.replay);
  const streak = me.loggedIn ? ` · streak ${me.streak}${me.bestStreak > me.streak ? ` (best ${me.bestStreak})` : ""}` : "";
  $("countdown").textContent = countdown() + streak;
  renderDayLink();
  picking = false;
  card = null;
  tooLong = false;
  renderEcho();
  // the card rises 16 px into place (240 ms) after an escape
  const endEl = $("end");
  endEl.classList.remove("rise");
  if (from === "submitting" && animOn && !reduced()) { void endEl.offsetWidth; endEl.classList.add("rise"); }
  // the replay plays after an escape; on a reload the card opens on its final frame and line at once (round 3:
  // the line's held space read as a blank gap), and "Watch again" plays it
  if (from === "submitting") startReplay();
  else skipReplay();
}

function startReplay() {
  const end = st!.end!;
  const v = vault!;
  clearTimeout(timers.replay);
  mini.setVault(v);
  mini.clearGhosts();
  mini.clearFx();
  mini.clearRoute();
  mini.drawWalkers([]);
  mini.drawMarkers(null, null);
  mini.drawLight([]);
  mini.glowAt("you", null);
  const payoff = $("payoff");
  const r = end.replay;
  if (!r || tooLong) {
    // a long escape: its route as a static trace (as with reduced motion), no echo walk, and why
    mini.showRoute(routeCells(v, end.moves) ?? [], 0);
    payoff.textContent = longLine(end.ticks, end.par);
    payoff.classList.add("shown");
    $("miniWrap").setAttribute("aria-label", `Your route: ${plural(end.ticks, "tick", "ticks")}.`);
    return;
  }
  $("miniWrap").setAttribute("aria-label", "Replay: your escape on the guards you faced, with other thieves beside it. Tap to skip.");
  const w = world!;
  const mine = routeCells(v, end.moves) ?? [v.door];
  const ghosts = r.shown.map((g, i) => ({ ...g, id: `g${i}`, cells: routeCells(v, g.moves) ?? [v.door] }));
  const last = Math.min(REPLAY_MAX, Math.max(mine.length, ...ghosts.map((g) => g.cells.length)) - 1);
  // handles never break at their hyphens
  const finalLine = r.line.replace(/u\/[\w-]+/g, (h) => h.replace(/-/g, "\u2011"));
  // the line's space is held from the start (review round 1, item 6): the line sits in the same two-line box, so
  // nothing below moves when it lands
  // over par, the band under the replay is never blank: the guards repeat every try, so a shorter way exists
  const live = () => { payoff.textContent = end.score > end.par ? "The guards repeat every try: a shorter way is there." : "\u00a0"; };
  const done = () => { payoff.textContent = finalLine; payoff.classList.add("shown"); };
  const frame = (t: number, instant = false) => {
    mini.drawLight(litAt(w, t));
    mini.drawWalkers(guardDraws(w, t), { instant });
    for (const g of ghosts) mini.drawGhost(g.id, g.cells[Math.min(t, g.cells.length - 1)], "ghost", 1, instant);
    mini.drawGhost("you", mine[Math.min(t, mine.length - 1)], "you", 1, instant);
  };
  payoff.classList.remove("shown");
  if (reduced()) {
    // a static trace of your route
    mini.showRoute(mine, 0);
    done();
    return;
  }
  if (!animOn) {
    for (let t = 0; t <= last; t++) frame(t, true);
    done();
    return;
  }
  live();
  let t = 0;
  frame(0, true);
  const step = () => {
    if (screen !== "end" || picking) return;
    t++;
    frame(t);
    if (t < last) timers.replay = window.setTimeout(step, last > 24 ? Math.max(110, Math.round(6000 / last)) : REPLAY_TICK);
    else done();
  };
  timers.replay = window.setTimeout(step, 1000);
}
function skipReplay() {
  if (screen !== "end") return;
  const was = animOn;
  animOn = false;
  startReplay();
  animOn = was;
}

/** "Post my echo" opens the picker; "Post with this card" (or the test hook) posts with the picked card. */
function onPostButton() {
  if (!picking) { openPicker(); return; }
  void postEcho(card ?? undefined);
}
async function postEcho(withCard?: CallingCard) {
  const btn = $<HTMLButtonElement>("postEcho");
  btn.disabled = true;
  const c = withCard ?? card ?? randomCard();
  try {
    const r = await track(api<EchoResponse>("/api/echo", { card: c }));
    if (r.ok) {
      st!.me.echo = r.echo;
      if (picking) { picking = false; skipReplay(); }
    } else if (r.reason === "too-long") {
      // the best route is over the echo limit: same as an end card without a replay
      tooLong = true;
      picking = false;
      startReplay();
    } else if (r.reason === "login") showLoginPrompt();
    else if (r.reason === "already-posted") showToast("Your echo is already posted");
    else if (r.reason === "closed") showToast("Echoes close when a vault is 29 days old");
    else showToast(r.reason === "no-name" ? "Could not read your username" : r.reason === "unavailable" ? "Posting is not available here" : "Could not post your echo");
  } catch {
    showToast("Could not post your echo. Try again.");
  } finally {
    btn.disabled = false;
    renderEcho();
  }
}
/** "Remove my echo" takes two taps (round 3: it sat where Post my echo was, so one stray tap deleted the echo):
 *  the first arms it for REMOVE_CONFIRM_MS, the second removes. */
let removeArmed = false;
function disarmRemove() {
  clearTimeout(timers.remove);
  if (!removeArmed) return;
  removeArmed = false;
  const btn = $("removeEcho");
  btn.textContent = "Remove my echo";
  btn.classList.remove("confirm");
}
function onRemoveButton() {
  if (!removeArmed) {
    removeArmed = true;
    const btn = $("removeEcho");
    btn.textContent = "Tap again to delete your echo";
    btn.classList.add("confirm");
    clearTimeout(timers.remove);
    timers.remove = window.setTimeout(disarmRemove, REMOVE_CONFIRM_MS);
    return;
  }
  disarmRemove();
  void removeEcho();
}
async function removeEcho() {
  disarmRemove();
  const btn = $<HTMLButtonElement>("removeEcho");
  btn.disabled = true;
  try {
    const r = await track(api<EchoResponse>("/api/echo/remove", {}));
    if (r.ok) {
      st!.me.echo = null;
      showToast("Echo removed: the comment and your name are deleted");
    } else showToast("Could not remove your echo. Try again.");
  } catch {
    showToast("Could not remove your echo. Try again.");
  } finally {
    btn.disabled = false;
    renderEcho();
  }
}
async function copyShare() {
  const text = st?.end?.share ?? "";
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied: " + text);
  } catch {
    showToast(text);
  }
}
function tryForPar() {
  if (!st) return;
  setScreen("attract");
  beginIntro();
  void enterPlay(st).finally(() => { if (gate.inIntro) endIntro(); });
}

// ---------- input ----------
const doubleTap = () => Date.now() - breakInAt < DOUBLE_TAP_MS;
function onCell(i: number) {
  const at = Date.now();
  if (gate.hold({ kind: "cell", i, at })) return; // during the Break in intro: queued
  tapCell(i, at);
}
/** A tap on tile i at time `at`: a step, a Wait on your own tile (never the second tap of a double tap), or a walker. */
function tapCell(i: number, at: number) {
  if (screen !== "play" || !run || !world) return;
  const m = cellInput(gate, world, run, i, at);
  if (m === "double") return;
  if (m) {
    const before = run.pos;
    act(m);
    gate.noteCell(i, at, run !== null && run.pos === i && before !== i);
    return;
  }
  gate.noteCell(i, at, false);
  if (spotting) return;
  const idx = walkersAt(world, run.t).findIndex((w) => w.cell === i);
  if (idx >= 0) showGuard(idx);
}

/** Tap a guard: who it is and what it can do next (never where it will go; that is on the dice). */
function showGuard(idx: number) {
  const g = walkersAt(world!, run!.t)[idx];
  renderLegend(g.seat);
  setStatus(`${seatName(g.seat)}, facing ${FACE[g.face]}: next it steps ahead or turns a quarter.`, 4000);
}

const KEYS: Record<string, Move> = { ArrowUp: "U", ArrowRight: "R", ArrowDown: "D", ArrowLeft: "L", w: "U", d: "R", s: "D", a: "L", " ": "W" };
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // the how-to dialog is open: keys belong to it (Space and Enter press its buttons)
  if (!$("howto").hidden) return;
  if (e.key === "?") { e.preventDefault(); openHowto(); return; }
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (gate.inIntro) {
    // during the Break in intro: moves and restart are queued for the first playable frame
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const m = k === "r" ? "restart" : KEYS[k] ?? KEYS[e.key];
    if (m) { gate.hold({ kind: "key", m, at: Date.now() }); e.preventDefault(); }
    return;
  }
  if (screen === "play") {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === "r") { act("restart"); e.preventDefault(); return; }
    const m = KEYS[k] ?? KEYS[e.key];
    if (m) {
      // Space is Wait on the board and the control row (a focused Restart must not fire again: user-sim round 4); on
      // any other focused button (mute, chips) Space presses that button
      const el = e.target as HTMLElement;
      if (m === "W" && tag === "BUTTON" && !["wait", "restart"].includes(el.id) && !el.classList.contains("cell")) return;
      e.preventDefault();
      act(m);
    }
  } else if (screen === "end" && e.key === "Escape") { if (picking) closePicker(); else skipReplay(); }
});

// a first visit reads the how-to before the first move
$("breakIn").addEventListener("click", () => { if (firstVisit()) openHowto(() => void breakIn()); else void breakIn(); });
$("wait").addEventListener("click", () => { if (!doubleTap()) act("W"); });
$("restart").addEventListener("click", () => { if (!doubleTap()) act("restart"); });
$("postEcho").addEventListener("click", () => onPostButton());
$("seeEchoes").addEventListener("click", () => { if (st?.boardUrl) navigateTo(st.boardUrl); });
$("cancelPick").addEventListener("click", () => closePicker());
$("emblems").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-emblem]"); if (b) pickCard(b.dataset.emblem); });
$("lines").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-line]"); if (b) pickCard(undefined, b.dataset.line); });
$("removeEcho").addEventListener("click", () => onRemoveButton());
$("loginBtn").addEventListener("click", () => showLoginPrompt());
$("again").addEventListener("click", () => tryForPar());
$("copy").addEventListener("click", () => void copyShare());
$("replayBtn").addEventListener("click", () => startReplay());
$("miniWrap").addEventListener("click", () => skipReplay());
$("retry").addEventListener("click", () => void load());
$("retrySubmit").addEventListener("click", () => { $("retrySubmit").hidden = true; void finish(); });
muteBtn.addEventListener("click", () => {
  audio.setMuted(!audio.muted);
  muteBtn.setAttribute("aria-pressed", String(!audio.muted));
  muteBtn.setAttribute("aria-label", audio.muted ? "Sound is off: turn on" : "Sound is on: turn off");
  muteBtn.classList.toggle("on", !audio.muted);
});

// ---------- load ----------
/** Offline (critique §4): the vault's walls at .3 and one lantern flickering, not a blank box. */
function showError() {
  setScreen("error");
  renderHead();
  try {
    const v = vault ?? generateDay(head?.post ?? 1, 0).vault;
    board.setVault(v);
    board.drawLight([]);
    board.drawMarkers(null, null);
    board.drawPlayer(null, false);
    board.drawWalkers([]);
    board.clearGhosts();
    // one lantern on the floor tile nearest the board's centre
    let best = -1;
    for (let i = 0; i < 49; i++) if (!v.walls[i] && i !== v.door && (best < 0 || Math.abs(i - 24) < Math.abs(best - 24))) best = i;
    board.glowAt("err", best, 1, true);
    board.svg.classList.add("offline");
  } catch { /* the skeleton stays */ }
}
/** How long the first screen waits for the server before drawing the vault from the client-side generator. */
const EARLY_WAIT_MS = 500;
/** The post's own number and date (Devvit postData), known before any network call. */
function postFacts(): { n: number; date: string; gen: number } | null {
  try {
    const d = context?.postData as { n?: unknown; date?: unknown; gen?: unknown } | undefined;
    if (d && Number.isInteger(d.n) && (d.n as number) >= 1 && typeof d.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
      const gen = Number.isInteger(d.gen) && (d.gen as number) >= 1 && (d.gen as number) <= GEN_CURRENT ? (d.gen as number) : 1;
      return { n: d.n as number, date: d.date, gen };
    }
  } catch { /* outside Reddit */ }
  return null;
}

/** Draws the vault and the night watch at once from the client-side core (the same generator the server runs),
 *  so the first screen is never a blank board; the server's state (votes, names, your result) swaps in after. */
function showEarly(): boolean {
  const f = postFacts();
  if (!f) return false;
  try {
    const wd = weekdayOf(f.date);
    const day = generateDay(f.n, wd, f.gen);
    head = { post: f.n, weekday: WEEKDAYS[wd].name };
    const tw = day.knobs.twist ? twistFor(wd) : null;
    earlyTwist = tw ? { id: tw.id, name: tw.name, rule: tw.rule } : null;
    vault = day.vault;
    applyRoster(day.v0, day.v0.walkers.map((w) => ({ seat: w.seat, kind: w.kind, name: null, captain: false, card: null })));
    board.setVault(vault);
    showAttract();
    return true;
  } catch {
    return false;
  }
}

async function load() {
  board.svg.classList.remove("offline");
  board.glowAt("err", null);
  // round 12: the state request goes out first and the loading screen paints before the early draw, since the
  // generator can take a few hundred ms on a slow phone (dev/forks.ts p95); the server's state replaces it anyway
  let ok!: (v: boolean) => void;
  stateReady = new Promise<boolean>((r) => (ok = r));
  const req = track(api<StateResponse>("/api/state"));
  const wasLoading = screen === "loading";
  if (wasLoading) await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  // generator 4 tries more dice per day: the board is drawn from the client's own generator only when
  // the server has not answered within EARLY_WAIT_MS, so a phone never spends that time when the network is quick
  const answered = wasLoading && await Promise.race([
    req.then(() => true, () => true),
    new Promise<boolean>((r) => window.setTimeout(() => r(false), EARLY_WAIT_MS)),
  ]);
  const early = wasLoading && !answered && showEarly();
  if (!early) setScreen("loading");
  try {
    st = await req;
  } catch {
    ok(false);
    stopAttract();
    showError();
    return;
  }
  thievesShown ??= st.thieves;
  const before = roster ? rosterSignature(roster) : "";
  const sameVault = vault !== null && vault.door === st.vault.door && vault.gem === st.vault.gem && Array.from(vault.walls).join("") === st.vault.walls.join("");
  if (!sameVault) vault = vaultFrom(st.vault);
  applyRoster(st.roster, st.labels);
  ok(true);
  if (st.end) {
    if (!sameVault) board.setVault(vault!);
    renderStrip();
    showEnd(st.end);
  } else if (early && screen === "attract" && sameVault) {
    // swap the server's watch in quietly: names, the Captain, return lines; restart the loop only if the roster moved
    renderHead();
    renderStrip(true);
    renderLegend();
    renderYday();
    renderDayLink();
    if (rosterSignature(st.roster) !== before) startAttract();
  } else if (screen === "attract" || screen === "loading" || screen === "error") {
    board.setVault(vault!);
    showAttract();
  }
}

// ---------- how to play and past days ----------
/** True once the how-to was shown in this visit: the first-run status hint then shows for the first steps too. */
let rulesThisVisit = false;
let afterRules: (() => void) | null = null;
let rulesFrom: HTMLElement | null = null;
let howtoOpenedAt = 0;
const howto = $("howto");
/** Before the first move of a first visit (the first-run hint not yet seen), and from "?" at any time. */
function openHowto(then: (() => void) | null = null) {
  afterRules = then;
  rulesFrom = document.activeElement as HTMLElement | null;
  rulesThisVisit = true;
  const prev = st?.prevUrl ?? null;
  $("howtoPrev").hidden = !prev;
  howto.hidden = false;
  howtoOpenedAt = Date.now();
  // round 13 (user-sim): the guard looked like a dead button; Got it shows it is not ready yet, then wakes up
  const ok = $("howtoOk");
  ok.setAttribute("aria-disabled", "true");
  ok.classList.add("wait");
  window.setTimeout(() => { ok.removeAttribute("aria-disabled"); ok.classList.remove("wait"); }, HOWTO_GUARD_MS);
  // the card opens at its top (round 6: focusing Got it scrolled the title away on 320x480)
  $("howtoOk").focus({ preventScroll: true });
  howto.querySelector(".howto-card")!.scrollTop = 0;
}
function closeHowto() {
  if (howto.hidden) return false;
  howto.hidden = true;
  // no new storage key: the first-run hint's own key also marks the how-to as seen
  store.set("tc:hinted", "1");
  const then = afterRules;
  afterRules = null;
  if (then) then();
  else rulesFrom?.focus?.();
  return true;
}
/** The rules come before the first move for first-time players only. A player counts as
 *  returning when this browser has seen the how-to, or when the server already knows them (they broke in on this
 *  post, or hold a streak, a best or an end card), so a returning player on a new device starts on the first tap too. */
const playedBefore = () => !!st && (st.frozen || st.me.bestStreak > 0 || st.me.best !== null || st.end !== null);
const firstVisit = () => !store.get("tc:hinted") && !rulesThisVisit && !playedBefore();
function openPost(url: string | null | undefined) {
  if (!url) return;
  // the preview has no Reddit: it opens that day's preview post instead (round 7: the link looked dead there)
  if (PREVIEW) {
    const n = /preview(\d+)\/$/.exec(url)?.[1];
    if (n) { const u = new URL(location.href); u.searchParams.set("day", n); location.href = u.toString(); }
    return;
  }
  navigateTo(url);
}
/** The end card's countdown line ends with a link to the day before, or to today's vault on an archive post. */
function renderDayLink() {
  const link = $("dayLink");
  const today = st?.todayUrl ?? null, prev = st?.prevUrl ?? null;
  // short, so the countdown line stays one line at 296 px
  link.textContent = today ? "Play today" : prev ? "Play yesterday" : "";
  link.hidden = !today && !prev;
  // the landing line: "New vault every day · Play yesterday" (review round 6: the landing had no daily cue)
  const l2 = $("landDay");
  l2.textContent = today ? "Play today" : prev ? "Play yesterday" : "";
  l2.hidden = !today && !prev;
}
$("help").addEventListener("click", () => openHowto());
$("howtoOk").addEventListener("click", () => { if (Date.now() - howtoOpenedAt >= HOWTO_GUARD_MS) closeHowto(); });
$("howtoPrev").addEventListener("click", () => { closeHowto(); openPost(st?.prevUrl); });
$("dayLink").addEventListener("click", () => openPost(st?.todayUrl ?? st?.prevUrl));
$("landDay").addEventListener("click", () => openPost(st?.todayUrl ?? st?.prevUrl));
// a tap beside the card no longer closes it (the rules were skipped by accident); Got it or Escape does
howto.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeHowto(); }
  // focus stays in the dialog
  if (e.key === "Tab") {
    const f = [...howto.querySelectorAll<HTMLElement>("button:not([hidden])")];
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }
});

// ---------- test hook (user-sim, playtesters, judge-sim) ----------
declare global { interface Window { __game: unknown } }
const DIRS: Record<string, Move> = { U: "U", R: "R", D: "D", L: "L", W: "W", up: "U", right: "R", down: "D", left: "L", wait: "W" };
window.__game = {
  state() {
    const w = world, r = run;
    return {
      screen, lastEvent, post: st?.post ?? null, weekday: st?.weekday ?? null, archive: st?.archive ?? null,
      loggedIn: st?.me.loggedIn ?? false, version: st?.version ?? null, par: roster?.par ?? null,
      t: r?.t ?? 0, pos: r?.pos ?? null, gem: r?.gem ?? false, moves: r?.moves ?? "", spots: r?.spots ?? 0, escaped: r?.escaped ?? false,
      /** The "Seen N×" counter (same as spots); `spotting` is true while a catch is on screen. */
      seen: r?.spots ?? 0, spotting: spotting !== null, thieves: thievesShown,
      /** The run log the escape submits (U R D L W, X = restart). */
      log: r?.log ?? "",
      door: vault?.door ?? null, gemCell: vault?.gem ?? null,
      options: w && r ? optionsFor(w, r).map((o) => ({ move: o.move, to: o.to })) : [],
      /** The guards now: cell, facing (0 up … 3 left) and the tiles they light now (the board's glow). */
      walkers: w && r ? walkersAt(w, r.t).map((v) => ({ seat: v.seat, kind: v.kind, cell: v.cell, face: v.face, light: v.light, label: seatName(v.seat) })) : [],
      lit: w && r ? litAt(w, r.t) : [],
      end: st?.end ?? null, echo: st?.me.echo ?? null, streak: st?.me.streak ?? 0,
      /** The day's twist ({id, name, rule} or null) and whether the lanterns are dark after your next step. */
      twist: twistInfo(), darkNext: w && r ? darkAt(w, r.t + 1) : false,
      /** The calling-card picker: open, and the card it holds. */
      picking, card,
      /** The status line under the board (the first-run hint, the tick line or the spotted bubble). */
      status: statusEl.textContent ?? "",
      /** The how-to-play dialog is open; its text. */
      howto: !howto.hidden, howtoText: howto.hidden ? "" : (howto.textContent ?? "").replace(/\s+/g, " ").trim(),
      /** Links to the day before and (on an archive post) to today's vault. */
      prevUrl: st?.prevUrl ?? null, todayUrl: st?.todayUrl ?? null,
    };
  },
  /** "Break in", as a tap does: on a first visit the how-to opens first and `start` returns "howto" (then call
   *  `gotIt`); otherwise resolves when play has started. */
  async start() {
    if (screen === "end") { tryForPar(); return screen; }
    if (firstVisit()) { openHowto(() => void breakIn()); return "howto"; }
    await breakIn();
    return screen;
  },
  /** "Got it" on the how-to (continues to play when it was opened by Break in); resolves when play has started. */
  async gotIt() { howtoOpenedAt = 0; const was = closeHowto(); await stateReady; await new Promise((r) => setTimeout(r, 50)); await pending; return was ? screen : "no-howto"; },
  /** The "?" button. */
  help() { openHowto(); return !howto.hidden; },
  /** Taps the guard standing on `cell` (its name and what it can do next); false if none is there. */
  tapWalker(cell: number) {
    if (screen !== "play" || !world || !run) return false;
    const idx = walkersAt(world, run.t).findIndex((w) => w.cell === cell);
    if (idx < 0) return false;
    showGuard(idx);
    return true;
  },
  move(dir: string) { const m = DIRS[dir]; return m ? act(m) : "bad-direction"; },
  wait() { return act("W"); },
  restart() { return act("restart"); },
  skipAnimations(on = true) { animOn = !on; app.classList.toggle("no-anim", !!on); return animOn; },
  /** Resolves when the last network call (start, submit, echo) is done. */
  idle() { return pending.then(() => screen); },
  /** Posts the echo with `card` ({emblem, line} ids), else the picker's card, else a random one. */
  postEcho(c?: CallingCard) { return postEcho(c); },
  /** Opens the calling-card picker on the end card (false when posting is not possible). */
  openPicker() { return openPicker(); },
  /** Picks an emblem and/or line by id in the picker; returns the card. */
  pick(emblem?: string, line?: string) { return pickCard(emblem, line); },
  closePicker() { closePicker(); return picking; },
  /** Removes the echo at once (the button itself takes two taps). */
  removeEcho() { return removeEcho(); },
  ...(PREVIEW ? {
    /** A post number, or a weekday name ("monday"): the latest post on that weekday. */
    setDay(n: number | string) {
      const u = new URL(location.href);
      u.searchParams.set("day", String(n));
      location.href = u.toString();
    },
  } : {}),
};

if (PREVIEW) {
  const theme = new URLSearchParams(location.search).get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
}
void load();
