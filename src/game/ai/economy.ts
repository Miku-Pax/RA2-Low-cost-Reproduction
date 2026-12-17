/**
 * AI economy management.
 *
 * Responsibilities (all expressed as `Command`s, never direct mutation):
 *   - keep harvesters employed: train more up to a target while the base has a
 *     refinery and spare economy headroom;
 *   - build an ore refinery early so harvesters have somewhere to unload;
 *   - keep power ahead of consumption: build a power plant BEFORE the base dips
 *     into brownout (reactive power), on top of the scripted build order;
 *   - expand with extra refineries when the economy is healthy and safe.
 *
 * Affordability is always respected: the AI only emits a `placeBuilding` /
 * `queueProduction` command when the player can currently afford the item and
 * (for buildings) a legal tile exists. The sim's incremental build drip will
 * charge the cost over time; checking full affordability up front keeps the AI
 * from committing to things it cannot start.
 */

import type { EntityId } from "../../engine/types";
import { getBuilding, getUnit } from "../data";
import type { Command } from "../sim/commands";
import { canAfford } from "../sim/economy";
import { canPlaceBuilding } from "../sim/production";
import type { World } from "../sim/world";
import type { DifficultyConfig } from "./build-order";
import { harvesterUnitFor } from "./build-order";
import {
  countBuilding,
  findPlacement,
  myProducers,
  myHarvesters,
  ownedBuildingDefs,
} from "./knowledge";

/** Target harvester count the AI works toward (scaled a little by difficulty). */
function harvesterTarget(cfg: DifficultyConfig): number {
  return cfg.armyTarget >= 12 ? 3 : 2;
}

/**
 * Power headroom below which the AI proactively queues another power plant.
 * Building consumers (refinery, factory, radar) draw power; we want a buffer so
 * production never slows. Expressed in power units of spare capacity.
 */
const POWER_BUFFER = 40;

/** Decide economy commands for this think. */
export function planEconomy(
  world: World,
  playerId: number,
  faction: "allies" | "soviets",
  cfg: DifficultyConfig,
): Command[] {
  const cmds: Command[] = [];
  const player = world.players[playerId];
  if (!player) return cmds;

  const owned = ownedBuildingDefs(world, playerId);

  // --- Reactive power: stay ahead of brownout --------------------------------
  // player.power is recomputed each sim tick; if spare capacity is thin and we
  // can afford a plant and place it, queue one now (independent of the scripted
  // build order, which may be busy on a more expensive structure).
  const spare = player.power.produced - player.power.consumed;
  if (owned.has("yard") && spare < POWER_BUFFER) {
    const plant = getBuilding("power-plant")!;
    if (canAfford(world, playerId, plant.cost)) {
      const at = findPlacement(world, playerId, "power-plant", canPlaceBuilding);
      if (at) cmds.push({ t: "placeBuilding", playerId, defId: "power-plant", at });
    }
  }

  // --- Refinery: the first economy building after power ----------------------
  // The scripted build order also lists a refinery, but place one here too if
  // we somehow have power yet no refinery (keeps harvesters useful).
  if (owned.has("power-plant") && countBuilding(world, playerId, "ore-refinery") === 0) {
    const ref = getBuilding("ore-refinery")!;
    if (canAfford(world, playerId, ref.cost)) {
      const at = findPlacement(world, playerId, "ore-refinery", canPlaceBuilding);
      if (at) cmds.push({ t: "placeBuilding", playerId, defId: "ore-refinery", at });
    }
  }

  // --- Keep harvesters employed ----------------------------------------------
  // Only train harvesters once a refinery exists (a producer, the war factory,
  // builds vehicles including harvesters). Cap at the difficulty target.
  const refineries = countBuilding(world, playerId, "ore-refinery");
  if (refineries > 0) {
    const harvId = harvesterUnitFor(faction);
    const harvDef = getUnit(harvId);
    const factories = myProducers(world, playerId, "war-factory");
    if (harvDef && factories.length > 0) {
      const have = myHarvesters(world, playerId).length + queuedCount(world, factories, harvId);
      const want = harvesterTarget(cfg) * refineries;
      if (have < want && canAfford(world, playerId, harvDef.cost)) {
        const factory = leastBusy(world, factories);
        if (factory) cmds.push({ t: "queueProduction", building: factory, defId: harvId });
      }
    }
  }

  // --- Safe expansion: a second refinery once the economy is rolling ---------
  if (
    cfg.armyTarget >= 8 &&
    refineries === 1 &&
    owned.has("war-factory") &&
    player.credits > getBuilding("ore-refinery")!.cost + 1500
  ) {
    const at = findPlacement(world, playerId, "ore-refinery", canPlaceBuilding);
    if (at) cmds.push({ t: "placeBuilding", playerId, defId: "ore-refinery", at });
  }

  return cmds;
}

/** Total queued items of `defId` across the given producers. */
function queuedCount(world: World, producers: EntityId[], defId: string): number {
  let n = 0;
  for (const p of producers) {
    const prod = world.ecs.get(p, "production");
    if (!prod) continue;
    for (const item of prod.queue) if (item.defId === defId) n++;
  }
  return n;
}

/** The producer with the shortest queue (ties broken by lowest id). */
function leastBusy(world: World, producers: EntityId[]): EntityId | undefined {
  let best: EntityId | undefined;
  let bestLen = Infinity;
  for (const p of producers) {
    const prod = world.ecs.get(p, "production");
    const len = prod ? prod.queue.length : Infinity;
    if (len < bestLen) {
      bestLen = len;
      best = p;
    }
  }
  return best;
}

export { queuedCount, leastBusy };
