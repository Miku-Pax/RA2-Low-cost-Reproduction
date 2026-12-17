import { TILE_SIZE, type EntityId, type TileCoord, type Vec2 } from "../../engine/types";
import type { HarvState } from "../../engine/ecs";
import { dist } from "../../engine/math/vec";
import { worldToTile, tileToWorld, chebyshev } from "../../engine/math/grid";
import { isResourceTerrain, type Domain } from "../../engine/map/terrain";
import type { Pathfinder } from "../../engine/pathfinding";
import type { World } from "./world";
import { depositOre } from "./economy";
import { setMoveGoal } from "./movement";
import { acquireTarget, areEnemies } from "./combat";

/**
 * Harvester state machine plus the self-defense / auto-evade optimization
 * (UX item 1).
 *
 * Cycle: idle -> seeking (path to nearest ore) -> harvesting (drain the tile
 * each tick until full or empty) -> returning (path to nearest refinery) ->
 * unloading (deposit, crediting the owner) -> seeking again.
 *
 * Self-defense / auto-evade: when an enemy is within a threat radius, an unarmed
 * harvester flees toward its nearest refinery (auto-evade) and, if its def has a
 * weapon, it keeps its combat target so `combat.ts` returns fire. Either way it
 * abandons an exposed ore field and re-tasks to a safer one once the threat
 * clears.
 *
 * Deterministic: iterates harvesters in ascending id order; no RNG.
 */

/** How much ore a harvester pulls from a tile per tick. */
const HARVEST_RATE = 25;
/** Enemies within this many tiles make a harvester evade. */
const THREAT_RADIUS_TILES = 5;
/** Pixels within which a harvester is "at" its target tile. */
const ARRIVE_PX = TILE_SIZE * 0.6;

/** Per-harvester scratch state not persisted in the ECS. */
interface HarvScratch {
  /** Tile currently being mined, if any. */
  oreTile?: TileCoord;
  /** True while fleeing a threat; cleared once safe. */
  evading: boolean;
}

const SCRATCH = new WeakMap<World, Map<EntityId, HarvScratch>>();

function scratchFor(world: World, id: EntityId): HarvScratch {
  let m = SCRATCH.get(world);
  if (!m) {
    m = new Map();
    SCRATCH.set(world, m);
  }
  let s = m.get(id);
  if (!s) {
    s = { evading: false };
    m.set(id, s);
  }
  return s;
}

/**
 * Serializable view of per-harvester scratch (current ore tile + evading flag).
 * Round-tripped by save/load so a resumed match keeps harvesters mining the
 * exact tile they were on; without it a restore re-derives the nearest ore and
 * can pick a different tile, diverging the deterministic sim. Ascending id.
 */
export interface HarvScratchEntry {
  id: EntityId;
  oreTile?: TileCoord;
  evading: boolean;
}

export function snapshotHarvesterScratch(world: World): HarvScratchEntry[] {
  const m = SCRATCH.get(world);
  if (!m) return [];
  const out: HarvScratchEntry[] = [];
  for (const [id, s] of m) {
    out.push({
      id,
      oreTile: s.oreTile ? { tx: s.oreTile.tx, ty: s.oreTile.ty } : undefined,
      evading: s.evading,
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

export function restoreHarvesterScratch(world: World, entries: HarvScratchEntry[]): void {
  let m = SCRATCH.get(world);
  if (!m) {
    m = new Map();
    SCRATCH.set(world, m);
  }
  m.clear();
  for (const e of entries) {
    m.set(e.id, {
      oreTile: e.oreTile ? { tx: e.oreTile.tx, ty: e.oreTile.ty } : undefined,
      evading: e.evading,
    });
  }
}

function setState(world: World, id: EntityId, state: HarvState): void {
  const h = world.ecs.get(id, "harvester");
  if (h) h.state = state;
}

/** Nearest tile holding ore/gem to `from`, searched outward in rings. */
export function findNearestOre(world: World, from: Vec2, maxRadius = 40): TileCoord | undefined {
  const origin = worldToTile(from);
  if (resourceHere(world, origin)) return origin;
  for (let r = 1; r <= maxRadius; r++) {
    let best: TileCoord | undefined;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const t: TileCoord = { tx: origin.tx + dx, ty: origin.ty + dy };
        if (resourceHere(world, t)) {
          if (!best) best = t;
        }
      }
    }
    if (best) return best;
  }
  return undefined;
}

function resourceHere(world: World, t: TileCoord): boolean {
  return (
    isResourceTerrain(world.map.terrainAt(t.tx, t.ty)) && world.map.resourceAt(t.tx, t.ty) > 0
  );
}

/** Nearest refinery entity owned by `playerId`, or 0 when none. */
export function findNearestRefinery(world: World, playerId: number, from: Vec2): EntityId {
  let best: EntityId = 0;
  let bestDist = Infinity;
  for (const e of world.ecs.query("buildingKind", "owner", "transform")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId !== "ore-refinery") continue;
    const tf = world.ecs.get(e, "transform")!;
    const d = dist(from, tf.pos);
    if (d < bestDist || (d === bestDist && e < best)) {
      bestDist = d;
      best = e;
    }
  }
  return best;
}

/** Path a harvester toward a tile goal, recording the goal for re-path. */
function pathTo(
  world: World,
  pathfinder: Pathfinder,
  id: EntityId,
  from: Vec2,
  goal: TileCoord,
  domain: Domain,
): void {
  setMoveGoal(world, id, goal);
  const path = pathfinder.find(worldToTile(from), goal, domain);
  const mob = world.ecs.get(id, "mobility");
  if (mob) mob.path = path ?? [tileToWorld(goal)];
}

/** Is an enemy within the threat radius of `from`? Returns its id or 0. */
function threatNear(world: World, self: EntityId, from: Vec2): EntityId {
  let best: EntityId = 0;
  let bestDist = Infinity;
  const radius = THREAT_RADIUS_TILES * TILE_SIZE;
  for (const e of world.ecs.query("transform", "owner", "weapon")) {
    if (e === self) continue;
    if (!areEnemies(world, self, e)) continue;
    const tf = world.ecs.get(e, "transform")!;
    const d = dist(from, tf.pos);
    if (d <= radius && d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  return best;
}

/**
 * Advance all harvesters one tick. `pathfinder` routes seek/return moves.
 */
export function stepHarvesters(world: World, pathfinder: Pathfinder): void {
  for (const id of world.ecs.query("harvester", "transform", "owner", "mobility")) {
    stepOne(world, pathfinder, id);
  }
}

function stepOne(world: World, pathfinder: Pathfinder, id: EntityId): void {
  const h = world.ecs.get(id, "harvester")!;
  const tf = world.ecs.get(id, "transform")!;
  const owner = world.ecs.get(id, "owner")!;
  const mob = world.ecs.get(id, "mobility")!;
  const domain = mob.domain as Domain;
  const scratch = scratchFor(world, id);

  // --- Self-defense / auto-evade --------------------------------------------
  const threat = threatNear(world, id, tf.pos);
  const armed = world.ecs.has(id, "weapon");
  if (threat !== 0) {
    if (armed) {
      // Armed harvesters return fire: hand the target to the combat system.
      const w = world.ecs.get(id, "weapon")!;
      w.targetId = threat;
    }
    // Flee toward the nearest refinery regardless (auto-evade). Unarmed ones
    // rely on this entirely; armed ones still prefer safety over slugging it out.
    const refinery = findNearestRefinery(world, owner.playerId, tf.pos);
    if (refinery !== 0) {
      const refTf = world.ecs.get(refinery, "transform")!;
      pathTo(world, pathfinder, id, tf.pos, worldToTile(refTf.pos), domain);
    }
    scratch.evading = true;
    scratch.oreTile = undefined;
    // Keep the unload/seek state so we resume work once safe, but interrupt
    // harvesting so we actually move away this tick.
    if (h.state === "harvesting") setState(world, id, "returning");
    return;
  }
  if (scratch.evading) {
    // Threat cleared: re-task from wherever we are.
    scratch.evading = false;
    if (armed) {
      const w = world.ecs.get(id, "weapon")!;
      w.targetId = undefined;
    }
    setState(world, id, h.carrying >= h.capacity ? "returning" : "idle");
  }

  // --- Normal harvest cycle --------------------------------------------------
  switch (h.state) {
    case "idle":
    case "seeking": {
      if (h.carrying >= h.capacity) {
        setState(world, id, "returning");
        return;
      }
      let ore = scratch.oreTile;
      if (!ore || !resourceHere(world, ore)) {
        ore = findNearestOre(world, tf.pos);
        scratch.oreTile = ore;
      }
      if (!ore) {
        // No ore anywhere: deposit a partial load rather than idling on it.
        if (h.carrying > 0) {
          setState(world, id, "returning");
        } else {
          setState(world, id, "idle");
          mob.path = undefined;
        }
        return;
      }
      if (chebyshev(worldToTile(tf.pos), ore) <= 0 || dist(tf.pos, tileToWorld(ore)) <= ARRIVE_PX) {
        mob.path = undefined;
        setState(world, id, "harvesting");
      } else {
        setState(world, id, "seeking");
        if (!mob.path || mob.path.length === 0) {
          pathTo(world, pathfinder, id, tf.pos, ore, domain);
        }
      }
      return;
    }

    case "harvesting": {
      const ore = scratch.oreTile;
      if (!ore || !resourceHere(world, ore)) {
        // Patch gone: return if full, otherwise look for another patch (which
        // itself falls back to returning a partial load if none remain).
        scratch.oreTile = undefined;
        setState(world, id, h.carrying >= h.capacity ? "returning" : "seeking");
        return;
      }
      const room = h.capacity - h.carrying;
      const want = Math.min(HARVEST_RATE, room);
      const taken = world.map.harvest(ore.tx, ore.ty, want);
      h.carrying += taken;
      if (world.map.resourceAt(ore.tx, ore.ty) <= 0) {
        world.events.emit("resourceDepleted", { at: ore });
        scratch.oreTile = undefined;
      }
      if (h.carrying >= h.capacity) {
        setState(world, id, "returning");
      } else if (!scratch.oreTile) {
        setState(world, id, "seeking");
      }
      return;
    }

    case "returning": {
      const refinery = findNearestRefinery(world, owner.playerId, tf.pos);
      if (refinery === 0) {
        // Nowhere to deposit: idle in place holding the load.
        mob.path = undefined;
        return;
      }
      const refTf = world.ecs.get(refinery, "transform")!;
      if (dist(tf.pos, refTf.pos) <= ARRIVE_PX + TILE_SIZE) {
        mob.path = undefined;
        setState(world, id, "unloading");
      } else if (!mob.path || mob.path.length === 0) {
        pathTo(world, pathfinder, id, tf.pos, worldToTile(refTf.pos), domain);
      }
      return;
    }

    case "unloading": {
      if (h.carrying > 0) {
        depositOre(world, owner.playerId, h.carrying);
        h.carrying = 0;
      }
      setState(world, id, "seeking");
      return;
    }
  }
}

/** Expose for tests: the acquire helper used for armed self-defense targeting. */
export { acquireTarget };
