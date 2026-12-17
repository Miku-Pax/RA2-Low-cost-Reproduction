/**
 * Shared, read-only observations the AI layers build on.
 *
 * Everything here is a pure query over `World` (no mutation, no RNG, no DOM).
 * The AI reads the ECS exactly like any other system, but it is disciplined
 * about fog: the only way it learns an ENEMY entity's position is if one of its
 * own units/buildings has that enemy within vision range THIS think. That rule
 * is enforced by {@link visibleEnemies} and the scout's belief model, so the AI
 * never gets map-wide omniscience on any difficulty.
 *
 * Own-entity queries (my buildings, my army) are not fogged — a commander always
 * knows their own forces.
 */

import { TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import { dist } from "../../engine/math/vec";
import { getBuilding, getUnit } from "../data";
import type { BuildingDef } from "../data/schema";
import type { World } from "../sim/world";

export interface Ai {
  playerId: number;
}

/** All entities owned by a player with a given component present. */
function owned(world: World, playerId: number, comp: "buildingKind" | "unitKind"): EntityId[] {
  const out: EntityId[] = [];
  for (const e of world.ecs.query(comp, "owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) out.push(e);
  }
  return out;
}

export function myBuildings(world: World, playerId: number): EntityId[] {
  return owned(world, playerId, "buildingKind");
}

export function myUnits(world: World, playerId: number): EntityId[] {
  return owned(world, playerId, "unitKind");
}

/** Building defIds the player currently has standing. */
export function ownedBuildingDefs(world: World, playerId: number): Set<string> {
  const set = new Set<string>();
  for (const e of myBuildings(world, playerId)) {
    set.add(world.ecs.get(e, "buildingKind")!.defId);
  }
  return set;
}

/** Count of a specific building defId the player owns. */
export function countBuilding(world: World, playerId: number, defId: string): number {
  let n = 0;
  for (const e of myBuildings(world, playerId)) {
    if (world.ecs.get(e, "buildingKind")!.defId === defId) n++;
  }
  return n;
}

/** The player's first Construction Yard entity, or 0. */
export function myYard(world: World, playerId: number): EntityId {
  for (const e of myBuildings(world, playerId)) {
    if (world.ecs.get(e, "buildingKind")!.defId === "yard") return e;
  }
  return 0;
}

/** Buildings the player owns that can produce `category` of unit. */
export function myProducers(world: World, playerId: number, defId: string): EntityId[] {
  return myBuildings(world, playerId).filter(
    (e) => world.ecs.get(e, "buildingKind")!.defId === defId && world.ecs.has(e, "production"),
  );
}

/** The player's combat units (mobile, armed, not harvesters/MCVs). */
export function myArmy(world: World, playerId: number): EntityId[] {
  const out: EntityId[] = [];
  for (const e of myUnits(world, playerId)) {
    const kind = world.ecs.get(e, "unitKind")!;
    const def = getUnit(kind.defId);
    if (!def) continue;
    if (def.role === "harvester" || def.role === "mcv") continue;
    if (!world.ecs.has(e, "weapon")) continue;
    out.push(e);
  }
  return out;
}

/** The player's harvesters. */
export function myHarvesters(world: World, playerId: number): EntityId[] {
  const out: EntityId[] = [];
  for (const e of myUnits(world, playerId)) {
    if (world.ecs.has(e, "harvester")) out.push(e);
  }
  return out;
}

/** The player's undeployed MCVs (base-crawler, role mcv). */
export function myMcvs(world: World, playerId: number): EntityId[] {
  const out: EntityId[] = [];
  for (const e of myUnits(world, playerId)) {
    const def = getUnit(world.ecs.get(e, "unitKind")!.defId);
    if (def && def.role === "mcv") out.push(e);
  }
  return out;
}

/** World-space centroid of the player's base (yard if any, else buildings). */
export function baseCenter(world: World, playerId: number): Vec2 | undefined {
  const yard = myYard(world, playerId);
  if (yard) {
    const tf = world.ecs.get(yard, "transform");
    if (tf) return tf.pos;
  }
  const buildings = myBuildings(world, playerId);
  if (buildings.length === 0) return undefined;
  let sx = 0;
  let sy = 0;
  for (const e of buildings) {
    const tf = world.ecs.get(e, "transform")!;
    sx += tf.pos.x;
    sy += tf.pos.y;
  }
  return { x: sx / buildings.length, y: sy / buildings.length };
}

/**
 * Enemy entities the player can actually SEE right now: an enemy is visible if
 * any of the player's own vision-bearing entities has it within vision range.
 * This is the AI's fog gate — it never reads enemy positions it cannot observe.
 */
export function visibleEnemies(world: World, playerId: number): EntityId[] {
  const myPlayer = world.players[playerId];
  if (!myPlayer) return [];

  // Collect the player's observers (pos + vision range in pixels).
  const observers: Array<{ pos: Vec2; rangePx: number }> = [];
  for (const e of world.ecs.query("transform", "owner", "vision")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    const tf = world.ecs.get(e, "transform")!;
    const v = world.ecs.get(e, "vision")!;
    observers.push({ pos: tf.pos, rangePx: v.range * TILE_SIZE });
  }
  if (observers.length === 0) return [];

  const seen: EntityId[] = [];
  for (const e of world.ecs.query("transform", "owner", "health")) {
    const owner = world.ecs.get(e, "owner")!;
    const other = world.players[owner.playerId];
    if (!other) continue;
    if (owner.playerId === playerId) continue;
    if (other.teamId === myPlayer.teamId) continue; // allies are not targets
    const tf = world.ecs.get(e, "transform")!;
    for (const o of observers) {
      if (dist(o.pos, tf.pos) <= o.rangePx) {
        seen.push(e);
        break;
      }
    }
  }
  return seen;
}

/** A combat-strength estimate for a set of entities (sum of hp * dps-ish). */
export function forceStrength(world: World, ids: EntityId[]): number {
  let total = 0;
  for (const id of ids) {
    const health = world.ecs.get(id, "health");
    const hp = health ? health.hp : 0;
    let dmg = 0;
    const w = world.ecs.get(id, "weapon");
    if (w) {
      const def = getUnit(w.defId) ?? getBuilding(w.defId);
      if (def?.weapon) dmg = def.weapon.damage / (def.weapon.cooldownMs / 1000);
    }
    total += hp + dmg * 10;
  }
  return total;
}

/** Resolve a building def or undefined. */
export function buildingDef(defId: string): BuildingDef | undefined {
  return getBuilding(defId);
}

/**
 * Deterministically search for a legal tile to place `defId` near the base.
 * Spirals outward from the base-center tile and returns the first origin tile
 * for which {@link canPlaceBuilding} is true, or undefined if none found within
 * the search radius. Pure and RNG-free so two identical worlds place identically.
 */
export function findPlacement(
  world: World,
  playerId: number,
  defId: string,
  canPlace: (w: World, pid: number, d: string, at: { tx: number; ty: number }) => boolean,
  maxRadius = 14,
): { tx: number; ty: number } | undefined {
  const center = baseCenter(world, playerId);
  if (!center) return undefined;
  const origin = world.map.worldToTile(center);
  for (let r = 0; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (r > 0 && Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const at = { tx: origin.tx + dx, ty: origin.ty + dy };
        if (canPlace(world, playerId, defId, at)) return at;
      }
    }
  }
  return undefined;
}
