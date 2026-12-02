// @ts-nocheck: Playwright is not a project dependency (dev tool, run from the global install).
// Screenshots of the local preview through window.__game (npm run preview must be running on PORT).
// Usage: node dev/shots.ts <outDir>   (needs Playwright; uses the global install if the project has none)
// Takes 360×560 light and dark shots of the first screen, the how-to full screen (first visit and the "?" button),
// mid-play, a tapped guard (its name and what it does next in the status line), caught (mid-animation and back on the
// door) and the end card with its calling-card picker, plus 700×560, the logged-out end card, the
// error state, Monday, and the twist days (Two-faced Thursday, Flicker Friday on a "lanterns dark next step" tick).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { rosterWorld, solve, optionsFor, seenBy, newRun, stepRun, type Vault } from "../src/core/index.ts";
import type { StateResponse } from "../src/shared/api.ts";

const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require("/opt/node-tools/node_modules/playwright"); }
const PORT = process.env.PORT ?? "5173";
const out = process.argv[2] ?? "shots";
const DAY = process.env.DAY ?? "12";
mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base = (user: string) => `http://localhost:${PORT}/?user=${user}&day=${DAY}`;

async function stateFor(user: string): Promise<StateResponse> {
  const r = await fetch(`http://localhost:${PORT}/api/state?user=${user}&day=${DAY}`);
  return (await r.json()) as StateResponse;
}

const browser = await pw.chromium.launch();
for (const theme of ["light", "dark"] as const) {
  const user = `t2_shot_${theme}_${Date.now() % 100000}`;
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: theme, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.goto(base(user));
  await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  await sleep(2900);
  await page.screenshot({ path: `${out}/${theme}-360-1-first.png` });
  await page.evaluate(() => (window as any).__game.skipAnimations(true));
  // a first visit: the how-to opens before the first move
  if ((await page.evaluate(() => (window as any).__game.start())) === "howto") {
    await page.screenshot({ path: `${out}/${theme}-360-1b-howto.png` });
    await page.evaluate(() => (window as any).__game.gotIt());
  }
  await page.screenshot({ path: `${out}/${theme}-360-2-tick0-hint.png` });
  // the frozen roster the player faces, solved locally
  const st = await stateFor(user);
  const v: Vault = { ...st.vault, walls: Uint8Array.from(st.vault.walls) };
  const w = rosterWorld(v, st.roster);
  const sol = solve(w)!;
  // mid-play: the latest prefix (at most half the route) that has a step into the light, so the catch shot follows it
  let run = newRun(w);
  const prefixes: { k: number; bad: string | null }[] = [];
  for (let k = 0; k <= sol.moves.length - 2; k++) {
    const bad = optionsFor(w, run).find((o) => o.to >= 0 && o.move !== "W" && seenBy(w, run.t, run.pos, o.to));
    prefixes.push({ k, bad: bad ? bad.move : null });
    run = stepRun(w, run, sol.moves[k] as any).state;
  }
  const limit = Math.floor(sol.moves.length / 2) + 2;
  const pick = [...prefixes].reverse().find((p) => p.k >= 2 && p.k <= limit && p.bad) ?? prefixes.find((p) => p.bad) ?? { k: 2, bad: null };
  const half = pick.k;
  for (const m of sol.moves.slice(0, half)) await page.evaluate((m) => (window as any).__game.move(m), m);
  await page.screenshot({ path: `${out}/${theme}-360-3-midplay.png` });
  // tap a guard: its name and "next it steps ahead or turns a quarter" in the status line (no route)
  const cell = await page.evaluate(() => (window as any).__game.state().walkers[0]?.cell ?? -1);
  if (cell >= 0 && (await page.evaluate((c) => (window as any).__game.tapWalker(c), cell))) {
    await page.screenshot({ path: `${out}/${theme}-360-3b-guard-tapped.png` });
    console.log(theme, "guard tapped, status:", await page.evaluate(() => (window as any).__game.state().status));
  }
  // the how-to full screen from the "?" button (closes only with Got it or Escape)
  if (await page.evaluate(() => (window as any).__game.help())) {
    await sleep(150);
    await page.screenshot({ path: `${out}/${theme}-360-3c-howto-full.png` });
    await page.evaluate(() => (window as any).__game.gotIt());
  }
  if (pick.bad) {
    // with animations on: the step into the light, the beam flash and the ✕, before the run goes back to the door
    await page.evaluate(() => (window as any).__game.skipAnimations(false));
    await page.evaluate((m) => (window as any).__game.move(m), pick.bad);
    await sleep(380);
    const mid = await page.evaluate(() => (window as any).__game.state());
    await page.screenshot({ path: `${out}/${theme}-360-4a-spotted-mid-animation.png` });
    await page.waitForFunction(() => !(window as any).__game.state().spotting, null, { timeout: 3000 });
    await sleep(250);
    await page.screenshot({ path: `${out}/${theme}-360-4b-caught-back-on-door.png` });
    console.log(theme, "mid-animation", JSON.stringify({ spotting: mid.spotting, seen: mid.seen, t: mid.t }));
    await page.evaluate(() => (window as any).__game.skipAnimations(true));
  } else console.warn("no catching step on the route for", theme);
  // after a catch the run is back on the door at t = 0: replay the whole route; with no catch, carry on from `half`
  for (const m of sol.moves.slice(pick.bad ? 0 : half)) await page.evaluate((m) => (window as any).__game.move(m), m);
  await page.evaluate(() => (window as any).__game.idle());
  await page.waitForFunction(() => (window as any).__game.state().screen === "end");
  await page.screenshot({ path: `${out}/${theme}-360-5-end.png` });
  // the replay running: the payoff line's box is held by a muted placeholder, so nothing below moves when it lands
  {
    const box = () => page.evaluate(() => { const r = document.getElementById("postEcho")!.getBoundingClientRect(); return Math.round(r.top); });
    const after = await box();
    await page.evaluate(() => (window as any).__game.skipAnimations(false));
    await page.click("#replayBtn");
    await sleep(1600);
    await page.screenshot({ path: `${out}/${theme}-360-5c-end-replaying.png` });
    const during = await box();
    console.log(theme, "end card: Post my echo top during the replay", during, "after", after, during === after ? "OK (no jump)" : "JUMP");
    await page.evaluate(() => (window as any).__game.skipAnimations(true));
    await page.click("#replayBtn");
  }
  // the calling-card picker in place of the replay (emblem and line preselected at random; fixed here for the shot)
  if (await page.evaluate(() => (window as any).__game.openPicker())) {
    await page.evaluate(() => (window as any).__game.pick("fox", "nice-try"));
    await page.screenshot({ path: `${out}/${theme}-360-5d-picker.png` });
    await page.setViewportSize({ width: 700, height: 560 });
    await sleep(150);
    await page.screenshot({ path: `${out}/${theme}-700-5d-picker.png` });
    await page.setViewportSize({ width: 360, height: 560 });
    await page.evaluate(() => (window as any).__game.closePicker());
  }
  if (theme === "light") {
    await page.evaluate(() => (window as any).__game.postEcho({ emblem: "fox", line: "nice-try" }));
    await page.screenshot({ path: `${out}/${theme}-360-5b-end-posted.png` });
    const posted = await page.evaluate(() => (window as any).__game.state().echo);
    await page.evaluate(() => (window as any).__game.removeEcho());
    const removed = await page.evaluate(() => (window as any).__game.state().echo);
    console.log("echo posted", JSON.stringify(posted), "after remove", JSON.stringify(removed));
  }
  // the 700 px expanded end card for the same player
  await page.setViewportSize({ width: 700, height: 560 });
  await sleep(200);
  await page.evaluate(() => (window as any).__game.skipAnimations(true));
  await page.click("#replayBtn");
  await page.screenshot({ path: `${out}/${theme}-700-5-end.png` });
  // and the 700 px first screen + play for a fresh player
  const p2 = await ctx.newPage();
  await p2.setViewportSize({ width: 700, height: 560 });
  await p2.goto(base(`${user}_w`));
  await p2.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  await sleep(2900);
  await p2.screenshot({ path: `${out}/${theme}-700-1-first.png` });
  await p2.evaluate(() => (window as any).__game.skipAnimations(true));
  if ((await p2.evaluate(() => (window as any).__game.start())) === "howto") await p2.evaluate(() => (window as any).__game.gotIt());
  for (const m of sol.moves.slice(0, 3)) await p2.evaluate((m) => (window as any).__game.move(m), m);
  await p2.screenshot({ path: `${out}/${theme}-700-3-midplay.png` });
  await ctx.close();
}
// logged out and error states (light)
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: "light", deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(base("anon"));
  await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  await page.evaluate(() => (window as any).__game.skipAnimations(true));
  if ((await page.evaluate(() => (window as any).__game.start())) === "howto") await page.evaluate(() => (window as any).__game.gotIt());
  const st = await stateFor("anon");
  const w = rosterWorld({ ...st.vault, walls: Uint8Array.from(st.vault.walls) }, st.roster);
  for (const m of solve(w)!.moves) await page.evaluate((m) => (window as any).__game.move(m), m);
  await page.evaluate(() => (window as any).__game.idle());
  await page.screenshot({ path: `${out}/light-360-6-end-loggedout.png` });
  await page.route("**/api/state", (r) => r.abort());
  await page.reload();
  await page.waitForFunction(() => (window as any).__game?.state().screen === "error");
  await page.screenshot({ path: `${out}/light-360-7-error.png` });
  await ctx.close();
}
// review round 1, item 4: a real tap on the threshold 300 ms after the Break in click moves (t = 1), with
// animations on; a double tap on that tile right after adds no Wait
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: "light", deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  // a returning browser (it has seen the rules): Break in starts play at once; a first visit reads the rules first
  await page.addInitScript(() => { try { localStorage.setItem("tc:hinted", "1"); } catch { /* private mode */ } });
  await page.goto(base(`t2_shot_intro_${Date.now() % 100000}`));
  await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  const threshold = (await stateFor("anon")).vault.threshold;
  await page.click("#breakIn");
  await sleep(300);
  await page.click(`.cell[data-i="${threshold}"]`, { force: true });
  await sleep(700);
  const a = await page.evaluate(() => { const s = (window as any).__game.state(); return { screen: s.screen, t: s.t, moves: s.moves }; });
  console.log("intro: tap at 300 ms", JSON.stringify(a), a.t === 1 ? "OK" : "FAIL");
  // a double tap (two taps 100 ms apart) on the next tile: one step, no Wait
  const s1 = await page.evaluate(() => (window as any).__game.state());
  const iw = rosterWorld({ ...(await stateFor("anon")).vault, walls: Uint8Array.from((await stateFor("anon")).vault.walls) }, (await stateFor("anon")).roster);
  const next = s1.options.find((o: any) => o.move !== "W" && o.to >= 0 && !seenBy(iw, s1.t, s1.pos, o.to))?.to ?? -1;
  if (next >= 0) {
    await page.click(`.cell[data-i="${next}"]`);
    await sleep(100);
    await page.click(`.cell[data-i="${next}"]`);
    await sleep(600);
    const b = await page.evaluate(() => { const s = (window as any).__game.state(); return { t: s.t, moves: s.moves }; });
    console.log("double tap on a tile", JSON.stringify(b), b.t === 2 && !/W/.test(b.moves) ? "OK (one step, no Wait)" : "FAIL");
  }
  await ctx.close();
}
// Monday (weekday names work in ?day=): the first screen and tick 0 with the hint
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: "light", deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/?user=t2_shot_mon_${Date.now() % 100000}&day=monday`);
  await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  await sleep(2900);
  await page.screenshot({ path: `${out}/light-360-8-monday-first.png` });
  await page.evaluate(() => (window as any).__game.skipAnimations(true));
  if ((await page.evaluate(() => (window as any).__game.start())) === "howto") await page.evaluate(() => (window as any).__game.gotIt());
  await page.screenshot({ path: `${out}/light-360-9-monday-tick0.png` });
  console.log("monday", JSON.stringify(await page.evaluate(() => { const s = (window as any).__game.state(); return { post: s.post, weekday: s.weekday, par: s.par, thieves: s.thieves, options: s.options.filter((o: any) => o.to >= 0) }; })));
  await ctx.close();
}
// the twist days: the first screen names the twist and its rule; Friday marks a dark tick during play
for (const [day, theme] of [["thursday", "light"], ["friday", "dark"], ["friday", "light"]] as const) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: theme, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  const user = `t2_shot_${day}_${theme}_${Date.now() % 100000}`;
  await page.goto(`http://localhost:${PORT}/?user=${user}&day=${day}`);
  await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
  await sleep(1200);
  await page.screenshot({ path: `${out}/${theme}-360-10-${day}-first.png` });
  await page.evaluate(() => (window as any).__game.skipAnimations(true));
  if ((await page.evaluate(() => (window as any).__game.start())) === "howto") await page.evaluate(() => (window as any).__game.gotIt());
  const s0 = await page.evaluate(() => (window as any).__game.state());
  const r = await fetch(`http://localhost:${PORT}/api/state?user=${user}&day=${s0.post}`);
  const st = (await r.json()) as StateResponse;
  const w = rosterWorld({ ...st.vault, walls: Uint8Array.from(st.vault.walls) }, st.roster);
  const sol = solve(w)!;
  // walk the solver route until the lanterns go dark after the next step (Friday), or 3 steps (Thursday)
  for (const m of sol.moves) {
    const s = await page.evaluate(() => (window as any).__game.state());
    if (day === "friday" ? s.darkNext && s.t > 0 : s.t >= 3) break;
    await page.evaluate((m) => (window as any).__game.move(m), m);
  }
  const s1 = await page.evaluate(() => (window as any).__game.state());
  console.log(day, theme, JSON.stringify({ twist: s1.twist?.name, t: s1.t, darkNext: s1.darkNext, status: s1.status }));
  await page.screenshot({ path: `${out}/${theme}-360-11-${day}-play.png` });
  await ctx.close();
}
// offline, dark
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 560 }, colorScheme: "dark", deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.route("**/api/state", (r) => r.abort());
  await page.goto(base("anon"));
  await page.waitForFunction(() => (window as any).__game?.state().screen === "error");
  await sleep(300);
  await page.screenshot({ path: `${out}/dark-360-7-error.png` });
  await ctx.close();
}
await browser.close();
console.log("shots in", out);
