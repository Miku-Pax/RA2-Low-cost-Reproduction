import { TILE_SIZE, type EntityId, type TileCoord, type Vec2 } from "../../engine/types";
import { add, dist, len, scale, sub } from "../../engine/math/vec";
import { tileToWorld, worldToTile, dirTo8, chebyshev } from "../../engine/math/grid";
import { steer, type Neighbor } from "../../engine/pathfinding/avoidance";
import type { Pathfinder } from "../../engine/pathfinding";
import type { Domain } from "../../engine/map/terrain";
import type { World } from "./world";

/**
 * Movement system: advances every entity that has a `mobility.path` along its
 * waypoints each tick, applying boids-lite avoidance so crowds don't stack.
 *
 * - Path following: head toward the current waypoint; pop it on arrival.
 * - Avoidance: blend in separation from nearby movers (from the engine's
 *   `steer`) so groups don't overlap while travelling.
 * - Arrival: when the final waypoint is reached the path is cleared.
 * - Blocked re-path: if a unit makes no progress for a while it asks the
 *   pathfinder for a fresh route to its goal (last waypoint).
 * - Formation: {@link assignFormation} spreads a group's goal over distinct
 *   tiles around the target so the selection settles without permanent overlap.
 *
 * Deterministic: iterates entities in ascending id order and uses no RNG.
 */

/** Pixels within which a waypoint counts as reached. */
const ARRIVE_EPSILON = TILE_SIZE * 0.35;
/** Ticks of near-zero progress before a unit requests a re-path. */
const STUCK_TICKS = 30;
/** Minimum per-tick progress (pixels) that counts as "moving". */
const PROGRESS_EPSILON = 0.15;

/** Per-entity movement bookkeeping that is not part of the saved ECS state. */
interface MoveState {
  lastPos: Vec2;
  stuckTicks: number;
  /** Final goal tile, retained so we can re-path when blocked. */
  goal?: TileCoord;
}

const MOVE_STATE = new WeakMap<World, Map<EntityId, MoveState>>();

function stateMap(world: World): Map<EntityId, MoveState> {
  let m = MOVE_STATE.get(world);
  if (!m) {
    m = new Map();
    MOVE_STATE.set(world, m);
  }
  return m;
}

/**
 * Serializable view of per-entity movement bookkeeping (stuck tracking + goal).
 * Round-tripped by save/load so a saved match resumes with identical re-path
 * behaviour. Ascending id keeps it deterministic.
 */
export interface MoveStateEntry {
  id: EntityId;
  lastPos: Vec2;
  stuckTicks: number;
  goal?: TileCoord;
}

export function snapshotMoveState(world: World): MoveStateEntry[] {
  const out: MoveStateEntry[] = [];
  for (const [id, s] of stateMap(world)) {
    out.push({
      id,
      lastPos: { x: s.lastPos.x, y: s.lastPos.y },
      stuckTicks: s.stuckTicks,
      goal: s.goal ? { tx: s.goal.tx, ty: s.goal.ty } : undefined,
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

export function restoreMoveState(world: World, entries: MoveStateEntry[]): void {
  const m = stateMap(world);
  m.clear();
  for (const e of entries) {
    m.set(e.id, {
      lastPos: { x: e.lastPos.x, y: e.lastPos.y },
      stuckTicks: e.stuckTicks,
      goal: e.goal ? { tx: e.goal.tx, ty: e.goal.ty } : undefined,
    });
  }
}

/** Record the goal tile for an entity so a blocked re-path can aim correctly. */
export function setMoveGoal(world: World, id: EntityId, goal: TileCoord): void {
  const m = stateMap(world);
  const s = m.get(id);
  if (s) s.goal = goal;
  else m.set(id, { lastPos: { x: 0, y: 0 }, stuckTicks: 0, goal });
}

/**
 * Deterministic spiral of tile offsets (ring by ring outward from the center).
 * Used to spread a formation over distinct tiles.
 */
function spiralOffsets(count: number): TileCoord[] {
  const out: TileCoord[] = [{ tx: 0, ty: 0 }];
  let ring = 1;
  while (out.length < count) {
    for (let dx = -ring; dx <= ring && out.length < count; dx++) {
      for (let dy = -ring; dy <= ring && out.length < count; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        out.push({ tx: dx, ty: dy });
      }
    }
    ring++;
  }
  return out;
}

/**
 * Assign each unit in `units` a distinct destination tile near `goal` and set a
 * path toward it via the pathfinder. Units keep their relative spread so the
 * group settles to separate tiles instead of a single point. Returns the number
 * of units that received a path.
 */
export function assignFormation(
  world: World,
  pathfinder: Pathfinder,
  units: EntityId[],
  goal: Vec2,
): number {
  const movers = units
    .filter((id) => world.ecs.has(id, "mobility") && world.ecs.has(id, "transform"))
    .sort((a, b) => a - b);
  if (movers.length === 0) return 0;

  const goalTile = worldToTile(goal);
  const offsets = spiralOffsets(movers.length);
  const taken = new Set<number>();
  let assigned = 0;

  for (let i = 0; i < movers.length; i++) {
    const id = movers[i];
    const mob = world.ecs.get(id, "mobility")!;
    const tf = world.ecs.get(id, "transform")!;
    const domain = mob.domain as Domain;

    // Find the nearest unused, passable tile to the ideal offset slot.
    const dest = pickDestTile(world, goalTile, offsets[i], domain, taken);
    taken.add(dest.ty * 100000 + dest.tx);
    setMoveGoal(world, id, dest);

    const fromTile = worldToTile(tf.pos);
    const path = pathfinder.find(fromTile, dest, domain);
    if (path && path.length > 0) {
      mob.path = path;
      assigned++;
    } else {
      // Unreachable: head straight toward the tile center as a fallback.
      mob.path = [tileToWorld(dest)];
      assigned++;
    }
  }
  return assigned;
}

/** Choose a passable, unused tile closest to `goalTile + offset`. */
function pickDestTile(
  world: World,
  goalTile: TileCoord,
  offset: TileCoord,
  domain: Domain,
  taken: Set<number>,
): TileCoord {
  const ideal: TileCoord = { tx: goalTile.tx + offset.tx, ty: goalTile.ty + offset.ty };
  const key = (t: TileCoord) => t.ty * 100000 + t.tx;
  if (world.map.passable(ideal.tx, ideal.ty, domain) && !taken.has(key(ideal))) {
    return ideal;
  }
  // Expand outward from the ideal tile until a free, passable tile is found.
  for (let r = 1; r <= 8; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const t: TileCoord = { tx: ideal.tx + dx, ty: ideal.ty + dy };
        if (world.map.passable(t.tx, t.ty, domain) && !taken.has(key(t))) {
          return t;
        }
      }
    }
  }
  return ideal;
}

/** Gather moving neighbours near `self` for separation steering. */
function neighborsNear(
  world: World,
  self: EntityId,
  pos: Vec2,
  range: number,
): Neighbor[] {
  const out: Neighbor[] = [];
  for (const id of world.ecs.query("transform", "mobility")) {
    if (id === self) continue;
    const tf = world.ecs.get(id, "transform")!;
    if (dist(pos, tf.pos) > range) continue;
    const sel = world.ecs.get(id, "selectable");
    out.push({ pos: tf.pos, radius: sel?.radius ?? TILE_SIZE * 0.4 });
  }
  return out;
}

/**
 * Advance all movers one fixed step. `pathfinder` is used to re-path units that
 * get stuck. Units without a `mobility.path` are left in place.
 */
export function stepMovement(world: World, pathfinder: Pathfinder): void {
  const states = stateMap(world);
  const movers = world.ecs.query("transform", "mobility");

  for (const id of movers) {
    const mob = world.ecs.get(id, "mobility")!;
    const tf = world.ecs.get(id, "transform")!;
    const path = mob.path;
    if (!path || path.length === 0) {
      // Reset stuck tracking for idle units so a later move starts fresh.
      const idle = states.get(id);
      if (idle) idle.stuckTicks = 0;
      continue;
    }

    let st = states.get(id);
    if (!st) {
      st = { lastPos: { x: tf.pos.x, y: tf.pos.y }, stuckTicks: 0 };
      states.set(id, st);
    }

    // Pop reached waypoints (may clear several when overshooting a tight corner).
    while (path.length > 0 && dist(tf.pos, path[0]) <= ARRIVE_EPSILON) {
      path.shift();
    }
    if (path.length === 0) {
      mob.path = undefined;
      continue;
    }

    const target = path[0];
    const sel = world.ecs.get(id, "selectable");
    const selfRadius = sel?.radius ?? TILE_SIZE * 0.4;
    const desired = sub(target, tf.pos);
    const neighbors = neighborsNear(world, id, tf.pos, TILE_SIZE * 2);
    const dir = steer(tf.pos, selfRadius, desired, neighbors);

    const stepLen = mob.speed; // pixels per tick; data-driven speed value
    const remaining = len(desired);
    const move = Math.min(stepLen, remaining);
    const next = add(tf.pos, scale(dir, move));

    // Only commit the move onto a passable tile so units never clip terrain.
    const nextTile = worldToTile(next);
    if (world.map.passable(nextTile.tx, nextTile.ty, mob.domain as Domain)) {
      const progressed = dist(tf.pos, next);
      if (progressed > PROGRESS_EPSILON) tf.facing = dirTo8(tf.pos, next);
      tf.pos = next;
    }

    // Stuck detection: little progress toward the goal for a while -> re-path.
    const progress = dist(st.lastPos, tf.pos);
    st.lastPos = { x: tf.pos.x, y: tf.pos.y };
    if (progress < PROGRESS_EPSILON) {
      st.stuckTicks++;
      if (st.stuckTicks >= STUCK_TICKS) {
        st.stuckTicks = 0;
        const goal = st.goal ?? worldToTile(path[path.length - 1]);
        const fresh = pathfinder.find(worldToTile(tf.pos), goal, mob.domain as Domain);
        if (fresh && fresh.length > 0) {
          mob.path = fresh;
        } else if (chebyshev(worldToTile(tf.pos), goal) <= 1) {
          // Close enough and boxed in: accept arrival rather than jitter forever.
          mob.path = undefined;
        }
      }
    } else {
      st.stuckTicks = 0;
    }
  }
}
