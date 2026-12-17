import type { EntityId } from "../types";
import type { World } from "../../game/sim/world";

/**
 * Idle-unit / idle-harvester cycling (UX item 9).
 *
 * Classic RTS complaint: units finish an order and sit forgotten. The idle
 * hotkey jumps selection+camera through units with nothing to do. These pure
 * helpers answer "which of my units are idle?" and "given the last one I
 * centred on, which comes next?"; the view layer wires them to a key and the
 * camera.
 *
 * A unit is idle when it is a mobile, owned unit (not a building) that is:
 *   - not following a movement path,
 *   - not aiming at a combat target,
 *   - and, if it is a harvester, in the `idle` state.
 *
 * Deterministic: results are sorted by entity id, so cycling is stable across
 * frames and replays.
 */

/** True if an owned mobile unit currently has nothing queued to do. */
export function isIdleUnit(world: World, id: EntityId): boolean {
  if (!world.ecs.has(id, "unitKind")) return false;
  const mob = world.ecs.get(id, "mobility");
  if (!mob) return false;
  if (mob.path && mob.path.length > 0) return false;
  const weapon = world.ecs.get(id, "weapon");
  if (weapon && weapon.targetId !== undefined) return false;
  const harv = world.ecs.get(id, "harvester");
  if (harv && harv.state !== "idle") return false;
  return true;
}

/**
 * All idle units a player owns, ascending by id. When `harvestersOnly` is set,
 * only harvesters are returned (the "idle harvester" variant of the hotkey).
 */
export function idleUnits(world: World, playerId: number, harvestersOnly = false): EntityId[] {
  const out: EntityId[] = [];
  for (const id of world.ecs.query("unitKind", "owner", "mobility")) {
    if (world.ecs.get(id, "owner")!.playerId !== playerId) continue;
    if (harvestersOnly && !world.ecs.has(id, "harvester")) continue;
    if (isIdleUnit(world, id)) out.push(id);
  }
  return out.sort((a, b) => a - b);
}

/**
 * The next idle unit to focus, cycling after `current`. Returns the first idle
 * unit with an id greater than `current`, wrapping to the lowest id, or 0 when
 * there are no idle units. Passing `current = 0` returns the first idle unit.
 */
export function nextIdleUnit(
  world: World,
  playerId: number,
  current: EntityId,
  harvestersOnly = false,
): EntityId {
  const idle = idleUnits(world, playerId, harvestersOnly);
  if (idle.length === 0) return 0;
  for (const id of idle) {
    if (id > current) return id;
  }
  return idle[0];
}
