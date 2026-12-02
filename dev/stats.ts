// node dev/stats.ts [posts=200]: per weekday, over posts 1..N, the par distribution (par - base), the cautious
// and naive bot outcomes, the gem-open share of roster v0, the hand-made/procedural layout split and, on the twist
// days, how often the twist changes the solver's plan. Post p is played on weekday (p - 1) mod 7 unless --all is
// given, in which case every post is generated for every weekday. The last line checks layout repeats: the closest
// two posts sharing a map (up to symmetry), for every weekday the series could start on.
// The cautious bot reasons about where the light can fall next and is never caught: its score (ticks + seen) is its
// ticks. "over par" below is therefore the careful player's tick cost alone; a human adds one per time caught.
import {
  generateDay, rosterWorld, solve, gemOpen, naiveRoute, playRoute, cautiousBot, replayRoute, layoutKey, WEEKDAYS, LAYOUT_NO_REPEAT,
  type Day, type Weekday,
} from "../src/core/index.ts";

const args = process.argv.slice(2);
const POSTS = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
const ALL = args.includes("--all");

interface Row { n: number; deltas: Record<number, number>; pars: Record<number, number>; caut: number; cautOver: number[]; naiveSeen: number; naiveAt: number[]; gemShare: number[]; gemMin: number; attempts: number; fallback: number; ms: number; hand: number; twistMatters: number }
const rows: Row[] = WEEKDAYS.map(() => ({ n: 0, deltas: {}, pars: {}, caut: 0, cautOver: [], naiveSeen: 0, naiveAt: [], gemShare: [], gemMin: 1, attempts: 0, fallback: 0, ms: 0, hand: 0, twistMatters: 0 }));
const made = new Map<string, Day>();
const bump = (m: Record<number, number>, k: number) => { m[k] = (m[k] ?? 0) + 1; };
const hist = (m: Record<number, number>) => Object.keys(m).map(Number).sort((a, b) => a - b).map((k) => `${k}:${m[k]}`).join(" ");
const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(0)}%`;

const t0 = performance.now();
for (let post = 1; post <= POSTS; post++) {
  const days: Weekday[] = ALL ? [0, 1, 2, 3, 4, 5, 6] : [((post - 1) % 7) as Weekday];
  for (const wd of days) {
    const s = performance.now();
    const day = generateDay(post, wd);
    made.set(`${post}:${wd}`, day);
    const r = rows[wd];
    r.ms += performance.now() - s;
    if (day.layoutKind === "hand") r.hand++;
    if (day.knobs.twist) {
      // the twist mattered when the twist-free plan is not a clean escape of the same par in the twist world
      const plain = solve(rosterWorld(day.vault, { ...day.v0, twist: undefined }));
      const w0 = rosterWorld(day.vault, day.v0);
      if (!plain || plain.par !== day.v0.par || !replayRoute(w0, plain.moves).ok) r.twistMatters++;
    }
    const w = rosterWorld(day.vault, day.v0);
    const par = solve(w)!.par;
    r.n++;
    r.attempts += day.attempts;
    if (day.fallback) r.fallback++;
    bump(r.deltas, par - day.vault.base);
    bump(r.pars, par);
    const c = cautiousBot(w);
    if (c.escaped) { r.caut++; r.cautOver.push(c.ticks - par); }
    const nv = playRoute(w, naiveRoute(day.vault));
    if (nv.seen) { r.naiveSeen++; r.naiveAt.push(nv.at); }
    const g = gemOpen(w);
    r.gemShare.push(g.unlit / g.P);
    r.gemMin = Math.min(r.gemMin, g.unlit / g.P);
  }
}
const total = performance.now() - t0;

console.log(`Turncoat core stats · posts 1..${POSTS}${ALL ? " × every weekday" : " (post p on weekday (p-1) mod 7)"} · ${total.toFixed(0)} ms`);
WEEKDAYS.forEach((kn, wd) => {
  const r = rows[wd];
  if (!r.n) return;
  const gemMean = r.gemShare.reduce((a, b) => a + b, 0) / r.n;
  console.log(
    `${kn.name}${kn.twist ? ` [${kn.twist}]` : ""} (n=${r.n}, k=${kn.k}, B=${kn.beam}, band ${kn.band[0]}-${kn.band[1]}): ` +
    `par-base ${hist(r.deltas)} | par ${hist(r.pars)} | cautious escapes ${pct(r.caut, r.n)} (median +${median(r.cautOver)} over par; ` +
    `+0 ${pct(r.cautOver.filter((d) => d === 0).length, r.n)}, +1 ${pct(r.cautOver.filter((d) => d === 1).length, r.n)}, ` +
    `+2..4 ${pct(r.cautOver.filter((d) => d >= 2 && d <= 4).length, r.n)}, +5+ ${pct(r.cautOver.filter((d) => d >= 5).length, r.n)}) | ` +
    `naive seen ${pct(r.naiveSeen, r.n)} (median move ${median(r.naiveAt)}, max ${Math.max(...r.naiveAt)}) | ` +
    `gem open mean ${(100 * gemMean).toFixed(0)}% min ${(100 * r.gemMin).toFixed(0)}% | ` +
    `layouts hand ${pct(r.hand, r.n)} / procedural ${pct(r.n - r.hand, r.n)}` +
    (kn.twist ? ` | twist changes the plan ${pct(r.twistMatters, r.n)}` : "") + " | " +
    `attempts/day ${(r.attempts / r.n).toFixed(2)}, fallback ${r.fallback} | ${(r.ms / r.n).toFixed(1)} ms/day`,
  );
});

// layout repeats: for each weekday the series could start on (needs --all to cover every start)
const gaps: number[] = [];
for (let offset = 0; offset < 7; offset++) {
  const seen = new Map<string, number>();
  let gap = Infinity, complete = true;
  for (let p = 1; p <= POSTS; p++) {
    const day = made.get(`${p}:${(p - 1 + offset) % 7}`);
    if (!day) { complete = false; break; }
    const k = layoutKey(day.vault), prev = seen.get(k);
    if (prev !== undefined) gap = Math.min(gap, p - prev);
    seen.set(k, p);
  }
  if (complete) gaps.push(gap);
}
if (gaps.length) {
  const g = Math.min(...gaps);
  console.log(`Layout repeats (${gaps.length} start weekday(s), posts 1..${POSTS}): closest repeat ${Number.isFinite(g) ? `${g} posts apart` : "none"} (must be > ${LAYOUT_NO_REPEAT})`);
}
