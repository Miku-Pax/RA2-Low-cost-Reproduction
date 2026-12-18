/**
 * Wire sim events to audio cues.
 *
 * {@link bindAudio} subscribes a {@link SfxPlayer} (the real {@link Mixer} in
 * the game, a mock in tests) to the simulation event bus and plays the matching
 * cue for each event. It also returns imperative helpers for cues that are not
 * sim-bus events but are triggered by the input/HUD layer (unit selection and
 * order acknowledgements, low-power and insufficient-funds alerts).
 *
 * The under-attack alert can fire from many damage events in a single tick, so
 * it is throttled to one cue per {@link UNDER_ATTACK_COOLDOWN_MS} window to
 * avoid an audio pile-up. All wiring is pure data passing: the bindings never
 * touch the DOM beyond the mixer they are handed.
 */

import type { EventBus } from "../sim/eventbus";
import type { SfxPlayer } from "../../engine/audio/mixer";
import type { CueName } from "../../engine/audio/sfx";

/** Minimum gap between successive "under attack" alerts, milliseconds. */
export const UNDER_ATTACK_COOLDOWN_MS = 4000;

/** Imperative cue helpers the input/HUD layer calls directly. */
export interface AudioBindings {
  /** Unit-selection acknowledgement. */
  select(): void;
  /** Move/attack order acknowledgement. */
  order(): void;
  /** Power brownout alert. */
  lowPower(): void;
  /** Could-not-afford alert. */
  insufficientFunds(): void;
  /** A building finished and landed near the base. */
  buildComplete(): void;
  /** Remove all bus subscriptions this binding installed. */
  dispose(): void;
}

export interface BindAudioOptions {
  /**
   * Player whose events should be audible (the local human). Events for other
   * players (enemy deaths, enemy fire) are not cued. When omitted, all players'
   * events are cued (useful for tests/observers).
   */
  localPlayerId?: number;
  /** Monotonic clock for throttling, injectable for tests. Defaults to Date.now. */
  now?: () => number;
}

export function bindAudio(
  bus: EventBus,
  sfx: SfxPlayer,
  opts: BindAudioOptions = {},
): AudioBindings {
  const now = opts.now ?? (() => Date.now());
  const local = opts.localPlayerId;
  const unsubs: Array<() => void> = [];
  let lastUnderAttack = -Infinity;

  const play = (cue: CueName): void => sfx.play(cue);

  unsubs.push(bus.on("weaponFired", () => play("fire")));
  unsubs.push(bus.on("projectileImpact", () => play("impact")));
  unsubs.push(bus.on("entityDied", () => play("death")));
  unsubs.push(bus.on("buildingPlaced", () => play("build-started")));
  unsubs.push(bus.on("productionComplete", () => play("build-complete")));

  unsubs.push(
    bus.on("underAttack", (p) => {
      if (local !== undefined && p.playerId !== local) return;
      const t = now();
      if (t - lastUnderAttack < UNDER_ATTACK_COOLDOWN_MS) return;
      lastUnderAttack = t;
      play("under-attack");
    }),
  );

  unsubs.push(
    bus.on("lowPower", (p) => {
      if (local !== undefined && p.playerId !== local) return;
      play("low-power");
    }),
  );

  unsubs.push(
    bus.on("insufficientFunds", (p) => {
      if (local !== undefined && p.playerId !== local) return;
      play("insufficient-funds");
    }),
  );

  return {
    select: () => play("select"),
    order: () => play("order"),
    lowPower: () => play("low-power"),
    insufficientFunds: () => play("insufficient-funds"),
    buildComplete: () => play("build-complete"),
    dispose: () => {
      for (const u of unsubs) u();
    },
  };
}
