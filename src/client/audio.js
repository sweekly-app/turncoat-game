// Turncoat audio: 4 cues synthesised with WebAudio. No samples, no third-party audio.
// Muted by default; AudioContext is created lazily on the first unmuted cue (user gesture).

const MASTER = 0.5;

function env(ctx, dest, t, peak, atk, dur) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(dest);
  return g;
}
function tone(ctx, dest, type, f0, f1, t, peak, atk, dur) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  o.connect(env(ctx, dest, t, peak, atk, dur));
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(ctx, dest, t, peak, dur, filt, freq, q) {
  const n = Math.ceil(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = 12345;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; }
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = filt; f.frequency.value = freq; f.Q.value = q;
  src.connect(f); f.connect(env(ctx, dest, t, peak, 0.002, dur));
  src.start(t);
}

// Cue definitions: (ctx, dest, t) -> void. Each < 600 ms.
export const CUES = {
  // soft felt click, ~70 ms
  step(c, d, t) {
    noise(c, d, t, 0.18, 0.05, 'bandpass', 1800, 1.2);
    tone(c, d, 'sine', 220, 120, t, 0.22, 0.003, 0.07);
  },
  // low muted two-note descent, ~420 ms; not an alarm
  spotted(c, d, t) {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.connect(d);
    tone(c, lp, 'triangle', 196, 185, t, 0.32, 0.01, 0.22);
    tone(c, lp, 'triangle', 147, 130, t + 0.12, 0.34, 0.01, 0.30);
  },
  // glassy chime, ~450 ms: inharmonic partials
  gem(c, d, t) {
    [[1568, 0.16, 0.42], [2349, 0.09, 0.32], [3136, 0.05, 0.22], [4186, 0.025, 0.14]]
      .forEach(([f, p, dur]) => tone(c, d, 'sine', f, f, t, p, 0.004, dur));
  },
  // door: soft latch thunk then rising warm pair, ~560 ms
  escape(c, d, t) {
    noise(c, d, t, 0.14, 0.06, 'lowpass', 500, 0.7);
    tone(c, d, 'sine', 90, 60, t, 0.28, 0.004, 0.12);
    tone(c, d, 'sine', 392, 392, t + 0.14, 0.13, 0.02, 0.40);
    tone(c, d, 'sine', 587, 587, t + 0.24, 0.12, 0.02, 0.31);
  },
};

export function createAudio() {
  let ctx = null, master = null, muted = true;
  const Ctor = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  function ensure() {
    if (ctx) return ctx;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain(); master.gain.value = MASTER;
      master.connect(ctx.destination);
    } catch (e) { ctx = null; }
    return ctx;
  }
  function play(name) {
    if (muted) return;
    const c = ensure();
    if (!c) return;
    try {
      if (c.state === 'suspended') c.resume();
      CUES[name](c, master, c.currentTime + 0.005);
    } catch (e) { /* never break the game over sound */ }
  }
  return {
    step: () => play('step'),
    spotted: () => play('spotted'),
    gem: () => play('gem'),
    escape: () => play('escape'),
    setMuted(b) { muted = !!b; if (!muted) ensure(); }, // call from the toggle click (a gesture)
    get muted() { return muted; },
  };
}
