import { TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import type { ArmorKind } from "../../engine/ecs";
import type { DamageKind, ProjectileKind } from "../data/schema";
import { add, dist, normalize, scale, sub } from "../../engine/math/vec";
import type { World } from "./world";
import { applyDamage } from "./damage";

/**
 * In-flight projectiles.
 *
 * Weapons spawn a projectile via {@link spawnProjectile}; `stepProjectiles`
 * advances each one toward its target and resolves impact. Behavior by kind:
 *   - hitscan / beam: resolve on the first tick (instant hit), no travel.
 *   - bullet / shell / missile: travel at a fixed speed toward the target's
 *     current position, impacting on arrival.
 * On impact the projectile deals its damage to the primary target and, when it
 * has a splash radius, to every entity within `splashTiles` of the impact point
 * (friendly fire included, matching the classic model).
 *
 * Projectiles are stored off-ECS in a per-world list because they are transient
 * and do not need queries/components; this keeps determinism simple (ascending
 * spawn order) and avoids churning entity ids.
 */

export interface Projectile {
  kind: ProjectileKind;
  pos: Vec2;
  /** Target entity; re-read each tick for homing travel. */
  target: EntityId;
  /** Fallback impact point if the target dies mid-flight. */
  aim: Vec2;
  damage: number;
  damageKind: DamageKind;
  splashTiles: number;
  /** Pixels per tick for travelling projectiles. */
  speed: number;
  attacker: EntityId;
  /** True once the projectile has impacted and should be removed. */
  done: boolean;
}

/** Travel speed (pixels/tick) per projectile kind. Hitscan/beam are instant. */
const PROJECTILE_SPEED: Record<ProjectileKind, number> = {
  hitscan: 0,
  beam: 0,
  bullet: TILE_SIZE * 0.9,
  shell: TILE_SIZE * 0.6,
  missile: TILE_SIZE * 0.5,
};

const PROJECTILES = new WeakMap<World, Projectile[]>();

/** The live projectile list for a world (created lazily). */
export function projectiles(world: World): Projectile[] {
  let list = PROJECTILES.get(world);
  if (!list) {
    list = [];
    PROJECTILES.set(world, list);
  }
  return list;
}

/**
 * Maximum number of live projectiles retained. Travelling projectiles are
 * short-lived (they impact within a few ticks), so this cap is far above any
 * realistic in-flight count; it bounds memory/CPU if a pathological burst of
 * fire ever occurs. When exceeded, the OLDEST projectiles are dropped (they are
 * closest to impact and least important to keep). Determinism is preserved
 * because the list stays in ascending spawn order and the drop is deterministic.
 */
export const MAX_PROJECTILES = 4096;

/** Snapshot the live projectile list for save/load (deep copy, in order). */
export function snapshotProjectiles(world: World): Projectile[] {
  return projectiles(world).map((p) => ({
    ...p,
    pos: { x: p.pos.x, y: p.pos.y },
    aim: { x: p.aim.x, y: p.aim.y },
  }));
}

/** Replace the live projectile list from a snapshot. */
export function restoreProjectiles(world: World, list: Projectile[]): void {
  const live = projectiles(world);
  live.length = 0;
  for (const p of list) {
    live.push({ ...p, pos: { x: p.pos.x, y: p.pos.y }, aim: { x: p.aim.x, y: p.aim.y } });
  }
}

export interface SpawnProjectileOptions {
  from: Vec2;
  target: EntityId;
  aim: Vec2;
  kind: ProjectileKind;
  damage: number;
  damageKind: DamageKind;
  splashTiles?: number;
  attacker: EntityId;
}

/** Create a projectile heading for `target`. */
export function spawnProjectile(world: World, opts: SpawnProjectileOptions): Projectile {
  const p: Projectile = {
    kind: opts.kind,
    pos: { x: opts.from.x, y: opts.from.y },
    target: opts.target,
    aim: { x: opts.aim.x, y: opts.aim.y },
    damage: opts.damage,
    damageKind: opts.damageKind,
    splashTiles: opts.splashTiles ?? 0,
    speed: PROJECTILE_SPEED[opts.kind],
    attacker: opts.attacker,
    done: false,
  };
  const list = projectiles(world);
  list.push(p);
  // Bound the live list: drop the oldest (front) entries if a burst ever blows
  // past the cap. Oldest projectiles are nearest impact, so losing them is the
  // least disruptive; this keeps render/step cost bounded in a huge battle.
  if (list.length > MAX_PROJECTILES) {
    list.splice(0, list.length - MAX_PROJECTILES);
  }
  return p;
}

/** Current world-space position of a projectile's target, or its last aim. */
function targetPoint(world: World, p: Projectile): Vec2 {
  const tf = world.ecs.get(p.target, "transform");
  if (tf && world.ecs.alive(p.target)) {
    p.aim = { x: tf.pos.x, y: tf.pos.y };
  }
  return p.aim;
}

/** Resolve an impact: primary damage plus optional splash. */
function impact(world: World, p: Projectile): void {
  p.done = true;
  world.events.emit("projectileImpact", { target: p.target, attacker: p.attacker, kind: p.kind });
  // Primary hit on the intended target if it is still alive.
  if (world.ecs.alive(p.target) && world.ecs.has(p.target, "health")) {
    applyDamage(world, p.target, p.damage, p.damageKind, p.attacker);
  }
  if (p.splashTiles <= 0) return;

  const radius = p.splashTiles * TILE_SIZE;
  const center = p.aim;
  for (const id of world.ecs.query("transform", "health")) {
    if (id === p.target) continue; // primary already hit
    const tf = world.ecs.get(id, "transform")!;
    const d = dist(center, tf.pos);
    if (d > radius) continue;
    // Linear falloff from full at center to ~half at the rim.
    const falloff = 1 - 0.5 * (d / radius);
    applyDamage(world, id, p.damage * falloff, p.damageKind, p.attacker);
  }
}

/** Advance every projectile one tick and remove any that impacted. */
export function stepProjectiles(world: World): void {
  const list = projectiles(world);
  if (list.length === 0) return;

  for (const p of list) {
    if (p.done) continue;
    if (p.speed <= 0) {
      // Instant weapons (hitscan/beam): snap to the target and hit immediately.
      p.aim = targetPoint(world, p);
      p.pos = { x: p.aim.x, y: p.aim.y };
      impact(world, p);
      continue;
    }
    const aim = targetPoint(world, p);
    const toTarget = sub(aim, p.pos);
    const d = dist(p.pos, aim);
    if (d <= p.speed) {
      p.pos = { x: aim.x, y: aim.y };
      impact(world, p);
    } else {
      p.pos = add(p.pos, scale(normalize(toTarget), p.speed));
    }
  }

  // Compact: drop impacted projectiles in place, preserving order.
  const live = list.filter((p) => !p.done);
  list.length = 0;
  list.push(...live);
}

/** Armor helper re-exported for tests/combat that need the type locally. */
export type { ArmorKind };
