// Load test for the local preview (dev only): parallel players, rapid moves, archive days, odd requests.
// Usage: PORT=5173 node dev/hammer.ts [players=40] [rounds=3]
import { rosterWorld, solve, seenLog, type Vault } from "../src/core/index.ts";
import type { StateResponse } from "../src/shared/api.ts";

const PORT = process.env.PORT ?? "5173";
const players = Number(process.argv[2] ?? 40), rounds = Number(process.argv[3] ?? 3);
const base = `http://localhost:${PORT}`;
const get = (p: string, ref?: string) => fetch(base + p, { headers: ref ? { referer: ref } : {} });
const post = (p: string, body: unknown, ref?: string) => fetch(base + p, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...(ref ? { referer: ref } : {}) } });
let ok = 0, bad = 0;
const errs = new Map<string, number>();
async function player(i: number, r: number) {
  const day = [12, 11, 7, 3, 1, 20, 13, 40, "monday", "sun"][(i + r) % 10];
  const user = i % 7 === 0 ? "anon" : `t2_h${r}_${i}`;
  const q = `user=${user}&day=${day}`;
  const ref = `${base}/?${q}`;
  try {
    const st = (await (await get(`/api/state?${q}`)).json()) as StateResponse;
    if (st.type !== "state") throw new Error("state " + JSON.stringify(st).slice(0, 80));
    await post("/api/start", {}, ref);
    const v: Vault = { ...st.vault, walls: Uint8Array.from(st.vault.walls) };
    const w = rosterWorld(v, st.roster);
    const sol = solve(w)!;
    const log = seenLog(w, sol.moves, 2) ?? sol.moves;
    // bad submits (not an escape, bad json, oversize), then the escape seen twice, all at once
    await Promise.all([
      post("/api/submit", { log: "UUUU" }, ref), post("/api/submit", "{bad json", ref), post("/api/submit", { log: "X".repeat(2001) }, ref),
      post("/api/submit", { log }, ref), post("/api/submit", { log }, ref),
      get(`/api/state?${q}`), get("/nope.js"), get("/../../etc/passwd"),
      ...(process.env.ODD ? [fetch(base + "/api/state", { headers: { referer: "::not a url::" } })] : []),
    ]);
    await post("/api/echo", {}, ref);
    await Promise.all([post("/api/echo/remove", {}, ref), post("/api/echo", {}, ref), get(`/api/state?${q}`)]);
    ok++;
  } catch (e) {
    bad++;
    const k = String((e as Error).message ?? e).slice(0, 120);
    errs.set(k, (errs.get(k) ?? 0) + 1);
  }
}
for (let r = 0; r < rounds; r++) await Promise.all(Array.from({ length: players }, (_, i) => player(i, r)));
console.log(`ok ${ok} failed ${bad}`, [...errs]);
