// @ts-nocheck: Playwright is not a project dependency (dev tool, run from the global install).
// the end card must show the run just played. Plays a clean solver escape, then a slower one
// (waits added) and one caught once (back on the door, then the route again from the start), and prints and screenshots each end card. Needs `npm run preview` on PORT.
// Usage: node dev/endcheck.ts <outDir>
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { rosterWorld, solve, replayRoute, seenBy, stepCell, MOVES, RUN_LOG_MAX, type Vault } from "../src/core/index.ts";

const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require("/opt/node-tools/node_modules/playwright"); }
const PORT = process.env.PORT ?? "5173";
const out = process.argv[2] ?? "endcheck";
mkdirSync(out, { recursive: true });
const user = `t2_end_${Date.now() % 100000}`;
const browser = await pw.chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 560 } });
await page.goto(`http://localhost:${PORT}/?user=${user}&day=12`);
await page.waitForFunction(() => (window as any).__game?.state().screen === "attract");
await page.evaluate(() => (window as any).__game.skipAnimations(true));
if ((await page.evaluate(() => (window as any).__game.start())) === "howto") await page.evaluate(() => (window as any).__game.gotIt());
const st = await (await fetch(`http://localhost:${PORT}/api/state?user=${user}&day=12`)).json();
const v: Vault = { ...st.vault, walls: Uint8Array.from(st.vault.walls) };
const w = rosterWorld(v, st.roster);
const fast = solve(w)!.moves;
let slow = fast;
// a clean escape a few ticks longer: waits or a step out and back inserted somewhere
const detours = ["WW", "W", "WWW", "UD", "DU", "LR", "RL", "UDW", "LRW"];
search: for (const d of detours) for (let i = 0; i <= fast.length; i++) {
  const m = fast.slice(0, i) + d + fast.slice(i);
  if (replayRoute(w, m, RUN_LOG_MAX).ok) { slow = m; break search; }
}
const stepOf = (c: number, d: string) => stepCell(w.vault.walls, c, MOVES.indexOf(d as any));
const runs = [["1-clean", fast, 0], ["2-slower", slow, 0], ["3-seen", fast, 1]] as const;
for (const [name, moves, seen] of runs) {
  if (name !== "1-clean") {
    await page.evaluate(() => (window as any).__game.start());
    await page.waitForFunction(() => (window as any).__game.state().screen === "play" && (window as any).__game.state().t === 0);
    console.log(name, "retry status:", await page.evaluate(() => (window as any).__game.state().status));
    await page.screenshot({ path: `${out}/retry-${name}.png` });
  }
  // seen N times: each time walk the route to the first step the roster world says is caught, take it (back on the door
  // at t = 0), then play the whole route again from the start
  let spotted = 0;
  const walkTo = async (k: number) => { for (const m of moves.slice(0, k)) await page.evaluate((m) => (window as any).__game.move(m), m); };
  while (spotted < seen) {
    let cell = w.vault.door, hit: string | null = null, k = 0;
    for (; k < moves.length && !hit; k++) {
      const bad = ["U", "R", "D", "L"].find((d) => { const to = stepOf(cell, d); return to >= 0 && seenBy(w, k, cell, to); });
      if (bad) hit = bad; else cell = stepOf(cell, moves[k]);
    }
    if (!hit) break;
    await walkTo(k - 1);
    await page.evaluate((b) => (window as any).__game.move(b), hit);
    spotted++;
    await page.waitForFunction(() => !(window as any).__game.state().spotting);
  }
  await walkTo(moves.length);
  await page.waitForFunction(() => (window as any).__game.state().screen === "end", null, { timeout: 15000 });
  await page.evaluate(() => (window as any).__game.idle());
  await page.waitForTimeout(300);
  const card = await page.evaluate(() => ({ h: document.getElementById("endResult")!.textContent, sub: document.getElementById("endSub")!.textContent, rank: document.getElementById("rank")!.hidden ? "" : document.getElementById("rank")!.textContent }));
  console.log(name, `${moves.length} moves, seen ${spotted}:`, JSON.stringify(card));
  await page.screenshot({ path: `${out}/end-${name}.png` });
}
await page.reload();
await page.waitForFunction(() => (window as any).__game?.state().screen === "end");
console.log("reload:", await page.evaluate(() => document.getElementById("endResult")!.textContent));
await browser.close();
