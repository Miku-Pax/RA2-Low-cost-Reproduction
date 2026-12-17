import { TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import { dist } from "../../engine/math/vec";
import { worldToTile, bresenham } from "../../engine/math/grid";
import { getDef } from "../data";
import type { WeaponDef } from "../data/schema";
import { FIXED_STEP_MS } from "../../engine/types";
import type { World } from "./world";
import { spawnProjectile } from "./projectiles";

/**
 * Combat: target acquisition, line-of-sight, cooldowns and firing.
 *
 * Every entity with a `weapon` scans for a valid enemy target each tick:
 *   - an explicit `weapon.targetId` (from an `attack` command) takes priority
 *     while it stays alive and, for ranged stances, in range;
 *   - otherwise the unit auto-acquires the nearest enemy in weapon range,
 *     unless its stance is `holdFire`.
 * A unit only fires when the target is within range, within line-of-sight, and
 * the weapon's cooldown has elapsed. Firing spawns a projectile (see
 * `projectiles.ts`) and resets the cooldown from the weapon's data value.
 *
 * Stances:
 *   - `aggressive` (default): auto-acquire and pursue-via-combat is left to the
 *     movement/attack-move layer; combat itself fires at anything in range.
 *   - `guard`: auto-acquire only targets within range, never leaves position.
 *   - `holdFire`: never auto-acquires; fires only at an explicit attack target.
 *
 * Attack-move is handled as a per-entity flag: while attack-moving a unit keeps
 * its movement path but auto-acquires and fires at enemies it encounters, and
 * {@link stepCombat} reports whether it engaged so the caller can pause motion.
 */

export type Stance = "aggressive" | "guard" | "holdFire";

interface CombatState {
  stance: Stance;
  /** Destination for an active attack-move order, if any. */
  attackMoveTo?: Vec2;
}

const COMBAT_STATE = new WeakMap<World, Map<EntityId, CombatState>>();

function stateMap(world: World): Map<EntityId, CombatState> {
  let m = COMBAT_STATE.get(world);
  if (!m) {
    m = new Map();
    COMBAT_STATE.set(world, m);
  }
  return m;
}

function stateFor(world: World, id: EntityId): CombatState {
  const m = stateMap(world);
  let s = m.get(id);
  if (!s) {
    s = { stance: "aggressive" };
    m.set(id, s);
  }
  return s;
}

/** Set a unit's firing stance. */
export function setStance(world: World, id: EntityId, stance: Stance): void {
  stateFor(world, id).stance = stance;
}

export function getStance(world: World, id: EntityId): Stance {
  return stateFor(world, id).stance;
}

/** Mark/clear an attack-move destination for a unit. */
export function setAttackMove(world: World, id: EntityId, to: Vec2 | undefined): void {
  stateFor(world, id).attackMoveTo = to;
}

export function attackMoveDest(world: World, id: EntityId): Vec2 | undefined {
  return stateMap(world).get(id)?.attackMoveTo;
}

/**
 * Serializable view of the per-entity combat state (stance + attack-move goal).
 * Used by save/load so a saved match resumes with identical firing stances and
 * in-flight attack-move orders. Only entries differing from the default
 * ("aggressive", no attack-move) need to round-trip, but we snapshot all live
 * entries for simplicity; ascending id keeps it deterministic.
 */
export interface CombatStateEntry {
  id: EntityId;
  stance: Stance;
  attackMoveTo?: Vec2;
}

export function snapshotCombatState(world: World): CombatStateEntry[] {
  const out: CombatStateEntry[] = [];
  for (const [id, s] of stateMap(world)) {
    out.push({
      id,
      stance: s.stance,
      attackMoveTo: s.attackMoveTo ? { x: s.attackMoveTo.x, y: s.attackMoveTo.y } : undefined,
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

export function restoreCombatState(world: World, entries: CombatStateEntry[]): void {
  const m = stateMap(world);
  m.clear();
  for (const e of entries) {
    m.set(e.id, {
      stance: e.stance,
      attackMoveTo: e.attackMoveTo ? { x: e.attackMoveTo.x, y: e.attackMoveTo.y } : undefined,
    });
  }
}

/** Resolve the weapon def attached to an entity, or undefined. */
function weaponDefFor(world: World, id: EntityId): WeaponDef | undefined {
  const w = world.ecs.get(id, "weapon");
  if (!w) return undefined;
  const def = getDef(w.defId);
  return def?.weapon;
}

/** Two entities are enemies if both have owners on different, non-allied teams. */
export function areEnemies(world: World, a: EntityId, b: EntityId): boolean {
  const oa = world.ecs.get(a, "owner");
  const ob = world.ecs.get(b, "owner");
  if (!oa || !ob) return false;
  if (oa.playerId === ob.playerId) return false;
  const pa = world.players[oa.playerId];
  const pb = world.players[ob.playerId];
  if (!pa || !pb) return true;
  if (pa.teamId === pb.teamId) return false;
  return true;
}

/** Line-of-sight: no impassable (rock) tile lies between attacker and target. */
export function hasLineOfSight(world: World, from: Vec2, to: Vec2): boolean {
  const line = bresenham(worldToTile(from), worldToTile(to));
  for (let i = 1; i < line.length - 1; i++) {
    if (world.map.terrainAt(line[i].tx, line[i].ty) === "rock") return false;
  }
  return true;
}

/** Nearest living enemy within `rangeTiles` of `from`, or 0 if none. */
export function acquireTarget(
  world: World,
  self: EntityId,
  from: Vec2,
  rangeTiles: number,
): EntityId {
  const rangePx = rangeTiles * TILE_SIZE;
  let best: EntityId = 0;
  let bestDist = Infinity;
  for (const id of world.ecs.query("transform", "health", "owner")) {
    if (id === self) continue;
    if (!areEnemies(world, self, id)) continue;
    const tf = world.ecs.get(id, "transform")!;
    const d = dist(from, tf.pos);
    if (d > rangePx) continue;
    if (!hasLineOfSight(world, from, tf.pos)) continue;
    if (d < bestDist || (d === bestDist && id < best)) {
      bestDist = d;
      best = id;
    }
  }
  return best;
}

/** True when `target` is a valid, in-range, visible foe of `self`. */
function targetValid(
  world: World,
  self: EntityId,
  from: Vec2,
  target: EntityId,
  rangeTiles: number,
): boolean {
  if (!target || !world.ecs.alive(target)) return false;
  if (!world.ecs.has(target, "health")) return false;
  if (!areEnemies(world, self, target)) return false;
  const tf = world.ecs.get(target, "transform");
  if (!tf) return false;
  if (dist(from, tf.pos) > rangeTiles * TILE_SIZE) return false;
  return hasLineOfSight(world, from, tf.pos);
}

/**
 * One combat tick. `brownout` scales weapon cooldown recovery for buildings in
 * an under-powered base (defense fires slower); defaults to full speed. Returns
 * the set of entities that engaged a target this tick (used by attack-move to
 * decide whether to hold position).
 */
export function stepCombat(
  world: World,
  brownoutByPlayer: (playerId: number) => number = () => 1,
): Set<EntityId> {
  const engaged = new Set<EntityId>();

  for (const id of world.ecs.query("weapon", "transform")) {
    const weapon = world.ecs.get(id, "weapon")!;
    const wdef = weaponDefFor(world, id);
    if (!wdef) continue;

    const tf = world.ecs.get(id, "transform")!;
    const from = tf.pos;
    const stance = getStance(world, id);

    // Tick cooldown down, slowed by brownout for stationary defenses.
    if (weapon.cooldownMs > 0) {
      const owner = world.ecs.get(id, "owner");
      const isBuilding = world.ecs.has(id, "buildingKind");
      const factor = isBuilding && owner ? brownoutByPlayer(owner.playerId) : 1;
      weapon.cooldownMs = Math.max(0, weapon.cooldownMs - FIXED_STEP_MS * factor);
    }

    // Pick a target: keep an explicit/valid one, else auto-acquire by stance.
    let target = weapon.targetId ?? 0;
    if (!targetValid(world, id, from, target, wdef.rangeTiles)) {
      target = 0;
      weapon.targetId = undefined;
    }
    if (target === 0 && stance !== "holdFire") {
      target = acquireTarget(world, id, from, wdef.rangeTiles);
      if (target !== 0) weapon.targetId = target;
    }
    if (target === 0) continue;

    engaged.add(id);

    // Fire when off cooldown.
    if (weapon.cooldownMs > 0) continue;
    const tgtTf = world.ecs.get(target, "transform")!;
    fireAt(world, id, from, target, tgtTf.pos, wdef);
    weapon.cooldownMs = wdef.cooldownMs;
    world.events.emit("weaponFired", { attacker: id, kind: wdef.projectile });
  }

  return engaged;
}

/** Spawn the projectile for a single shot. */
function fireAt(
  world: World,
  attacker: EntityId,
  from: Vec2,
  target: EntityId,
  aim: Vec2,
  wdef: WeaponDef,
): void {
  spawnProjectile(world, {
    from,
    target,
    aim,
    kind: wdef.projectile,
    damage: wdef.damage,
    damageKind: wdef.damageKind,
    splashTiles: wdef.splashTiles,
    attacker,
  });
}
