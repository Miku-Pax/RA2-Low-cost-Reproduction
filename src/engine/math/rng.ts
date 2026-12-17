/**
 * Seeded, deterministic pseudo-random number generator.
 *
 * Uses mulberry32: a tiny, fast 32-bit generator with good distribution for
 * game use. Given the same seed and call sequence it always produces the same
 * output, which is required for a deterministic simulation (no `Math.random`).
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    // Coerce to a 32-bit unsigned integer so construction is deterministic for
    // any numeric seed (including floats or negatives).
    this.state = seed >>> 0;
  }

  /** Current internal state; used by save/load to persist generator position. */
  getState(): number {
    return this.state >>> 0;
  }

  /** Restore a previously captured state (see {@link getState}). */
  setState(state: number): void {
    this.state = state >>> 0;
  }

  /** Next float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Integer in [0, n). Returns 0 when n <= 0. */
  int(n: number): number {
    if (n <= 0) return 0;
    return Math.floor(this.next() * n);
  }

  /** Float in [a, b). */
  range(a: number, b: number): number {
    return a + this.next() * (b - a);
  }

  /** A random element of `arr`, or undefined when empty. */
  pick<T>(arr: readonly T[]): T | undefined {
    if (arr.length === 0) return undefined;
    return arr[this.int(arr.length)];
  }

  /** A fresh Rng that continues from this generator's current state. */
  fork(): Rng {
    return new Rng(this.getState());
  }
}

export function createRng(seed: number): Rng {
  return new Rng(seed);
}
