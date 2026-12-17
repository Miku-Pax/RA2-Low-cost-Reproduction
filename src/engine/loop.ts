import { FIXED_STEP_MS } from "./types";

/**
 * Fixed-timestep game loop with decoupled render.
 *
 * Logic runs at a fixed 60 Hz (FIXED_STEP_MS). Rendering runs as fast as the
 * browser allows via requestAnimationFrame and receives an interpolation alpha
 * in [0, 1) describing progress toward the next logic tick.
 *
 * Contract: `update(dtMs)` advances simulation by exactly one fixed step.
 * `render(alpha)` draws an interpolated frame. The loop clamps the number of
 * catch-up updates per frame to avoid the "spiral of death".
 */
export class GameLoop {
  private running = false;
  private accumulatorMs = 0;
  private lastTimeMs = 0;
  private rafId = 0;
  private readonly maxUpdatesPerFrame = 5;

  constructor(
    private readonly update: (dtMs: number) => void,
    private readonly render: (alpha: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimeMs = performance.now();
    this.accumulatorMs = 0;
    const frame = (now: number) => {
      if (!this.running) return;
      let frameTime = now - this.lastTimeMs;
      this.lastTimeMs = now;
      if (frameTime > 250) frameTime = 250; // avoid huge jumps after tab switch
      this.accumulatorMs += frameTime;

      let updates = 0;
      while (this.accumulatorMs >= FIXED_STEP_MS && updates < this.maxUpdatesPerFrame) {
        this.update(FIXED_STEP_MS);
        this.accumulatorMs -= FIXED_STEP_MS;
        updates++;
      }
      // If we hit the cap, drop the backlog to stay responsive.
      if (updates >= this.maxUpdatesPerFrame) this.accumulatorMs = 0;

      const alpha = this.accumulatorMs / FIXED_STEP_MS;
      this.render(alpha);
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  get isRunning(): boolean {
    return this.running;
  }
}
