import type { MockNetwork } from "./types.js";

/** Networks a factory really has, from none at all to a cable that is out (A-72). */
export const NETWORKS = {
  /** Answers at once, for quick tries and tests. */
  instant: { delayMs: [0, 0] },
  /** A server in the same building. */
  office: { delayMs: [40, 140] },
  /** Far from the access point: sometimes quick, sometimes not. */
  wifi: { delayMs: [300, 1200] },
  /** A busy server or a line to another site. */
  slow: { delayMs: [2000, 4000] },
  /** Every fourth try gets no answer. */
  shaky: { delayMs: [100, 600], loseEvery: 4 },
  /** The cable is out. */
  offline: { delayMs: [30, 60], offline: true },
} as const satisfies Record<string, MockNetwork>;

export type NetworkName = keyof typeof NETWORKS;

/**
 * Delays that look random and are the same every time: a problem that depends on them can be seen
 * again.
 */
export class NetworkSimulation {
  private tries = 0;
  private seed = 20_261;

  constructor(private readonly net: MockNetwork) {}

  /** What happens to the next try. */
  next(): { readonly delayMs: number; readonly lost: boolean } {
    this.tries++;
    this.seed = (this.seed * 48_271) % 2_147_483_647;
    const [min, max] = this.net.delayMs;
    const lost = this.net.offline === true || (this.net.loseEvery !== undefined && this.tries % this.net.loseEvery === 0);
    return { delayMs: Math.round(min + (max - min) * (this.seed / 2_147_483_647)), lost };
  }
}
