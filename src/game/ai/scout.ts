/**
 * Scouting and the enemy-base belief model.
 *
 * The AI does not get to read enemy positions through the fog. Instead it forms
 * a BELIEF about where the enemy base is and refines it by sending a scout to
 * look. Belief is seeded from the map's spawn points (public map data, known to
 * both players before the match) and upgraded to a confirmed location the moment
 * one of the AI's own units actually sees an enemy building (via
 * {@link visibleEnemies}, which is fog-gated).
 *
 * State lives in {@link ScoutMemory}, owned by the controller, so it persists
 * across throttled thinks and stays deterministic (no RNG, no clocks).
 */

import type { EntityId, TileCoord, Vec2 } from "../../engine/types";
import { tileToWorld } from "../../engine/math/grid";
import { dist } from "../../engine/math/vec";
import { getUnit } from "../data";
import type { Command } from "../sim/commands";
import type { TileMap } from "../../engine/map/tilemap";
import type { World } from "../sim/world";
import { baseCenter, myArmy, visibleEnemies } from "./knowledge";

export interface ScoutMemory {
  /** Candidate enemy-base tiles still worth checking (from spawns). */
  candidates: TileCoord[];
  /** Confirmed enemy-base world position once actually seen, else undefined. */
  confirmed?: Vec2;
  /** The unit currently tasked to scout, or 0. */
  scoutId: EntityId;
  /** Candidate index the scout is currently heading to. */
  targetIndex: number;
}

export function createScoutMemory(): ScoutMemory {
  return { candidates: [], scoutId: 0, targetIndex: 0 };
}

/**
 * Seed candidate enemy-base locations from the map's spawn tiles, excluding the
 * spawn nearest our own base (that one is ours). Spawn locations are public map
 * metadata, so using them is not a fog cheat; they are only guesses until a
 * scout confirms. Idempotent: only seeds once.
 */
export function seedCandidates(world: World, playerId: number, mem: ScoutMemory): void {
  if (mem.candidates.length > 0) return;
  const map = world.map as TileMap;
  const spawns = map.spawns ?? [];
  const myBase = baseCenter(world, playerId);
  if (spawns.length === 0) {
    // Fallback: probe the opposite corner from our base.
    if (myBase) {
      const far: TileCoord = {
        tx: myBase.x > (map.width * 24) / 2 ? 2 : map.width - 3,
        ty: myBase.y > (map.height * 24) / 2 ? 2 : map.height - 3,
      };
      mem.candidates = [far];
    }
    return;
  }
  const ranked = [...spawns];
  if (myBase) {
    // Drop the spawn closest to us (ours); keep the rest as enemy candidates.
    let nearIdx = 0;
    let nearD = Infinity;
    for (let i = 0; i < ranked.length; i++) {
      const d = dist(myBase, tileToWorld(ranked[i]));
      if (d < nearD) {
        nearD = d;
        nearIdx = i;
      }
    }
    ranked.splice(nearIdx, 1);
  }
  mem.candidates = ranked;
}

/**
 * Update the belief from what we can actually see, and return a scout command
 * if a scout should move. Picks an existing fast unit as the scout when none is
 * assigned; does not itself train scouts (that is the military/economy layer).
 */
export function planScout(world: World, playerId: number, mem: ScoutMemory): Command[] {
  seedCandidates(world, playerId, mem);
  const cmds: Command[] = [];

  // Confirm the enemy base if we can see any enemy building right now.
  for (const e of visibleEnemies(world, playerId)) {
    if (world.ecs.has(e, "buildingKind")) {
      const tf = world.ecs.get(e, "transform");
      if (tf) {
        mem.confirmed = { x: tf.pos.x, y: tf.pos.y };
        break;
      }
    }
  }

  // Keep/choose a scout: prefer the fastest living army unit.
  if (mem.scoutId === 0 || !world.ecs.alive(mem.scoutId)) {
    mem.scoutId = pickScout(world, playerId);
  }
  if (mem.scoutId === 0) return cmds;

  // If the base is already confirmed, the scout rejoins army duties (no command
  // here; the military layer will fold it back in). Otherwise probe candidates.
  if (mem.confirmed) return cmds;
  if (mem.candidates.length === 0) return cmds;

  const tf = world.ecs.get(mem.scoutId, "transform");
  if (!tf) return cmds;
  const target = mem.candidates[mem.targetIndex % mem.candidates.length];
  const targetPos = tileToWorld(target);
  // Advance to the next candidate once we are close to the current one.
  if (dist(tf.pos, targetPos) < 24 * 3) {
    mem.targetIndex = (mem.targetIndex + 1) % mem.candidates.length;
  } else {
    cmds.push({ t: "move", units: [mem.scoutId], to: targetPos, formation: false });
  }
  return cmds;
}

/** The fastest living combat unit the player owns, or 0. */
function pickScout(world: World, playerId: number): EntityId {
  let best: EntityId = 0;
  let bestSpeed = -1;
  for (const e of myArmy(world, playerId)) {
    const def = getUnit(world.ecs.get(e, "unitKind")!.defId);
    if (!def) continue;
    if (def.speed > bestSpeed || (def.speed === bestSpeed && e < best)) {
      bestSpeed = def.speed;
      best = e;
    }
  }
  return best;
}

/** The AI's current best guess of the enemy base, confirmed or believed. */
export function believedEnemyBase(mem: ScoutMemory): Vec2 | undefined {
  if (mem.confirmed) return mem.confirmed;
  if (mem.candidates.length > 0) {
    return tileToWorld(mem.candidates[0]);
  }
  return undefined;
}
