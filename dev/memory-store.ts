// In-memory stand-in for Devvit Redis (tests and local preview only). Every call yields to the event loop
// first, so parallel requests interleave the way they would against a real Redis.
import type { Store } from "../src/server/store.ts";

const tick = () => new Promise<void>((r) => setImmediate(r));

export class MemoryStore implements Store {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, string>>();
  /** Seconds set by the last expire() per key (cleared when the key goes away). */
  ttl = new Map<string, number>();

  private h(key: string) {
    let m = this.hashes.get(key);
    if (!m) this.hashes.set(key, (m = new Map()));
    return m;
  }
  private gc(key: string) {
    const m = this.hashes.get(key);
    if (m && m.size === 0) { this.hashes.delete(key); if (!this.strings.has(key)) this.ttl.delete(key); }
  }
  /** Keys that exist and have no TTL (the TTL test expects none). */
  keysWithoutTtl(): string[] {
    return [...this.strings.keys(), ...this.hashes.keys()].filter((k) => !this.ttl.has(k));
  }
  /** Every key currently stored. */
  keys(): string[] { return [...new Set([...this.strings.keys(), ...this.hashes.keys()])]; }

  async get(key: string) { await tick(); return this.strings.get(key); }
  async set(key: string, value: string) { await tick(); this.strings.set(key, value); return "OK"; }
  async del(...keys: string[]) {
    await tick();
    for (const k of keys) { this.strings.delete(k); this.hashes.delete(k); this.ttl.delete(k); }
  }
  async hGet(key: string, field: string) { await tick(); return this.hashes.get(key)?.get(field); }
  async hGetAll(key: string) { await tick(); return Object.fromEntries(this.hashes.get(key) ?? []); }
  async hSet(key: string, values: Record<string, string>) {
    await tick();
    const m = this.h(key);
    for (const [f, v] of Object.entries(values)) m.set(f, v);
    return Object.keys(values).length;
  }
  async hSetNX(key: string, field: string, value: string) {
    await tick();
    const m = this.h(key);
    if (m.has(field)) return 0;
    m.set(field, value);
    return 1;
  }
  async hDel(key: string, fields: string[]) {
    await tick();
    const m = this.hashes.get(key);
    if (!m) return 0;
    let c = 0;
    for (const f of fields) if (m.delete(f)) c++;
    this.gc(key);
    return c;
  }
  async hIncrBy(key: string, field: string, by: number) {
    await tick();
    const m = this.h(key);
    const v = Number(m.get(field) ?? 0) + by;
    m.set(field, String(v));
    return v;
  }
  async expire(key: string, seconds: number) {
    await tick();
    if (this.strings.has(key) || this.hashes.has(key)) this.ttl.set(key, seconds);
  }
}
