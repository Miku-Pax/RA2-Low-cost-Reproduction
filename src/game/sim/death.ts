import type { EntityId } from "../../engine/types";
import type { World } from "./world";
import { pendingDeaths } from "./damage";

/**
 * Death phase of the sim tick.
 *
 * {@link processDeaths} drains the set of entities that reached zero hp this
 * tick (populated by `damage.ts#applyDamage`), and for each one:
 *   1. fires `entityDied` exactly once (with the recorded killer, if any),
 *   2. clears dangling `weapon.targetId` references on other entities so no one
 *      keeps aiming at a corpse,
 *   3. removes the entity from the ECS, which drops it from every query.
 *
 * Mission/score hooks subscribe to `entityDied` on the event bus rather than
 * being invoked directly here, which keeps death decoupled from game modes.
 *
 * Running death in its own phase (after combat/projectiles) means an entity
 * killed by several sources in the same tick dies once, and all damage for the
 * tick is resolved before anyone is removed.
 */
export function processDeaths(world: World): EntityId[] {
  const pending = pendingDeaths(world);
  if (pending.size === 0) return [];

  // Deterministic order: ascending entity id.
  const dead = [...pending.keys()].sort((a, b) => a - b);

  for (const id of dead) {
    if (!world.ecs.alive(id)) {
      pending.delete(id);
      continue;
    }
    const killer = pending.get(id);
    // Fire the death event once, before removal, so listeners can still read
    // the dying entity's components (position for wreckage, owner for score).
    world.events.emit("entityDied", killer === undefined ? { id } : { id, killer });
  }

  // Clear references to the dead so survivors stop targeting corpses. Done in a
  // single pass after the events so listeners saw a consistent world.
  const deadSet = new Set(dead);
  for (const e of world.ecs.query("weapon")) {
    const w = world.ecs.get(e, "weapon");
    if (w && w.targetId !== undefined && deadSet.has(w.targetId)) {
      w.targetId = undefined;
    }
  }

  for (const id of dead) {
    world.ecs.destroy(id);
    pending.delete(id);
  }
  return dead;
}
