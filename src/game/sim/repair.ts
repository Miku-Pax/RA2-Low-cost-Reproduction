import { type EntityId } from "../../engine/types";
import type { World } from "./world";
import { getBuilding, getDef } from "../data";
import { canAfford, spendCredits, grantCredits } from "./economy";

/**
 * Repair and sell affordances (UX item 10).
 *
 * Repair is a toggle: flagged entities regenerate hit points over time while
 * their owner can pay the drip cost. The cost is proportional to the fraction
 * of the entity's build cost represented by each healed hit point, so repairing
 * a unit from near-death back to full costs roughly {@link REPAIR_COST_FRACTION}
 * of its value. When an entity reaches full hp its repair flag clears
 * automatically.
 *
 * Sell returns a partial refund of a building's cost and removes it. Walls and
 * the like are sellable too; anything without a building def is rejected.
 *
 * Deterministic: no RNG; repair state is kept off-ECS keyed by world. Repairs
 * run in ascending entity-id order.
 */

/** Hit points restored per sim tick while repairing. */
export const REPAIR_HP_PER_TICK = 2;
/** Fraction of an entity's build cost paid to fully repair it from zero hp. */
export const REPAIR_COST_FRACTION = 0.5;
/** Fraction of a building's cost returned when sold. */
export const SELL_REFUND_FRACTION = 0.5;

const REPAIRING = new WeakMap<World, Set<EntityId>>();

function repairSet(world: World): Set<EntityId> {
  let s = REPAIRING.get(world);
  if (!s) {
    s = new Set();
    REPAIRING.set(world, s);
  }
  return s;
}

/** Is an entity currently flagged for repair? */
export function isRepairing(world: World, id: EntityId): boolean {
  return repairSet(world).has(id);
}

/**
 * Toggle an entity's repair flag. Only entities below full hp can begin
 * repairing; toggling an already-full entity is a no-op. Returns the new state.
 */
export function toggleRepair(world: World, id: EntityId): boolean {
  const set = repairSet(world);
  if (set.has(id)) {
    set.delete(id);
    return false;
  }
  const health = world.ecs.get(id, "health");
  if (!health || health.hp >= health.max) return false;
  set.add(id);
  return true;
}

/** Explicitly set an entity's repair flag. */
export function setRepairing(world: World, id: EntityId, on: boolean): void {
  const set = repairSet(world);
  if (on) {
    const health = world.ecs.get(id, "health");
    if (health && health.hp < health.max) set.add(id);
  } else {
    set.delete(id);
  }
}

/** Per-hit-point repair cost for an entity, from its build cost. */
export function repairCostPerHp(world: World, id: EntityId): number {
  const def = defFor(world, id);
  const health = world.ecs.get(id, "health");
  if (!def || !health || health.max <= 0) return 0;
  return (def.cost * REPAIR_COST_FRACTION) / health.max;
}

function defFor(world: World, id: EntityId): { cost: number } | undefined {
  const bk = world.ecs.get(id, "buildingKind");
  if (bk) return getBuilding(bk.defId);
  const uk = world.ecs.get(id, "unitKind");
  if (uk) return getDef(uk.defId);
  return undefined;
}

/**
 * Compute the refund for selling a building, as a whole number of credits.
 * Returns 0 for non-buildings.
 */
export function sellRefund(world: World, building: EntityId): number {
  const bk = world.ecs.get(building, "buildingKind");
  if (!bk) return 0;
  const def = getBuilding(bk.defId);
  if (!def) return 0;
  return Math.floor(def.cost * SELL_REFUND_FRACTION);
}

/**
 * Sell a building: credit the owner the partial refund and destroy it. Returns
 * the refunded amount, or 0 if the target is not a sellable building.
 */
export function sellBuilding(world: World, building: EntityId): number {
  const owner = world.ecs.get(building, "owner");
  const refund = sellRefund(world, building);
  if (!owner || refund <= 0) {
    if (world.ecs.has(building, "buildingKind")) {
      // A zero-cost building is still removed, just without a refund.
      repairSet(world).delete(building);
      world.ecs.destroy(building);
    }
    return 0;
  }
  grantCredits(world, owner.playerId, refund);
  repairSet(world).delete(building);
  world.ecs.destroy(building);
  return refund;
}

/**
 * One repair tick: heal each flagged entity, charging its owner. If the owner
 * cannot pay this tick's slice the entity simply does not heal (it stays
 * flagged and resumes when funds return). Full-hp entities clear their flag.
 */
export function stepRepair(world: World): void {
  const set = repairSet(world);
  if (set.size === 0) return;
  for (const id of [...set].sort((a, b) => a - b)) {
    if (!world.ecs.alive(id)) {
      set.delete(id);
      continue;
    }
    const health = world.ecs.get(id, "health");
    const owner = world.ecs.get(id, "owner");
    if (!health || !owner) {
      set.delete(id);
      continue;
    }
    if (health.hp >= health.max) {
      set.delete(id);
      continue;
    }
    const heal = Math.min(REPAIR_HP_PER_TICK, health.max - health.hp);
    const cost = repairCostPerHp(world, id) * heal;
    if (cost > 0 && !canAfford(world, owner.playerId, cost)) continue;
    if (cost > 0) spendCredits(world, owner.playerId, cost);
    health.hp += heal;
    if (health.hp >= health.max) set.delete(id);
  }
}
