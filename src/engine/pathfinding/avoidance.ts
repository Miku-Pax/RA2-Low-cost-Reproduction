import type { Vec2 } from "../types";
import { add, len, normalize, scale, sub } from "../math/vec";

/**
 * Local avoidance (boids-lite) used by the movement system each tick so units
 * follow their path without piling up or clipping through each other.
 *
 * `steer` blends three influences into a single desired direction:
 *   - path following: the unit's intended direction toward its next waypoint,
 *   - separation: push away from crowding neighbours (stronger when closer),
 *   - obstacle avoidance: push away from nearby blocked points.
 *
 * Pure vector math, deterministic, and independent of the world/renderer.
 */

export interface Neighbor {
  pos: Vec2;
  radius: number;
}

export interface AvoidanceConfig {
  /** Weight of the desired path direction. */
  pathWeight: number;
  /** Weight of the separation push. */
  separationWeight: number;
  /** Weight of obstacle repulsion. */
  obstacleWeight: number;
  /** Neighbours farther than this many pixels are ignored. */
  neighborRange: number;
}

export const DEFAULT_AVOIDANCE: AvoidanceConfig = {
  pathWeight: 1,
  separationWeight: 1.5,
  obstacleWeight: 2,
  neighborRange: 48,
};

/**
 * Separation steering: sum of normalized away-vectors from neighbours, each
 * scaled by how deep the overlap is. Returns a non-normalized accumulation so
 * the caller can weight it against other influences.
 */
export function separation(
  self: Vec2,
  selfRadius: number,
  neighbors: readonly Neighbor[],
  range: number,
): Vec2 {
  let acc: Vec2 = { x: 0, y: 0 };
  for (const n of neighbors) {
    const away = sub(self, n.pos);
    const d = len(away);
    if (d >= range) continue;
    const minDist = selfRadius + n.radius;
    if (d <= 1e-6) {
      // Perfectly coincident: skip; caller may add a deterministic jitter.
      continue;
    }
    // Strength grows as units overlap; falls off to zero at `range`.
    const overlap = Math.max(0, minDist - d);
    const falloff = overlap > 0 ? overlap / minDist + 0.25 : (range - d) / range;
    acc = add(acc, scale(normalize(away), falloff));
  }
  return acc;
}

/** Repulsion from nearby obstacle points (e.g. blocked tile centers). */
export function obstacleAvoid(
  self: Vec2,
  obstacles: readonly Vec2[],
  range: number,
): Vec2 {
  let acc: Vec2 = { x: 0, y: 0 };
  for (const o of obstacles) {
    const away = sub(self, o);
    const d = len(away);
    if (d >= range || d <= 1e-6) continue;
    acc = add(acc, scale(normalize(away), (range - d) / range));
  }
  return acc;
}

/**
 * Blend path following, separation and obstacle avoidance into a single unit
 * steering direction. Returns the desired direction normalized; if all
 * influences cancel out it returns the normalized desired path direction (or a
 * zero vector when even that is zero).
 */
export function steer(
  self: Vec2,
  selfRadius: number,
  desiredDir: Vec2,
  neighbors: readonly Neighbor[],
  obstacles: readonly Vec2[] = [],
  config: AvoidanceConfig = DEFAULT_AVOIDANCE,
): Vec2 {
  const path = scale(normalize(desiredDir), config.pathWeight);
  const sep = scale(
    separation(self, selfRadius, neighbors, config.neighborRange),
    config.separationWeight,
  );
  const obs = scale(
    obstacleAvoid(self, obstacles, config.neighborRange),
    config.obstacleWeight,
  );
  const blended = add(add(path, sep), obs);
  if (len(blended) <= 1e-6) {
    return normalize(desiredDir);
  }
  return normalize(blended);
}
