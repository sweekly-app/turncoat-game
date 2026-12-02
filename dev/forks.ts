// node dev/forks.ts [posts=120]: the return fork measured over posts 1..N on every weekday, for each generator in GENS
// (default "3"; "1,2" compares old generators): fallbacks, hand-made templates kept, the share of days whose roster v0
// has two distinct near-par ways home (R1), the cautious bot, generateDay time, and the "light-only reader": a bot that
// sees only the light of now (isLit at its tick), never steps into it, heads for the gem then the door by BFS distance,
// waits when no unlit neighbour is closer, restarts from the door when caught, and gives up after 80 ticks. Reported:
// the share of days it escapes with no catch, and its mean catches per day.
import {
  generateDay, rosterWorld, returnFork, cautiousBot, newRun, stepRun, optionsFor, isLit, bfsDist, WEEKDAYS,
  RETURN_SLACK, RETURN_SHARE_MAX, RETURN_WAIT_MAX, FORK_ROUTE_MAX, type Weekday, type World, type Move,
} from "../src/core/index.ts";

const POSTS = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 120);
const opts = { slack: RETURN_SLACK, shareMax: RETURN_SHARE_MAX, waitMax: RETURN_WAIT_MAX, max: FORK_ROUTE_MAX };

/** The light-only reader on `w`: whether it escaped with no catch, and how often it was caught (80 ticks at most). */
export function lightReader(w: World): { clean: boolean; catches: number } {
  const v = w.vault;
  const toGem = bfsDist(v.walls, v.gem), toDoor = bfsDist(v.walls, v.door);
  let r = newRun(w), catches = 0;
  for (let i = 0; i < 80 && !r.escaped; i++) {
    const d = r.gem ? toDoor : toGem;
    const step = optionsFor(w, r).find((o) => o.move !== "W" && o.to >= 0 && !isLit(w, r.t, o.to) && d[o.to] < d[r.pos]);
    const res = stepRun(w, r, (step ? step.move : "W") as Move);
    r = res.state;
    if (res.event.kind === "spotted") catches++;
  }
  return { clean: r.escaped && catches === 0, catches };
}

for (const gen of (process.env.GENS ?? "3").split(",").map(Number)) {
  console.log(`--- generator ${gen} ---`);
  console.log("day  fallback  hand  R1   cautious  reader-clean  reader-catches  ms-p50  ms-p95");
  for (let wd = 0 as Weekday; wd < 7; wd = (wd + 1) as Weekday) {
    let fb = 0, hand = 0, r1 = 0, caut = 0, clean = 0, catches = 0;
    const ms: number[] = [];
    for (let post = 1; post <= POSTS; post++) {
      const s = performance.now();
      const day = generateDay(post, wd, gen);
      ms.push(performance.now() - s);
      if (day.fallback) fb++;
      if (day.layoutKind === "hand") hand++;
      const w = rosterWorld(day.vault, day.v0);
      const f = returnFork(w, opts);
      if (f?.fork) r1++;
      if (cautiousBot(w).escaped) caut++;
      const lr = lightReader(w);
      if (lr.clean) clean++;
      catches += lr.catches;
    }
    ms.sort((a, b) => a - b);
    const p = (x: number) => `${((100 * x) / POSTS).toFixed(0)}%`.padEnd(5);
    console.log(`${WEEKDAYS[wd].name}  ${String(fb).padEnd(9)} ${String(hand).padEnd(5)} ${p(r1)}${p(caut).padEnd(10)}${p(clean).padEnd(14)}${(catches / POSTS).toFixed(2).padEnd(16)}${ms[POSTS >> 1].toFixed(1).padEnd(8)}${ms[Math.floor(POSTS * 0.95)].toFixed(1)}`);
  }
}
