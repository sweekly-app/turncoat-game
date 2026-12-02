// Light-only player check on days 7-13: sees only the lit tiles now (state().lit), never steps into them, heads
// for the gem then the door by grid distance, waits when no unlit neighbour is closer; a catch sends it back to the door.
// Usage: PORT=5192 npm run preview (background), then node dev/safe-mark-bot.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (let day = 7; day <= 13; day++) {
    const p = await b.newPage({ viewport: { width: 360, height: 560 } });
    await p.goto(`http://localhost:${process.env.PORT ?? 5192}/?user=t2_bot${day}x${Date.now()%1e5}&day=${day}`); await p.waitForTimeout(1200);
    if ((await p.evaluate(() => { window.__game.skipAnimations(true); return window.__game.start(); })) === 'howto') await p.evaluate(() => window.__game.gotIt());
    await p.evaluate(() => window.__game.idle());
    const res = await p.evaluate(async () => {
      const g = window.__game;
      const xy = (c) => [c % 7, Math.floor(c / 7)];
      for (let i = 0; i < 80; i++) {
        const s = g.state(); if (s.screen !== 'play') break;
        const target = s.gem ? s.door : s.gemCell; const [tx, ty] = xy(target);
        const dist = (c) => { const [x, y] = xy(c); return Math.abs(x - tx) + Math.abs(y - ty); };
        const ok = s.options.filter(o => o.move !== 'W' && o.to >= 0 && !s.lit.includes(o.to) && dist(o.to) < dist(s.pos));
        ok.sort((a, b) => dist(a.to) - dist(b.to));
        if (!ok.length) g.wait(); else g.move(ok[0].move);
      }
      await g.idle(); const s = g.state();
      return { screen: s.screen, ticks: s.end ? s.end.ticks : s.t, par: s.par, seen: s.seen, wd: s.weekday };
    });
    console.log(day, JSON.stringify(res)); await p.close();
  }
  await b.close();
})();
