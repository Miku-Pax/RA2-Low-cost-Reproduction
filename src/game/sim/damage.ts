import type { EntityId } from "../../engine/types";
import type { ArmorKind } from "../../engine/ecs";
import { damageMultiplier, type DamageKind } from "../data/schema";
import type { World } from "./world";

/**
 * Damage application for the simulation.
 *
 * All combat damage flows through {@link applyDamage}, which scales the raw
 * amount by the `damageMultiplier[DamageKind][ArmorKind]` table (the single
 * source of truth for counters, owned by the data layer), subtracts it from the
 * target's `health.hp`, clamps hp into `[0, max]`, and marks the target dead
 * when hp reaches zero.
 *
 * This module does NOT remove the entity. Removal, the one-shot `entityDied`
 * event, and mission/score hooks are handled by `death.ts` during the death
 * phase of the tick, so a single entity that takes lethal damage from several
 * sources in one tick still dies exactly once.
 */

/** Outcome of a single damage application. */
export interface DamageResult {
  /** Effective damage applied after the multiplier and hp clamp. */
  applied: number;
  /** True if this hit reduced the target from alive to zero hp. */
  killed: boolean;
}

/** Entities whose hp has reached zero are tracked here until the death phase. */
const PENDING_DEATHS = new WeakMap<World, Map<EntityId, EntityId | undefined>>();

function pendingFor(world: World): Map<EntityId, EntityId | undefined> {
  let m = PENDING_DEATHS.get(world);
  if (!m) {
    m = new Map();
    PENDING_DEATHS.set(world, m);
  }
  return m;
}

/** Entities that have reached zero hp this tick and await removal. */
export function pendingDeaths(world: World): Map<EntityId, EntityId | undefined> {
  return pendingFor(world);
}

/** Look up the multiplier for a damage/armor pairing. */
export function multiplierFor(kind: DamageKind, armor: ArmorKind): number {
  return damageMultiplier[kind][armor];
}

/**
 * Apply `amount` raw damage of `kind` to `target`. Returns how much was applied
 * after the armor multiplier and the killed flag. A target with no `health`
 * component is ignored (returns zero).
 */
export function applyDamage(
  world: World,
  target: EntityId,
  amount: number,
  kind: DamageKind,
  attacker?: EntityId,
): DamageResult {
  const health = world.ecs.get(target, "health");
  if (!health || !world.ecs.alive(target)) {
    return { applied: 0, killed: false };
  }
  if (health.hp <= 0) {
    // Already dead this tick; queued for removal, do not re-kill.
    return { applied: 0, killed: false };
  }

  const scaled = Math.max(0, amount) * multiplierFor(kind, health.armor);
  const before = health.hp;
  const after = Math.max(0, Math.min(health.max, before - scaled));
  health.hp = after;
  const applied = before - after;

  // Notify when an owned entity is hit by an enemy, so the HUD/audio can warn.
  if (applied > 0) {
    const owner = world.ecs.get(target, "owner");
    if (owner) {
      world.events.emit("underAttack", { playerId: owner.playerId, victim: target });
    }
  }

  let killed = false;
  if (after <= 0) {
    killed = true;
    // Record the (first) killer; later hits this tick do not overwrite it.
    const pending = pendingFor(world);
    if (!pending.has(target)) pending.set(target, attacker);
  }
  return { applied, killed };
}

/** Add hp back to a target, clamped to its maximum. Used by repair/heal. */
export function heal(world: World, target: EntityId, amount: number): number {
  const health = world.ecs.get(target, "health");
  if (!health) return 0;
  const before = health.hp;
  health.hp = Math.max(0, Math.min(health.max, before + Math.max(0, amount)));
  return health.hp - before;
}
