import type { EntityId, Vec2 } from "../../engine/types";
import type { World } from "../../game/sim/world";
import type { Command } from "../../game/sim/commands";
import { getUnit } from "../../game/data";
import { areEnemies } from "../../game/sim/combat";

/**
 * Pure mapping from an in-game gesture to the `Command`(s) that express it.
 *
 * The HUD/input layer calls these to translate a right-click (or a stance key)
 * into intent, then submits the result through `world.submit`. Keeping the
 * mapping as pure functions (read-only on the world) makes it testable without
 * a DOM and keeps the sim the single place that mutates state.
 *
 * Context rules (`.tasks/07-input-selection.md`):
 *   - right-click an enemy entity  -> `attack`;
 *   - right-click an ore/gem tile with a harvester selected -> move the
 *     harvester onto the ore (it auto-harvests on arrival);
 *   - right-click ground -> `move` (formation when more than one unit);
 *   - shift-right-click -> the same, but queued as a waypoint;
 *   - attack-move key + click -> `attackMove`;
 *   - stop/guard/hold-fire keys -> `stop` (stance handled sim-side);
 *   - right-click a friendly building with units selected does nothing special
 *     here (repair/enter handled in a later feature); defaults to move.
 */

/** A target picked under the cursor at right-click time. */
export interface ClickTarget {
  /** Entity under the cursor, or 0 if the click hit terrain. */
  entity: EntityId;
  /** World point of the click (tile centre is fine). */
  world: Vec2;
}

export interface ContextOptions {
  /** The player issuing the command (ownership/enemy checks). */
  playerId: number;
  /** Currently selected entity ids. */
  selection: EntityId[];
  /** True to queue as a waypoint rather than replace the order. */
  queue?: boolean;
}

/** Only the selected entities that can move (have mobility + transform). */
export function movableUnits(world: World, selection: EntityId[]): EntityId[] {
  return selection.filter(
    (id) => world.ecs.has(id, "mobility") && world.ecs.has(id, "transform"),
  );
}

/** True if any selected entity is a harvester the player owns. */
export function hasHarvester(world: World, selection: EntityId[]): boolean {
  return selection.some((id) => world.ecs.has(id, "harvester"));
}

/** True if the selection contains exactly one building owned by the player. */
export function singleOwnedBuilding(
  world: World,
  playerId: number,
  selection: EntityId[],
): EntityId {
  if (selection.length !== 1) return 0;
  const id = selection[0];
  if (!world.ecs.has(id, "buildingKind")) return 0;
  const owner = world.ecs.get(id, "owner");
  return owner && owner.playerId === playerId ? id : 0;
}

/**
 * Map a right-click to commands. May return zero, one, or (never, currently)
 * more commands. The caller submits each to the world.
 */
export function contextCommand(
  world: World,
  target: ClickTarget,
  opts: ContextOptions,
): Command[] {
  const movers = movableUnits(world, opts.selection);

  // 1. Right-click an entity: attack if it is an enemy of the issuer.
  if (target.entity !== 0 && world.ecs.alive(target.entity)) {
    const self = movers[0] ?? opts.selection[0];
    if (self && areEnemies(world, self, target.entity) && movers.length > 0) {
      return [{ t: "attack", units: movers, target: target.entity }];
    }
  }

  if (movers.length === 0) return [];

  // 2. Harvester + ore/gem tile -> move the harvester onto the resource tile.
  const tile = world.map.worldToTile(target.world);
  const terrain = world.map.terrainAt(tile.tx, tile.ty);
  if ((terrain === "ore" || terrain === "gem") && hasHarvester(world, movers)) {
    const harvesters = movers.filter((id) => world.ecs.has(id, "harvester"));
    const center = world.map.tileToWorld(tile);
    return [{ t: "move", units: harvesters, to: center, formation: harvesters.length > 1 }];
  }

  // 3. Plain ground move (formation when more than one unit).
  return [{ t: "move", units: movers, to: target.world, formation: movers.length > 1 }];
}

/** Map an attack-move gesture (key held + click) to an `attackMove` command. */
export function attackMoveCommand(
  world: World,
  to: Vec2,
  selection: EntityId[],
): Command[] {
  const movers = movableUnits(world, selection);
  if (movers.length === 0) return [];
  return [{ t: "attackMove", units: movers, to }];
}

/** Map the stop key to a `stop` command for all movable units. */
export function stopCommand(world: World, selection: EntityId[]): Command[] {
  const movers = movableUnits(world, selection);
  if (movers.length === 0) return [];
  return [{ t: "stop", units: movers }];
}

/**
 * Map a rally-point gesture to `setRally` for a single owned building. Returns
 * an empty array if the selection is not exactly one of the player's buildings.
 */
export function rallyCommand(
  world: World,
  playerId: number,
  selection: EntityId[],
  to: Vec2,
): Command[] {
  const building = singleOwnedBuilding(world, playerId, selection);
  if (building === 0) return [];
  return [{ t: "setRally", building, to }];
}

/** Map a build-palette click to a `queueProduction` command for a building. */
export function queueProductionCommand(building: EntityId, defId: string): Command[] {
  return [{ t: "queueProduction", building, defId }];
}

/** Map a queue-item cancel to a `cancelProduction` command. */
export function cancelProductionCommand(building: EntityId, index: number): Command[] {
  return [{ t: "cancelProduction", building, index }];
}

/**
 * Display name for a defId (for HUD tooltips / selection panel). Falls back to
 * the raw id when the def is unknown.
 */
export function defDisplayName(defId: string): string {
  return getUnit(defId)?.name ?? defId;
}
