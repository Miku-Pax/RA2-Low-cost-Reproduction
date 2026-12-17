import type { EntityId, Player } from "../../engine/types";
import { getBuilding } from "../data";
import type { World } from "./world";

/**
 * Economy: player credits, refinery/silo storage, and the power grid.
 *
 * Balance values (storage per building, power produced/consumed) come from the
 * data tables, never hard-coded here. The module exposes pure helpers so
 * production/harvester systems can query and mutate credits, plus a per-tick
 * pass that recomputes each player's power produced/consumed from their live
 * buildings and derives the brownout factor.
 */

/**
 * Credit storage granted per storage building. Buildings contribute capacity by
 * category: a refinery holds a base buffer and each silo adds more. These are
 * economy-model constants (not per-unit balance), kept here with the system
 * that owns the storage rule.
 */
export const BASE_CREDIT_CAP = 2000;
export const REFINERY_STORAGE = 2000;
export const SILO_STORAGE = 1500;

/** Below this produced/consumed ratio the grid is in brownout. */
export const BROWNOUT_THRESHOLD = 1;

/**
 * Production/radar speed when fully browned out (no spare power at all). Scales
 * linearly between this and 1 as the produced/consumed ratio approaches the
 * threshold. Classic RTS behavior: low power slows, never fully stops.
 */
export const MIN_BROWNOUT_FACTOR = 0.4;

/** All buildings a player owns (live `buildingKind` + matching `owner`). */
export function playerBuildings(world: World, playerId: number): EntityId[] {
  const out: EntityId[] = [];
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) out.push(e);
  }
  return out;
}

/**
 * Total credit storage capacity for a player: a base buffer plus each live
 * refinery/silo's contribution. Destroyed storage shrinks the cap.
 */
export function creditCapacity(world: World, playerId: number): number {
  let cap = BASE_CREDIT_CAP;
  for (const e of playerBuildings(world, playerId)) {
    const def = getBuilding(world.ecs.get(e, "buildingKind")!.defId);
    if (!def) continue;
    if (def.category === "refinery") {
      // The refinery itself and silos are both category "refinery"; distinguish
      // by whether they produce: only the ore-refinery stores the big buffer.
      cap += def.id === "ore-silo" ? SILO_STORAGE : REFINERY_STORAGE;
    }
  }
  return cap;
}

/** Add credits to a player, clamped to capacity. Returns the amount actually stored. */
export function addCredits(world: World, playerId: number, amount: number): number {
  const player = world.players[playerId];
  if (!player || amount <= 0) return 0;
  // The cap limits growth but never claws back credits a player already holds
  // (e.g. starting funds or a scenario grant above current storage).
  const cap = Math.max(creditCapacity(world, playerId), player.credits);
  const before = player.credits;
  player.credits = Math.min(cap, before + amount);
  const delta = player.credits - before;
  if (delta !== 0) {
    world.events.emit("creditsChanged", { playerId, credits: player.credits, delta });
  }
  return delta;
}

/** Spend credits if affordable; returns true and deducts, else false (no change). */
export function spendCredits(world: World, playerId: number, amount: number): boolean {
  const player = world.players[playerId];
  if (!player || amount < 0) return false;
  if (player.credits < amount) return false;
  player.credits -= amount;
  if (amount !== 0) {
    world.events.emit("creditsChanged", { playerId, credits: player.credits, delta: -amount });
  }
  return true;
}

/**
 * Add credits WITHOUT applying the storage cap. Used for refunds and scenario
 * grants, which return money already accounted for rather than new income.
 */
export function grantCredits(world: World, playerId: number, amount: number): number {
  const player = world.players[playerId];
  if (!player || amount <= 0) return 0;
  player.credits += amount;
  world.events.emit("creditsChanged", { playerId, credits: player.credits, delta: amount });
  return amount;
}

/** Can a player afford `amount` right now? */
export function canAfford(world: World, playerId: number, amount: number): boolean {
  const player = world.players[playerId];
  return !!player && player.credits >= amount;
}

/**
 * Deposit a harvester's load into a player's treasury. A full load may exceed
 * remaining storage; the overflow is lost (classic behavior) and the stored
 * amount is returned.
 */
export function depositOre(world: World, playerId: number, amount: number): number {
  return addCredits(world, playerId, amount);
}

/**
 * Recompute a player's power produced/consumed by summing each live building's
 * `power` (positive produces, negative consumes). Writes into `player.power`.
 */
export function recomputePower(world: World, player: Player): void {
  let produced = 0;
  let consumed = 0;
  for (const e of playerBuildings(world, player.id)) {
    const def = getBuilding(world.ecs.get(e, "buildingKind")!.defId);
    if (!def) continue;
    if (def.power >= 0) produced += def.power;
    else consumed += -def.power;
  }
  player.power.produced = produced;
  player.power.consumed = consumed;
}

/**
 * Brownout factor in `[MIN_BROWNOUT_FACTOR, 1]` for a player's grid. 1 means
 * full power (produced >= consumed). As the deficit deepens the factor drops
 * toward {@link MIN_BROWNOUT_FACTOR}, which slows production, radar and defense
 * that scale their rate by this value.
 */
export function brownoutFactor(player: Player): number {
  const { produced, consumed } = player.power;
  if (consumed <= 0) return 1;
  const ratio = produced / consumed;
  if (ratio >= BROWNOUT_THRESHOLD) return 1;
  // Linear fade from full power (ratio 1) to no power (ratio 0).
  const scaled = MIN_BROWNOUT_FACTOR + (1 - MIN_BROWNOUT_FACTOR) * Math.max(0, ratio);
  return Math.max(MIN_BROWNOUT_FACTOR, Math.min(1, scaled));
}

/** True when a player's grid is under-powered (in brownout). */
export function isBrownout(player: Player): boolean {
  return player.power.consumed > 0 && player.power.produced < player.power.consumed;
}

/** Per-tick economy pass: refresh every player's power grid. */
export function stepEconomy(world: World): void {
  for (const player of world.players) {
    if (player.kind === "neutral") continue;
    recomputePower(world, player);
  }
}
