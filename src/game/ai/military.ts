/**
 * AI military brain: production of combat units, defense, attack waves, target
 * selection, and retreat.
 *
 * All output is `Command`s. The AI only ever reacts to enemies it can actually
 * see ({@link visibleEnemies}, fog-gated) plus its scouting belief for where to
 * send an attack. Affordability and placement legality are respected before any
 * command is emitted.
 *
 * Flow each think:
 *   1. threat check — if visible enemies are near the base, rally the army home
 *      to defend and (on defensive difficulties) build a static defense;
 *   2. production — keep combat units queued toward the army target;
 *   3. staging/attack — once the army meets the target size and nothing is
 *      threatening home, launch a coordinated attack-move at the believed enemy
 *      base; if the committed force gets whittled down below a floor, retreat.
 */

import { TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import { dist } from "../../engine/math/vec";
import { getBuilding, getUnit } from "../data";
import type { Command } from "../sim/commands";
import { canAfford } from "../sim/economy";
import { canPlaceBuilding } from "../sim/production";
import type { World } from "../sim/world";
import type { DifficultyConfig } from "./build-order";
import { armyUnitsFor } from "./build-order";
import {
  baseCenter,
  findPlacement,
  forceStrength,
  myArmy,
  myProducers,
  ownedBuildingDefs,
  visibleEnemies,
} from "./knowledge";
import { believedEnemyBase, type ScoutMemory } from "./scout";

/** Tiles from the base within which a visible enemy counts as "attacking home". */
const DEFEND_RADIUS_TILES = 16;
/** Fraction of its launch strength an attack must keep, or it retreats. */
const RETREAT_FRACTION = 0.35;

export interface MilitaryMemory {
  /** True while an attack wave is committed and moving out. */
  attacking: boolean;
  /** Strength of the wave at launch, for retreat comparison. */
  launchStrength: number;
  /** Entities committed to the current wave. */
  wave: EntityId[];
  /** Sim tick of the first launched attack (for harness metrics); -1 if none. */
  firstAttackTick: number;
}

export function createMilitaryMemory(): MilitaryMemory {
  return { attacking: false, launchStrength: 0, wave: [], firstAttackTick: -1 };
}

/** Faction-typed helper for the defense structure id each faction builds. */
function defenseFor(faction: "allies" | "soviets"): string {
  return faction === "allies" ? "allies-bunker" : "soviets-flak-cannon";
}

export function planMilitary(
  world: World,
  playerId: number,
  faction: "allies" | "soviets",
  cfg: DifficultyConfig,
  mem: MilitaryMemory,
  scout: ScoutMemory,
): Command[] {
  const cmds: Command[] = [];
  const home = baseCenter(world, playerId);
  if (!home) return cmds;

  const army = myArmy(world, playerId);
  const seen = visibleEnemies(world, playerId);

  // --- 1. Threat assessment: enemies near home? ------------------------------
  const nearHome: EntityId[] = [];
  for (const e of seen) {
    const tf = world.ecs.get(e, "transform");
    if (tf && dist(tf.pos, home) <= DEFEND_RADIUS_TILES * TILE_SIZE) nearHome.push(e);
  }
  const underAttack = nearHome.length > 0;

  if (underAttack) {
    // Rally the whole army to the nearest threat and engage it.
    const target = nearestTo(world, home, nearHome);
    if (target !== 0 && army.length > 0) {
      cmds.push({ t: "attack", units: army, target });
    }
    // Any committed wave is recalled to defend.
    mem.attacking = false;
    mem.wave = [];

    // Proactive static defense on defensive difficulties.
    if (cfg.buildsDefenses) {
      const defCmd = tryBuildDefense(world, playerId, faction);
      if (defCmd) cmds.push(defCmd);
    }
  }

  // --- 2. Production: keep combat units flowing ------------------------------
  cmds.push(...planArmyProduction(world, playerId, faction, cfg));

  // --- 3. Staging and attack waves -------------------------------------------
  if (!underAttack) {
    if (mem.attacking) {
      cmds.push(...continueOrRetreat(world, home, mem));
    } else if (army.length >= cfg.armyTarget) {
      const launch = launchWave(world, army, scout, mem);
      if (launch) cmds.push(launch);
    }
  }

  return cmds;
}

/** Queue combat units toward the army target, cheapest buildable first. */
function planArmyProduction(
  world: World,
  playerId: number,
  faction: "allies" | "soviets",
  cfg: DifficultyConfig,
): Command[] {
  const owned = ownedBuildingDefs(world, playerId);
  const cmds: Command[] = [];

  for (const unitId of armyUnitsFor(faction)) {
    const def = getUnit(unitId);
    if (!def) continue;
    // Prereqs must all be standing buildings.
    if (!def.prereq.every((p) => owned.has(p))) continue;
    // Which of our producers can make this unit's category?
    const producers = producersForRole(world, playerId, def.role);
    if (producers.length === 0) continue;
    if (!canAfford(world, playerId, def.cost)) continue;

    // Fill each producer up to the per-building queue cap.
    for (const b of producers) {
      const prod = world.ecs.get(b, "production");
      if (!prod) continue;
      if (prod.queue.length < cfg.maxQueuePerBuilding) {
        cmds.push({ t: "queueProduction", building: b, defId: unitId });
      }
    }
    // One unit type per think keeps queues balanced and spending in check.
    if (cmds.length > 0) break;
  }
  return cmds;
}

/** Producer buildings able to make a unit of the given role. */
function producersForRole(
  world: World,
  playerId: number,
  role: string,
): EntityId[] {
  if (role === "infantry") return myProducers(world, playerId, "barracks");
  if (role === "vehicle") return myProducers(world, playerId, "war-factory");
  if (role === "aircraft") return myProducers(world, playerId, "airfield");
  if (role === "ship") return myProducers(world, playerId, "naval-yard");
  return [];
}

/** Try to place one static defense near the base; returns a command or null. */
function tryBuildDefense(
  world: World,
  playerId: number,
  faction: "allies" | "soviets",
): Command | null {
  const owned = ownedBuildingDefs(world, playerId);
  const defId = defenseFor(faction);
  const bdef = getBuilding(defId);
  if (!bdef) return null;
  // Defense prereq is barracks (see data). Respect prereq + affordability.
  if (!bdef.prereq.every((p) => owned.has(p))) return null;
  if (!canAfford(world, playerId, bdef.cost)) return null;
  const at = findPlacement(world, playerId, defId, canPlaceBuilding);
  if (!at) return null;
  return { t: "placeBuilding", playerId, defId, at };
}

/** Launch a coordinated attack wave at the believed enemy base. */
function launchWave(
  world: World,
  army: EntityId[],
  scout: ScoutMemory,
  mem: MilitaryMemory,
): Command | null {
  const dest = believedEnemyBase(scout);
  if (!dest) return null;
  mem.attacking = true;
  mem.wave = [...army];
  mem.launchStrength = forceStrength(world, army);
  if (mem.firstAttackTick < 0) mem.firstAttackTick = world.tick;
  return { t: "attackMove", units: army, to: dest };
}

/** Keep the wave moving, or retreat it home if it has been ground down. */
function continueOrRetreat(
  world: World,
  home: Vec2,
  mem: MilitaryMemory,
): Command[] {
  const alive = mem.wave.filter((e) => world.ecs.alive(e));
  mem.wave = alive;
  if (alive.length === 0) {
    mem.attacking = false;
    return [];
  }
  const strength = forceStrength(world, alive);
  if (strength < mem.launchStrength * RETREAT_FRACTION) {
    // Whittled down: pull survivors back to defend.
    mem.attacking = false;
    const regroup = { x: home.x, y: home.y };
    return [{ t: "move", units: alive, to: regroup, formation: true }];
  }
  return [];
}

/** Nearest entity in `ids` to a point, or 0. */
function nearestTo(world: World, from: Vec2, ids: EntityId[]): EntityId {
  let best: EntityId = 0;
  let bestD = Infinity;
  for (const e of ids) {
    const tf = world.ecs.get(e, "transform");
    if (!tf) continue;
    const d = dist(from, tf.pos);
    if (d < bestD || (d === bestD && e < best)) {
      bestD = d;
      best = e;
    }
  }
  return best;
}
