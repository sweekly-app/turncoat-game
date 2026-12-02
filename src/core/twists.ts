// The named weekday twists. Each one changes play, not only numbers, and acts only
// through the light table (sim.ts buildWorld), so what the board previews (lit next tick) is exactly what the
// solver, the bots and the server replay check. Knobs: tuning.ts (TWOFACED_BACK, FLICKER_*).
import { FLICKER_EVERY, FLICKER_PHASE, TWOFACED_BACK, WEEKDAYS, type TwistId, type Weekday } from "./tuning.ts";

export interface Twist {
  readonly id: TwistId;
  /** "Flicker Friday". */
  readonly name: string;
  /** One sentence for the header or the first-run hint. */
  readonly rule: string;
}

export const TWISTS: Readonly<Record<TwistId, Twist>> = {
  twofaced: {
    id: "twofaced",
    name: "Two-faced Thursday",
    rule: `Every lantern also lights ${TWOFACED_BACK === 1 ? "the tile" : `${TWOFACED_BACK} tiles`} behind its guard.`,
  },
  flicker: {
    id: "flicker",
    name: "Flicker Friday",
    rule: `Every ${FLICKER_EVERY === 3 ? "3rd" : `${FLICKER_EVERY}th`} tick the lanterns go dark. Guards still catch you on their own tile.`,
  },
};

/** The weekday's twist, or null. */
export const twistFor = (wd: Weekday): Twist | null => {
  const id = WEEKDAYS[wd].twist;
  return id ? TWISTS[id] : null;
};

/** True when every lantern is dark at absolute tick t (Flicker days only). */
export const isDarkTick = (twist: TwistId | null | undefined, t: number): boolean =>
  twist === "flicker" && ((t % FLICKER_EVERY) + FLICKER_EVERY) % FLICKER_EVERY === FLICKER_PHASE;

/** Tiles a lantern lights behind its walker under this twist. */
export const backBeam = (twist: TwistId | null | undefined): number => (twist === "twofaced" ? TWOFACED_BACK : 0);
