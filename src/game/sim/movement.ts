import { TILE_SIZE, type EntityId, type TileCoord, type Vec2 } from "../../engine/types";
import { add, dist, len, normalize, scale, sub } from "../../engine/math/vec";
import { tileToWorld, worldToTile, dirTo8, chebyshev, tileEquals, NEIGHBORS8 } from "../../engine/math/grid";
import { steer, type Neighbor } from "../../engine/pathfinding/avoidance";
import { findPath } from "../../engine/pathfinding/astar";
import type { Pathfinder } from "../../engine/pathfinding";
import type { Domain } from "../../engine/map/terrain";
import type { World } from "./world";

/**
 * Movement system: advances every entity that has a `mobility.path` along its
 * waypoints each tick, applying boids-lite avoidance so crowds don't stack.
 *
 * - Path following: head toward the current waypoint; pop it on arrival.
 * - Avoidance: blend in separation from nearby units (from the engine's
 *   `steer`) so groups don't overlap while travelling. STATIONARY (path-less)
 *   neighbours are treated as firm so a mover routes around a parked unit
 *   instead of stalling against it.
 * - Yield / step-aside: a stationary friendly unit parked on an active mover's
 *   next tile is nudged to a free adjacent tile so it clears the lane (RA2
 *   style) instead of permanently walling off the passer.
 * - Arrival: when the final waypoint is reached the path is cleared.
 * - Blocked recovery: if a unit makes no progress for a while it escalates
 *   through a deterministic RA-style unstick: a short wait, then a sidestep to
 *   a free adjacent tile, then a dynamic-obstacle-aware re-path that treats the
 *   tiles occupied by other units as temporarily impassable.
 * - Formation: {@link assignFormation} spreads a group's goal over distinct
 *   tiles around the target so the selection settles without permanent overlap.
 *
 * Deterministic: iterates entities in ascending id order. Any randomness used
 * to break deadlocks comes from `world.rng` (never `Math.random`), so the same
 * seed + commands always yield identical results.
 */

/** Pixels within which a waypoint counts as reached. */
const ARRIVE_EPSILON = TILE_SIZE * 0.35;
/** Ticks of near-zero progress before a unit begins recovery. */
const STUCK_TICKS = 30;
/** Minimum per-tick progress (pixels) that counts as "moving". */
const PROGRESS_EPSILON = 0.15;
/** Separation query radius (pixels). */
const NEIGHBOR_RANGE = TILE_SIZE * 2;
/** Magnitude of the deterministic tie-break nudge for coincident units. */
const BIAS_MAGNITUDE = 0.5;
/** Ticks a unit waits (holding position) in the first recovery phase. */
const WAIT_PHASE_TICKS = 12;

/** Recovery phases, escalating a stuck unit toward a resolution. */
const enum Recovery {
  /** Normal travel; not stuck. */
  None = 0,
  /** Brief hold to let a transient crowd disperse before acting. */
  Wait = 1,
  /** Sidestep to a free adjacent tile to break a jam. */
  Sidestep = 2,
  /** Full dynamic-obstacle-aware re-path around occupied tiles. */
  Repath = 3,
}

/** Per-entity movement bookkeeping that is not part of the saved ECS state. */
interface MoveState {
  lastPos: Vec2;
  stuckTicks: number;
  /** Final goal tile, retained so we can re-path when blocked. */
  goal?: TileCoord;
  /** Remaining ticks to hold position during the wait recovery phase. */
  waitTicks: number;
  /** Which recovery strategy to try next (escalates as it keeps failing). */
  recovery: Recovery;
  /**
   * Best (smallest) distance-to-current-waypoint seen recently. Stuck detection
   * tracks progress toward the waypoint rather than raw displacement, so a unit
   * that merely oscillates in place against a blocker is still recognised as
   * stuck. `-1` means "not yet sampled".
   */
  bestDist: number;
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
 * Serializable view of per-entity movement bookkeeping (stuck tracking, goal,
 * and recovery scratch). Round-tripped by save/load so a saved match resumes
 * with identical re-path behaviour. Ascending id keeps it deterministic.
 */
export interface MoveStateEntry {
  id: EntityId;
  lastPos: Vec2;
  stuckTicks: number;
  goal?: TileCoord;
  waitTicks: number;
  recovery: number;
  bestDist: number;
}

export function snapshotMoveState(world: World): MoveStateEntry[] {
  const out: MoveStateEntry[] = [];
  for (const [id, s] of stateMap(world)) {
    out.push({
      id,
      lastPos: { x: s.lastPos.x, y: s.lastPos.y },
      stuckTicks: s.stuckTicks,
      goal: s.goal ? { tx: s.goal.tx, ty: s.goal.ty } : undefined,
      waitTicks: s.waitTicks,
      recovery: s.recovery,
      bestDist: s.bestDist,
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
      waitTicks: e.waitTicks ?? 0,
      recovery: (e.recovery ?? Recovery.None) as Recovery,
      bestDist: e.bestDist ?? -1,
    });
  }
}

function freshState(pos: Vec2, goal?: TileCoord): MoveState {
  return {
    lastPos: { x: pos.x, y: pos.y },
    stuckTicks: 0,
    goal,
    waitTicks: 0,
    recovery: Recovery.None,
    bestDist: -1,
  };
}

/** Record the goal tile for an entity so a blocked re-path can aim correctly. */
export function setMoveGoal(world: World, id: EntityId, goal: TileCoord): void {
  const m = stateMap(world);
  const s = m.get(id);
  if (s) s.goal = goal;
  else m.set(id, freshState({ x: 0, y: 0 }, goal));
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

/** True when an entity is currently travelling (has an active path). */
function isMoving(world: World, id: EntityId): boolean {
  const mob = world.ecs.get(id, "mobility");
  return !!mob && !!mob.path && mob.path.length > 0;
}

/**
 * Gather neighbours near `self` for separation steering. Includes ALL nearby
 * mobile units (moving and stationary); a stationary neighbour is flagged
 * `firm` so the mover gives it a wider berth and routes around it rather than
 * stalling against its tile. Iterated in ascending id order for determinism.
 */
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
    out.push({
      pos: tf.pos,
      radius: sel?.radius ?? TILE_SIZE * 0.4,
      firm: !isMoving(world, id),
    });
  }
  return out;
}

/**
 * Build the set of tiles currently occupied by units OTHER than `self`, keyed
 * by {@link tileKeyNum}. Used so a recovery re-path can treat crowded tiles as
 * temporarily impassable and route around the jam.
 */
function occupiedTiles(world: World, self: EntityId): Set<number> {
  const out = new Set<number>();
  for (const id of world.ecs.query("transform", "mobility")) {
    if (id === self) continue;
    const tf = world.ecs.get(id, "transform")!;
    const t = worldToTile(tf.pos);
    out.add(tileKeyNum(t.tx, t.ty));
  }
  return out;
}

function tileKeyNum(tx: number, ty: number): number {
  return ty * 100000 + tx;
}

/**
 * A deterministic bias vector for `steer`. When a near-coincident neighbour is
 * detected the mover needs a side to pass on; we derive a perpendicular nudge
 * whose direction is chosen via `world.rng` so it is reproducible yet breaks
 * the symmetry that would otherwise leave two stacked units frozen.
 */
function tieBreakBias(world: World, desired: Vec2): Vec2 {
  const base = len(desired) > 1e-6 ? normalize(desired) : { x: 1, y: 0 };
  // Perpendicular to the travel direction, flipped by a coin from the rng.
  const sign = world.rng.next() < 0.5 ? 1 : -1;
  const perp = { x: -base.y * sign, y: base.x * sign };
  return scale(perp, BIAS_MAGNITUDE);
}

/** True when any OTHER unit currently occupies tile `t`. */
function tileOccupiedByOther(world: World, self: EntityId, t: TileCoord): boolean {
  for (const id of world.ecs.query("transform", "mobility")) {
    if (id === self) continue;
    const tf = world.ecs.get(id, "transform")!;
    if (tileEquals(worldToTile(tf.pos), t)) return true;
  }
  return false;
}

/**
 * RA-style yield: if a stationary same-owner unit is parked on `mover`'s next
 * tile, nudge that blocker toward a free, unoccupied adjacent tile so it clears
 * the lane. Only idle units (no path) are nudged, and only onto a passable,
 * unoccupied tile, so this cannot cascade. Tie-break ordering is stable
 * (NEIGHBORS8 order) with `world.rng` picking among equally-good candidates.
 */
function tryYieldBlocker(
  world: World,
  pathfinder: Pathfinder,
  mover: EntityId,
  nextTile: TileCoord,
): void {
  const moverOwner = world.ecs.get(mover, "owner")?.playerId;
  for (const id of world.ecs.query("transform", "mobility")) {
    if (id === mover) continue;
    if (isMoving(world, id)) continue; // only nudge idle units
    const owner = world.ecs.get(id, "owner")?.playerId;
    if (owner !== moverOwner) continue; // same owner only
    const tf = world.ecs.get(id, "transform")!;
    const blockerTile = worldToTile(tf.pos);
    if (!tileEquals(blockerTile, nextTile)) continue;

    // Blocker sits on the lane. Find a free adjacent tile to step onto.
    const mob = world.ecs.get(id, "mobility")!;
    const domain = mob.domain as Domain;
    const candidates: TileCoord[] = [];
    for (const [dx, dy] of NEIGHBORS8) {
      const t: TileCoord = { tx: blockerTile.tx + dx, ty: blockerTile.ty + dy };
      if (tileEquals(t, nextTile)) continue; // don't step back onto the lane here
      if (!world.map.passable(t.tx, t.ty, domain)) continue;
      if (tileOccupiedByOther(world, id, t)) continue;
      candidates.push(t);
    }
    if (candidates.length === 0) return;
    // Prefer a tile that moves off the mover's line of approach; tie-break by rng.
    const pick = world.rng.pick(candidates) ?? candidates[0];
    const path = pathfinder.find(blockerTile, pick, domain);
    mob.path = path && path.length > 0 ? path : [tileToWorld(pick)];
    const s = stateMap(world).get(id) ?? freshState(tf.pos);
    s.goal = pick;
    s.stuckTicks = 0;
    s.recovery = Recovery.None;
    s.waitTicks = 0;
    stateMap(world).set(id, s);
    return; // nudge at most one blocker per mover per tick
  }
}

/**
 * Dynamic-obstacle-aware re-path: ask A* for a route to `goal` that treats the
 * tiles in `blocked` as temporarily impassable (in addition to terrain). The
 * unit's own tile and the goal tile are always allowed so the search can start
 * and finish. Composes a predicate over the existing `findPath`; the frozen
 * Pathfinder interface is untouched.
 */
function dynamicRepath(
  world: World,
  from: TileCoord,
  goal: TileCoord,
  domain: Domain,
  blocked: Set<number>,
): Vec2[] | null {
  const passable = (tx: number, ty: number): boolean => {
    if (!world.map.passable(tx, ty, domain)) return false;
    if (tx === from.tx && ty === from.ty) return true;
    if (tx === goal.tx && ty === goal.ty) return true;
    return !blocked.has(tileKeyNum(tx, ty));
  };
  return findPath(from, goal, passable);
}

/** Pick a free, unoccupied, passable adjacent tile to sidestep onto. */
function pickSidestep(
  world: World,
  self: EntityId,
  from: TileCoord,
  domain: Domain,
): TileCoord | undefined {
  const candidates: TileCoord[] = [];
  for (const [dx, dy] of NEIGHBORS8) {
    const t: TileCoord = { tx: from.tx + dx, ty: from.ty + dy };
    if (!world.map.passable(t.tx, t.ty, domain)) continue;
    if (tileOccupiedByOther(world, self, t)) continue;
    candidates.push(t);
  }
  if (candidates.length === 0) return undefined;
  return world.rng.pick(candidates) ?? candidates[0];
}

/**
 * Try to advance from `pos` by `move` pixels along `dir`, keeping the unit on
 * passable tiles. Returns the committed position, or `undefined` when no move
 * (full, x-only or y-only) is possible. Trying the axes independently lets a
 * unit slide along a wall instead of freezing when the diagonal is blocked.
 */
function moveWithSlide(
  world: World,
  pos: Vec2,
  dir: Vec2,
  move: number,
  domain: Domain,
): Vec2 | undefined {
  const full = add(pos, scale(dir, move));
  const fullTile = worldToTile(full);
  if (world.map.passable(fullTile.tx, fullTile.ty, domain)) return full;

  // Diagonal blocked: slide along whichever single axis stays passable.
  const xOnly = { x: pos.x + dir.x * move, y: pos.y };
  const yOnly = { x: pos.x, y: pos.y + dir.y * move };
  const xTile = worldToTile(xOnly);
  const yTile = worldToTile(yOnly);
  const xOk = Math.abs(dir.x) > 1e-6 && world.map.passable(xTile.tx, xTile.ty, domain);
  const yOk = Math.abs(dir.y) > 1e-6 && world.map.passable(yTile.tx, yTile.ty, domain);
  if (xOk && yOk) {
    // Prefer the axis with the larger intended component for smoother motion.
    return Math.abs(dir.x) >= Math.abs(dir.y) ? xOnly : yOnly;
  }
  if (xOk) return xOnly;
  if (yOk) return yOnly;
  return undefined;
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
      if (idle) {
        idle.stuckTicks = 0;
        idle.waitTicks = 0;
        idle.recovery = Recovery.None;
      }
      continue;
    }

    let st = states.get(id);
    if (!st) {
      st = freshState(tf.pos);
      states.set(id, st);
    }

    // Holding position during the wait recovery phase: count down and skip.
    if (st.waitTicks > 0) {
      st.waitTicks--;
      st.lastPos = { x: tf.pos.x, y: tf.pos.y };
      continue;
    }

    // Pop reached waypoints (may clear several when overshooting a tight corner).
    let popped = false;
    while (path.length > 0 && dist(tf.pos, path[0]) <= ARRIVE_EPSILON) {
      path.shift();
      popped = true;
    }
    // A new current waypoint: genuine progress, so re-baseline tracking and
    // de-escalate any in-flight recovery back to normal travel.
    if (popped) {
      st.bestDist = -1;
      st.recovery = Recovery.None;
    }
    if (path.length === 0) {
      mob.path = undefined;
      continue;
    }

    const target = path[0];
    const sel = world.ecs.get(id, "selectable");
    const selfRadius = sel?.radius ?? TILE_SIZE * 0.4;
    const desired = sub(target, tf.pos);
    const neighbors = neighborsNear(world, id, tf.pos, NEIGHBOR_RANGE);

    // A deterministic tie-break nudge if a neighbour is near-coincident; this
    // keeps the engine steer() free of RNG while still breaking symmetry.
    const coincident = neighbors.some((n) => dist(tf.pos, n.pos) <= 1e-3);
    const bias = coincident ? tieBreakBias(world, desired) : { x: 0, y: 0 };
    const dir = steer(tf.pos, selfRadius, desired, neighbors, [], undefined, bias);

    const stepLen = mob.speed; // pixels per tick; data-driven speed value
    const remaining = len(desired);
    const move = Math.min(stepLen, remaining);
    const domain = mob.domain as Domain;

    // Commit the move only onto passable tiles so units never clip terrain. If
    // the diagonal destination is blocked, slide along the wall by trying each
    // axis independently; this stops a unit from freezing when its blended
    // steering aims into a corner (e.g. a parked neighbour pushing it into a
    // wall) while a valid tangential move still exists.
    const committed = moveWithSlide(world, tf.pos, dir, move, domain);
    if (committed) {
      const progressed = dist(tf.pos, committed);
      if (progressed > PROGRESS_EPSILON) tf.facing = dirTo8(tf.pos, committed);
      tf.pos = committed;
    }

    // Stuck detection: measure progress toward the current waypoint rather than
    // raw displacement, so a unit that merely jitters in place against a firm
    // blocker (moving >0 px/tick but getting no closer) is still flagged stuck.
    st.lastPos = { x: tf.pos.x, y: tf.pos.y };
    const goalDist = dist(tf.pos, path[0]);
    if (st.bestDist < 0 || goalDist < st.bestDist - PROGRESS_EPSILON) {
      // Closed distance to the waypoint: reset the stuck counter. Recovery phase
      // is NOT reset here (only on a popped waypoint) so a unit that merely
      // inches forward against a blocker still escalates through the phases.
      st.bestDist = goalDist;
      st.stuckTicks = 0;
    } else {
      st.stuckTicks++;
      if (st.stuckTicks >= STUCK_TICKS) {
        st.stuckTicks = 0;
        st.bestDist = goalDist; // re-baseline so the next cycle is measured fresh
        recover(world, pathfinder, id, st);
      }
    }
  }
}

/**
 * Escalating recovery for a unit that has made no progress. Tries, in order: a
 * short wait (let a transient crowd disperse), a sidestep onto a free adjacent
 * tile, then a dynamic-obstacle-aware re-path around the tiles other units
 * currently occupy. Falls back to accepting arrival when boxed in next to the
 * goal. All randomness goes through `world.rng`.
 */
function recover(
  world: World,
  pathfinder: Pathfinder,
  id: EntityId,
  st: MoveState,
): void {
  const mob = world.ecs.get(id, "mobility")!;
  const tf = world.ecs.get(id, "transform")!;
  const path = mob.path;
  if (!path || path.length === 0) return;
  const domain = mob.domain as Domain;
  const fromTile = worldToTile(tf.pos);
  const goal = st.goal ?? worldToTile(path[path.length - 1]);

  // Close enough and boxed in: accept arrival rather than jitter forever.
  if (chebyshev(fromTile, goal) <= 1) {
    mob.path = undefined;
    st.recovery = Recovery.None;
    st.waitTicks = 0;
    return;
  }

  // First, try to nudge a stationary friendly unit off our next tile.
  tryYieldBlocker(world, pathfinder, id, worldToTile(path[0]));

  // Any recovery action changes the situation; re-baseline progress tracking so
  // the next STUCK_TICKS window is measured against the post-recovery state.
  st.bestDist = -1;

  // Escalate to the next recovery strategy.
  const phase = st.recovery === Recovery.None ? Recovery.Wait : st.recovery;
  if (phase === Recovery.Wait) {
    st.waitTicks = WAIT_PHASE_TICKS;
    st.recovery = Recovery.Sidestep;
    return;
  }

  if (phase === Recovery.Sidestep) {
    st.recovery = Recovery.Repath;
    const side = pickSidestep(world, id, fromTile, domain);
    if (side) {
      // Prepend the sidestep, then continue toward the goal from there.
      const onward = pathfinder.find(side, goal, domain);
      if (onward && onward.length > 0) {
        mob.path = [tileToWorld(side), ...onward];
      } else {
        const toSide = pathfinder.find(fromTile, side, domain);
        mob.path = toSide && toSide.length > 0 ? toSide : [tileToWorld(side)];
      }
      return;
    }
    // No room to sidestep: fall straight through to a dynamic re-path below.
  }

  // Recovery.Repath (or a sidestep with no room): route around occupied tiles.
  const blocked = occupiedTiles(world, id);
  const fresh = dynamicRepath(world, fromTile, goal, domain, blocked);
  if (fresh && fresh.length > 0) {
    mob.path = fresh;
  } else {
    // Dynamic route failed; try terrain-only once more, else sit tight and
    // re-evaluate next cycle (crowd should disperse).
    const terrainOnly = pathfinder.find(fromTile, goal, domain);
    if (terrainOnly && terrainOnly.length > 0) mob.path = terrainOnly;
  }
  st.recovery = Recovery.None; // cycle restarts from Wait if still stuck
}
