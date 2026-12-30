import {
  TILE_SIZE,
  type EntityId,
  type TileCoord,
} from "../../engine/types";
import { FIXED_STEP_MS } from "../../engine/types";
import type { ProductionItem } from "../../engine/ecs";
import { tileToWorld } from "../../engine/math/grid";
import type { Domain } from "../../engine/map/terrain";
import {
  getBuilding,
  getDef,
  getUnit,
  type BuildingDef,
  type UnitDef,
} from "../data";
import type { World } from "./world";
import { canAfford, spendCredits, grantCredits, brownoutFactor } from "./economy";
import { setMoveGoal } from "./movement";

/**
 * Production: per-building queues that turn credits into units and buildings,
 * and building-placement validation.
 *
 * Non-destructive queue (UX item 2): each `ProductionItem` tracks its own
 * accumulated `spentMs`. Only the head item advances; queuing more items never
 * resets the head's progress. Credits are charged incrementally over the build
 * time (classic drip): each tick charges the slice of cost proportional to the
 * build-time slice completed that tick. If the player can't afford the slice the
 * item HOLDS (no progress, no charge) rather than being dropped. Cancelling an
 * item refunds exactly the credits charged so far (cost * spentMs / buildTime).
 *
 * Brownout slows the drip: the per-tick build progress is scaled by the owner's
 * power factor, so an under-powered base builds slower (see economy.ts).
 *
 * Placement validation ({@link canPlaceBuilding}) checks the footprint fits on
 * buildable terrain and sits within the build radius of a Construction Yard.
 */

/** Tiles from a Construction Yard within which new buildings may be placed. */
export const BUILD_RADIUS_TILES = 12;

/** Fraction of a cancelled/sold item's spent cost returned to the player. */
export const CANCEL_REFUND = 1;

/**
 * Per-building rally points (UX item 3). A rally point steers each unit a
 * factory produces toward a chosen world location instead of leaving it to
 * clump at the exit. Stored off-ECS keyed by world so it stays deterministic
 * and needs no new component. Cleared when a building dies via {@link clearRally}
 * or by setting an undefined point.
 */
const RALLY_POINTS = new WeakMap<World, Map<EntityId, import("../../engine/types").Vec2>>();

function rallyMap(world: World): Map<EntityId, import("../../engine/types").Vec2> {
  let m = RALLY_POINTS.get(world);
  if (!m) {
    m = new Map();
    RALLY_POINTS.set(world, m);
  }
  return m;
}

/** Set (or clear, with `undefined`) a building's rally point. */
export function setRallyPoint(
  world: World,
  building: EntityId,
  to: import("../../engine/types").Vec2 | undefined,
): void {
  const m = rallyMap(world);
  if (to) m.set(building, { x: to.x, y: to.y });
  else m.delete(building);
}

/** Read a building's rally point, if any. */
export function rallyPoint(
  world: World,
  building: EntityId,
): import("../../engine/types").Vec2 | undefined {
  return rallyMap(world).get(building);
}

/** Drop a building's rally point (call when the building is destroyed). */
export function clearRally(world: World, building: EntityId): void {
  rallyMap(world).delete(building);
}

/** Serializable rally point for save/load (building id + world point). */
export interface RallyEntry {
  building: EntityId;
  to: import("../../engine/types").Vec2;
}

/** Snapshot all rally points (ascending building id for determinism). */
export function snapshotRallyPoints(world: World): RallyEntry[] {
  const out: RallyEntry[] = [];
  for (const [building, to] of rallyMap(world)) {
    out.push({ building, to: { x: to.x, y: to.y } });
  }
  return out.sort((a, b) => a.building - b.building);
}

/** Replace all rally points from a snapshot. */
export function restoreRallyPoints(world: World, entries: RallyEntry[]): void {
  const m = rallyMap(world);
  m.clear();
  for (const e of entries) m.set(e.building, { x: e.to.x, y: e.to.y });
}

/** Credits charged so far for an in-progress item. */
export function chargedFor(def: UnitDef | BuildingDef, item: ProductionItem): number {
  if (def.buildTimeMs <= 0) return def.cost;
  const frac = Math.min(1, item.spentMs / def.buildTimeMs);
  return def.cost * frac;
}

/** Queue a new production item onto a building. Returns the new queue length, or -1 on error. */
export function queueProduction(world: World, building: EntityId, defId: string): number {
  const prod = world.ecs.get(building, "production");
  if (!prod) return -1;
  const def = getDef(defId);
  if (!def) return -1;
  prod.queue.push({ defId, spentMs: 0 });
  // progressMs mirrors the head item's spentMs for renderer/HUD convenience.
  if (prod.queue.length === 1) prod.progressMs = 0;
  return prod.queue.length;
}

/**
 * Cancel the queue item at `index`, refunding the credits charged so far. The
 * head item (index 0) keeps the remaining items' progress intact.
 */
export function cancelProduction(world: World, building: EntityId, index: number): boolean {
  const prod = world.ecs.get(building, "production");
  if (!prod || index < 0 || index >= prod.queue.length) return false;
  const owner = world.ecs.get(building, "owner");
  const item = prod.queue[index];
  const def = getDef(item.defId);
  if (def && owner) {
    const refund = chargedFor(def, item) * CANCEL_REFUND;
    if (refund > 0) grantCredits(world, owner.playerId, refund);
  }
  prod.queue.splice(index, 1);
  if (index === 0) prod.progressMs = prod.queue.length > 0 ? prod.queue[0].spentMs : 0;
  return true;
}

// ---------------------------------------------------------------------------
// Building construction queue (RA-style: queue -> drip -> Ready -> place)
// ---------------------------------------------------------------------------

/** The player's first live Construction Yard entity, or 0 if none. */
export function playerYard(world: World, playerId: number): EntityId {
  for (const e of world.ecs.query("buildingKind", "owner", "production")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId === "yard") return e;
  }
  return 0;
}

/**
 * State of the building currently in a player's construction queue, read by the
 * HUD to drive the icon (idle / building with progress / Ready to place).
 */
export interface BuildStatus {
  /** defId being built or ready, or undefined when the queue is idle. */
  defId?: string;
  /** Build progress 0..1 (1 when Ready). */
  progress: number;
  /**
   * True once the drip is done. With auto-placement a finished building lands
   * immediately and leaves the queue, so this is only ever observed as `true`
   * while the building is PARKED waiting for space to free up near the base.
   */
  ready: boolean;
}

/** Read the building-construction status for a player (reads their yard queue). */
export function buildStatus(world: World, playerId: number): BuildStatus {
  const yard = playerYard(world, playerId);
  if (yard === 0) return { progress: 0, ready: false };
  const prod = world.ecs.get(yard, "production");
  const item = prod?.queue[0];
  if (!item) return { progress: 0, ready: false };
  const def = getBuilding(item.defId);
  if (!def) return { progress: 0, ready: false };
  const progress = def.buildTimeMs > 0 ? Math.min(1, item.spentMs / def.buildTimeMs) : 1;
  return { defId: item.defId, progress, ready: Boolean(item.ready) };
}

/**
 * Queue a building for construction on the player's yard. Buildings build
 * serially: rejected (returns false) if a building is already in progress or
 * Ready, if the def is not a building, the player has no yard, or prereqs are
 * unmet. The drip charge and Ready transition happen in {@link stepProduction}.
 */
export function queueBuilding(world: World, playerId: number, defId: string): boolean {
  const def = getBuilding(defId);
  if (!def) return false;
  if (!prereqsMet(world, playerId, defId)) return false;
  const yard = playerYard(world, playerId);
  if (yard === 0) return false;
  const prod = world.ecs.get(yard, "production")!;
  // Serial building queue: only one building item at a time.
  if (prod.queue.length > 0) return false;
  prod.queue.push({ defId, spentMs: 0 });
  prod.progressMs = 0;
  return true;
}

/**
 * Place a building the player has already built (drip-charged) and that is in
 * the Ready state. Validates the placement is legal, spawns the building WITHOUT
 * charging again (the cost was paid over the build time), and clears the Ready
 * item from the yard queue. Returns the new entity id, or 0 on rejection.
 */
export function placeReadyBuilding(
  world: World,
  playerId: number,
  defId: string,
  at: TileCoord,
): EntityId {
  const yard = playerYard(world, playerId);
  if (yard === 0) return 0;
  const prod = world.ecs.get(yard, "production")!;
  const item = prod.queue[0];
  if (!item || !item.ready || item.defId !== defId) return 0;
  if (!canPlaceBuilding(world, playerId, defId, at)) return 0;
  const placed = placeBuilding(world, playerId, defId, at);
  if (placed === 0) return 0;
  // Remove the Ready item now that it has landed; the queue frees up for the
  // next building.
  prod.queue.shift();
  prod.progressMs = prod.queue.length > 0 ? prod.queue[0].spentMs : 0;
  return placed;
}

/**
 * Validate a building placement for `playerId` at tile `at`.
 *
 * Rules:
 *   1. the whole footprint is in bounds and on land-buildable terrain
 *      (not water/rock/resource tiles);
 *   2. no footprint tile overlaps an existing building's footprint;
 *   3. at least one footprint tile is within {@link BUILD_RADIUS_TILES} of a
 *      Construction Yard the player owns (adjacency to the base).
 */
export function canPlaceBuilding(world: World, playerId: number, defId: string, at: TileCoord): boolean {
  const def = getBuilding(defId);
  if (!def) return false;
  const { w, h } = def.footprint;

  // 1. terrain buildable across the footprint.
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const tx = at.tx + dx;
      const ty = at.ty + dy;
      const kind = world.map.terrainAt(tx, ty);
      if (kind === "land" || kind === "road") continue;
      return false; // water / rock / ore / gem are not buildable ground
    }
  }

  // 2. no overlap with an existing building footprint.
  const occupied = occupiedTiles(world);
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      if (occupied.has(tileKey(at.tx + dx, at.ty + dy))) return false;
    }
  }

  // 3. within build radius of one of the player's yards.
  const yards = yardTiles(world, playerId);
  if (yards.length === 0) return false;
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const tx = at.tx + dx;
      const ty = at.ty + dy;
      for (const y of yards) {
        if (Math.max(Math.abs(tx - y.tx), Math.abs(ty - y.ty)) <= BUILD_RADIUS_TILES) {
          return true;
        }
      }
    }
  }
  return false;
}

/** True if `playerId` owns at least one live building with `defId`. */
export function playerOwnsBuilding(world: World, playerId: number, defId: string): boolean {
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId === defId) return true;
  }
  return false;
}

/** True if `playerId` owns every prerequisite building for `defId`. */
export function prereqsMet(world: World, playerId: number, defId: string): boolean {
  const def = getBuilding(defId);
  if (!def) return false;
  return def.prereq.every((p) => playerOwnsBuilding(world, playerId, p));
}

/**
 * Search tiles around the player's yard(s) for the first legal placement of
 * `defId`, mirroring the classic "auto-place near base" behaviour the HUD uses.
 * Returns the chosen origin tile or `undefined` if no legal tile exists within
 * the build radius. Deterministic: scans rings outward from each yard center.
 */
export function findPlacementTile(
  world: World,
  playerId: number,
  defId: string,
): TileCoord | undefined {
  const yards = yardTiles(world, playerId);
  if (yards.length === 0) return undefined;
  // Dedupe yard centers so multiple yards do not re-scan the same rings.
  const centers = new Map<number, TileCoord>();
  for (const y of yards) centers.set(tileKey(y.tx, y.ty), y);
  for (let r = 0; r <= BUILD_RADIUS_TILES; r++) {
    for (const c of centers.values()) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          // Only visit the ring at radius r (skip the already-scanned interior).
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const at = { tx: c.tx + dx, ty: c.ty + dy };
          if (canPlaceBuilding(world, playerId, defId, at)) return at;
        }
      }
    }
  }
  return undefined;
}

/**
 * Why a building cannot be built right now (or `null` when it can). This is the
 * SINGLE source of truth shared by the HUD (to gray out buttons + explain why)
 * and the sim command (to reject illegal placement), so the two never disagree.
 */
export type BuildBlock =
  | "unknown"
  | "noYard"
  | "prereq"
  | "funds"
  | "busy"
  | "noSpace";

export interface Buildability {
  ok: boolean;
  /** Set when `ok` is false. */
  reason?: BuildBlock;
  /** Short, player-facing explanation when blocked. */
  message?: string;
  /** Unmet prerequisite building names, for a precise prereq message. */
  missing?: string[];
}

/**
 * Evaluate whether `playerId` can START BUILDING `defId` right now (i.e. queue
 * it on the yard), returning the first blocking reason with a player-facing
 * message. Checks, in order: definition exists, the player owns a Construction
 * Yard, prerequisites are met, no other building already occupies the serial
 * construction queue, and the cost is affordable.
 *
 * Space is NOT checked here: a building is queued and drip-charged first, then
 * auto-lands near the base on completion, so legal space is resolved at landing
 * time ({@link findPlacementTile}) rather than at queue time.
 *
 * NOTE: when `defId` is the building currently in the queue (in progress or
 * parked waiting for space) this returns `ok: true` so the HUD keeps that icon
 * live and a click is a no-op rather than queuing a duplicate.
 */
export function buildability(world: World, playerId: number, defId: string): Buildability {
  const def = getBuilding(defId);
  if (!def) return { ok: false, reason: "unknown", message: "Unavailable" };

  if (!playerOwnsBuilding(world, playerId, "yard")) {
    return { ok: false, reason: "noYard", message: "Needs a Construction Yard" };
  }

  const missingIds = def.prereq.filter((p) => !playerOwnsBuilding(world, playerId, p));
  if (missingIds.length > 0) {
    const names = missingIds.map((p) => getBuilding(p)?.name ?? p);
    return {
      ok: false,
      reason: "prereq",
      message: `Requires ${names.join(", ")}`,
      missing: names,
    };
  }

  // The building already in (or Ready in) the serial construction queue stays
  // live; everything else greys out while it is occupied.
  const status = buildStatus(world, playerId);
  if (status.defId !== undefined) {
    if (status.defId === defId) return { ok: true };
    return { ok: false, reason: "busy", message: "Construction in progress" };
  }

  const player = world.players[playerId];
  if (!player || player.credits < def.cost) {
    return { ok: false, reason: "funds", message: "Insufficient funds" };
  }

  return { ok: true };
}

/**
 * Map a unit role to the {@link ProducibleKind} a factory must list in its
 * `produces` array to build it. Mirrors the host's `findFactoryFor` so the HUD
 * (greying + progress) and the command path agree on what counts as a factory.
 */
const ROLE_TO_KIND: Record<string, string> = {
  infantry: "infantry",
  vehicle: "vehicle",
  aircraft: "aircraft",
  ship: "ship",
  harvester: "vehicle",
  mcv: "vehicle",
};

/**
 * The player's first live factory able to produce units of `role`: a building
 * with a production queue, owned by the player, whose def `produces` the matching
 * {@link ProducibleKind}. Returns 0 when the player owns no such factory.
 */
export function factoryForRole(world: World, playerId: number, role: string): EntityId {
  const kind = ROLE_TO_KIND[role] ?? "infantry";
  for (const e of world.ecs.query("production", "owner", "buildingKind")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    const def = getBuilding(world.ecs.get(e, "buildingKind")!.defId);
    if (def?.produces?.includes(kind as never)) return e;
  }
  return 0;
}

/**
 * Live production state of a unit for the build palette: whether the player can
 * START producing it right now (`ok` + a player-facing `message` when blocked),
 * and the progress 0..1 of that unit if it currently sits at the HEAD of a
 * factory's queue (undefined when it is not actively producing).
 *
 * This is the unit-side counterpart of {@link buildability} + {@link buildStatus}
 * (which only cover the yard's building queue). Blocking order mirrors the
 * building path: definition exists, a capable factory exists, prerequisites are
 * met, and the cost is affordable.
 */
export interface UnitBuildState {
  ok: boolean;
  reason?: BuildBlock;
  message?: string;
  /** 0..1 progress when this unit is the head item of a factory queue. */
  progress?: number;
}

export function unitBuildState(world: World, playerId: number, defId: string): UnitBuildState {
  const def = getUnit(defId);
  if (!def) return { ok: false, reason: "unknown", message: "Unavailable" };

  const factory = factoryForRole(world, playerId, def.role);

  // Progress of the unit if it is the active (head) item of ITS factory queue.
  let progress: number | undefined;
  if (factory !== 0) {
    const prod = world.ecs.get(factory, "production");
    const head = prod?.queue[0];
    if (head && head.defId === defId) {
      progress = def.buildTimeMs > 0 ? Math.min(1, Math.max(0, head.spentMs / def.buildTimeMs)) : 1;
    }
  }

  if (factory === 0) {
    return { ok: false, reason: "noYard", message: "Needs a production building", progress };
  }

  const missingIds = def.prereq.filter((p) => !playerOwnsBuilding(world, playerId, p));
  if (missingIds.length > 0) {
    const names = missingIds.map((p) => getBuilding(p)?.name ?? p);
    return { ok: false, reason: "prereq", message: `Requires ${names.join(", ")}`, progress };
  }

  const player = world.players[playerId];
  if (!player || player.credits < def.cost) {
    return { ok: false, reason: "funds", message: "Insufficient funds", progress };
  }

  return { ok: true, progress };
}

function tileKey(tx: number, ty: number): number {
  return ty * 100000 + tx;
}

/** Set of tile keys occupied by existing building footprints. */
function occupiedTiles(world: World): Set<number> {
  const set = new Set<number>();
  for (const e of world.ecs.query("buildingKind", "transform", "footprint")) {
    const tf = world.ecs.get(e, "transform")!;
    const fp = world.ecs.get(e, "footprint")!;
    const origin = world.map.worldToTile(tf.pos);
    for (let dy = 0; dy < fp.h; dy++) {
      for (let dx = 0; dx < fp.w; dx++) {
        set.add(tileKey(origin.tx + dx, origin.ty + dy));
      }
    }
  }
  return set;
}

/** Yard footprint tiles for a player, used for build-radius checks. */
function yardTiles(world: World, playerId: number): TileCoord[] {
  const out: TileCoord[] = [];
  for (const e of world.ecs.query("buildingKind", "owner", "transform")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId !== "yard") continue;
    const tf = world.ecs.get(e, "transform")!;
    const fp = world.ecs.get(e, "footprint");
    const origin = world.map.worldToTile(tf.pos);
    if (fp) {
      for (let dy = 0; dy < fp.h; dy++) {
        for (let dx = 0; dx < fp.w; dx++) {
          out.push({ tx: origin.tx + dx, ty: origin.ty + dy });
        }
      }
    } else {
      out.push(origin);
    }
  }
  return out;
}

/**
 * Place a building for `playerId` at `at` if the placement is legal. Spawns the
 * building entity (health/owner/buildingKind/footprint/vision/transform and,
 * when the def carries one, a weapon) and returns its id, or 0 if rejected.
 */
export function placeBuilding(world: World, playerId: number, defId: string, at: TileCoord): EntityId {
  if (!canPlaceBuilding(world, playerId, defId, at)) return 0;
  const def = getBuilding(defId);
  if (!def) return 0;

  const id = world.ecs.create();
  // Anchor transform at the footprint center so distance math is symmetric.
  const center = {
    x: (at.tx + def.footprint.w / 2) * TILE_SIZE,
    y: (at.ty + def.footprint.h / 2) * TILE_SIZE,
  };
  world.ecs.add(id, "transform", { pos: center, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.5 });
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  // Buildings that produce units carry a production queue so they can be given
  // `queueProduction` commands. The Construction Yard also carries one: it hosts
  // the serial BUILDING construction queue (classic RA, drip-charged then placed
  // when Ready). Pure non-producers (power, walls, defenses) get none.
  if (defId === "yard" || (def.produces && def.produces.length > 0)) {
    world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  }

  world.events.emit("entitySpawned", { id });
  world.events.emit("buildingPlaced", { id, playerId, at });
  return id;
}

/** Spawn a produced unit near its factory, aimed at the rally/exit tile. */
function spawnUnit(world: World, factory: EntityId, playerId: number, def: UnitDef): EntityId {
  const id = world.ecs.create();
  const factTf = world.ecs.get(factory, "transform");
  const origin: TileCoord = factTf ? world.map.worldToTile(factTf.pos) : { tx: 0, ty: 0 };
  // Place on the nearest passable land tile just below the factory.
  const spawnTile = nearestFreeTile(world, { tx: origin.tx, ty: origin.ty + 2 }, def.domain === "water" ? "water" : "land");
  world.ecs.add(id, "transform", { pos: tileToWorld(spawnTile), facing: 0 });
  world.ecs.add(id, "unitKind", { defId: def.id });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  if (def.domain !== "air") {
    world.ecs.add(id, "mobility", { speed: def.speed, domain: def.domain === "water" ? "water" : "land" });
  } else {
    world.ecs.add(id, "mobility", { speed: def.speed, domain: "land" });
  }
  if (def.weapon) world.ecs.add(id, "weapon", { defId: def.id, cooldownMs: 0 });
  if (def.role === "harvester") {
    world.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  }
  world.events.emit("entitySpawned", { id });
  return id;
}

/** Nearest passable tile to `from` for `domain` (rings outward). */
function nearestFreeTile(world: World, from: TileCoord, domain: Domain): TileCoord {
  if (world.map.passable(from.tx, from.ty, domain)) return from;
  for (let r = 1; r <= 10; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const t: TileCoord = { tx: from.tx + dx, ty: from.ty + dy };
        if (world.map.passable(t.tx, t.ty, domain)) return t;
      }
    }
  }
  return from;
}

/**
 * Advance all production queues one tick. For each building with a non-empty
 * queue, progress the head item, charging credits incrementally and holding on
 * insufficient funds. On completion a unit is spawned (for unit defs) or the
 * building auto-lands near the base (for building defs, via {@link tryAutoPlace},
 * with no second charge); the item is removed and the next begins. A building
 * that cannot find space stays parked and retries each tick.
 */
export function stepProduction(world: World): void {
  for (const building of world.ecs.query("production")) {
    const prod = world.ecs.get(building, "production")!;
    if (prod.queue.length === 0) {
      prod.progressMs = 0;
      continue;
    }
    const owner = world.ecs.get(building, "owner");
    if (!owner) continue;
    const player = world.players[owner.playerId];
    if (!player) continue;

    const item = prod.queue[0];
    const def = getDef(item.defId);
    if (!def) {
      prod.queue.shift();
      continue;
    }

    // A building that finished its drip but could not find space sits Ready at
    // the head of the queue. It must not advance or re-charge; instead it RETRIES
    // auto-placement every tick, so it lands the moment a tile frees up.
    if (item.ready) {
      prod.progressMs = def.buildTimeMs;
      tryAutoPlace(world, building, owner.playerId, item);
      continue;
    }

    const factor = brownoutFactor(player);
    const stepMs = FIXED_STEP_MS * factor;
    const remainingMs = Math.max(0, def.buildTimeMs - item.spentMs);
    const advanceMs = Math.min(stepMs, remainingMs);

    if (advanceMs > 0 && def.buildTimeMs > 0) {
      // Charge the slice of cost for this tick's slice of build time.
      const sliceCost = def.cost * (advanceMs / def.buildTimeMs);
      if (!canAfford(world, owner.playerId, sliceCost)) {
        // HOLD: not enough credits. Keep progress, charge nothing, no advance.
        continue;
      }
      spendCredits(world, owner.playerId, sliceCost);
      item.spentMs += advanceMs;
    }
    prod.progressMs = item.spentMs;

    if (item.spentMs >= def.buildTimeMs) {
      // Completed. For free/instant items (buildTime 0) charge the full cost now.
      if (def.buildTimeMs <= 0) {
        if (!canAfford(world, owner.playerId, def.cost)) continue;
        spendCredits(world, owner.playerId, def.cost);
      }
      const unit = getUnit(def.id);
      if (unit) {
        // Units spawn immediately from the factory and leave the queue.
        finishItem(world, building, owner.playerId, unit);
        prod.queue.shift();
        prod.progressMs = prod.queue.length > 0 ? prod.queue[0].spentMs : 0;
      } else {
        // Buildings land AUTOMATICALLY near the base on completion (the player
        // no longer positions them). The cost was already drip-charged over the
        // build time, so the landing must not charge again. Mark the item Ready
        // (drip done) and attempt placement; `tryAutoPlace` either lands it and
        // frees the queue, or leaves it parked Ready to retry next tick.
        if (!item.ready) {
          item.ready = true;
          prod.progressMs = def.buildTimeMs;
          world.events.emit("productionComplete", { building, defId: def.id, unit: 0 });
          tryAutoPlace(world, building, owner.playerId, item);
        }
      }
    }
  }
}

/**
 * Attempt to auto-land a finished (drip-charged, Ready) building near the
 * player's base. On success the building entity is spawned WITHOUT charging
 * again (cost was paid over the build time), the item leaves the head of the
 * serial queue, and `buildingAutoPlaced` is emitted so the view can play a
 * landing animation / alert / cue. On failure (no legal tile within the build
 * radius) the item stays parked Ready to retry next tick, and `buildPlacementBlocked`
 * is emitted exactly once (tracked via `item.blockedNotified`) so the player
 * gets a single clear "no space" prompt instead of a per-tick spam.
 */
function tryAutoPlace(
  world: World,
  building: EntityId,
  playerId: number,
  item: ProductionItem,
): void {
  const prod = world.ecs.get(building, "production");
  if (!prod || prod.queue[0] !== item) return;
  const at = findPlacementTile(world, playerId, item.defId);
  if (!at) {
    if (!item.blockedNotified) {
      item.blockedNotified = true;
      world.events.emit("buildPlacementBlocked", { building, playerId, defId: item.defId });
    }
    return;
  }
  const placed = placeBuilding(world, playerId, item.defId, at);
  if (placed === 0) return; // validated by findPlacementTile, but stay safe.
  // Landed: free the serial building queue for the next structure.
  prod.queue.shift();
  prod.progressMs = prod.queue.length > 0 ? prod.queue[0].spentMs : 0;
  world.events.emit("buildingAutoPlaced", { id: placed, playerId, defId: item.defId, at });
}

function finishItem(world: World, building: EntityId, playerId: number, unit: UnitDef): void {
  const spawned = spawnUnit(world, building, playerId, unit);
  // Rally point (UX item 3): send the fresh unit toward the factory's rally.
  const rally = rallyPoint(world, building);
  const mob = world.ecs.get(spawned, "mobility");
  if (rally && mob) {
    mob.path = [{ x: rally.x, y: rally.y }];
    setMoveGoal(world, spawned, world.map.worldToTile(rally));
  }
  world.events.emit("productionComplete", { building, defId: unit.id, unit: spawned });
}
