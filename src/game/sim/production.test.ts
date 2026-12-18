import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../../engine/types";
import { makeWorld, setTile } from "./testutil";
import { getBuilding, getUnit } from "../data";
import {
  queueProduction,
  queueBuilding,
  cancelProduction,
  canPlaceBuilding,
  placeBuilding,
  placeReadyBuilding,
  buildStatus,
  buildability,
  stepProduction,
  chargedFor,
  BUILD_RADIUS_TILES,
} from "./production";
import { recomputePower } from "./economy";
import type { GameWorld } from "./world";

/** Place a factory entity (with production + power) for a player. */
function makeFactory(world: GameWorld, defId: string, playerId: number): number {
  const def = getBuilding(defId)!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 120, y: 120 }, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  return id;
}

/** Give a player enough power so brownout does not slow the test build. */
function powerUp(world: GameWorld, playerId: number): void {
  const def = getBuilding("power-plant")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 10, y: 10 }, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "power-plant" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  recomputePower(world, world.players[playerId]);
}

describe("production queue", () => {
  it("builds a unit over time and spawns it, charging its cost", () => {
    const world = makeWorld(24, 24, 5000);
    powerUp(world, 0);
    const factory = makeFactory(world, "barracks", 0);
    const rifle = getUnit("allies-rifleman")!;

    queueProduction(world, factory, rifle.id);
    let spawned = 0;
    world.events.on("productionComplete", () => spawned++);

    // 3000ms build at 60Hz ~= 180 ticks; run a few extra.
    for (let i = 0; i < 200; i++) stepProduction(world);

    expect(spawned).toBe(1);
    expect(world.players[0].credits).toBeCloseTo(5000 - rifle.cost, 3);
    const units = world.ecs.query("unitKind");
    expect(units.length).toBe(1);
    expect(world.ecs.get(units[0], "unitKind")!.defId).toBe(rifle.id);
  });

  it("queuing a 2nd item does not reset the 1st item's progress", () => {
    const world = makeWorld(24, 24, 5000);
    powerUp(world, 0);
    const factory = makeFactory(world, "barracks", 0);
    queueProduction(world, factory, "allies-rifleman");
    for (let i = 0; i < 30; i++) stepProduction(world);
    const prod = world.ecs.get(factory, "production")!;
    const progressBefore = prod.queue[0].spentMs;
    expect(progressBefore).toBeGreaterThan(0);

    queueProduction(world, factory, "allies-marksman");
    // Head item progress must be unchanged by the enqueue.
    expect(prod.queue[0].spentMs).toBe(progressBefore);
    expect(prod.queue).toHaveLength(2);
  });

  it("holds (does not drop) on insufficient funds and resumes when refunded", () => {
    const world = makeWorld(24, 24, 40); // can't afford a 100-credit rifleman
    powerUp(world, 0);
    const factory = makeFactory(world, "barracks", 0);
    queueProduction(world, factory, "allies-rifleman");

    for (let i = 0; i < 60; i++) stepProduction(world);
    const prod = world.ecs.get(factory, "production")!;
    // Some progress happened while it could still afford slices, then it holds.
    expect(prod.queue).toHaveLength(1);
    const held = prod.queue[0].spentMs;

    // A few more ticks with no money: no further progress (held, not dropped).
    world.players[0].credits = 0;
    for (let i = 0; i < 30; i++) stepProduction(world);
    expect(prod.queue[0].spentMs).toBe(held);

    // Refund funds: it resumes and completes.
    world.players[0].credits = 5000;
    for (let i = 0; i < 200; i++) stepProduction(world);
    expect(prod.queue).toHaveLength(0);
    expect(world.ecs.query("unitKind")).toHaveLength(1);
  });

  it("cancel refunds exactly the fraction charged so far", () => {
    const world = makeWorld(24, 24, 5000);
    powerUp(world, 0);
    const factory = makeFactory(world, "barracks", 0);
    queueProduction(world, factory, "allies-rifleman");
    for (let i = 0; i < 60; i++) stepProduction(world);

    const prod = world.ecs.get(factory, "production")!;
    const item = prod.queue[0];
    const rifle = getUnit("allies-rifleman")!;
    const charged = chargedFor(rifle, item);
    const spentCredits = 5000 - world.players[0].credits;
    expect(spentCredits).toBeCloseTo(charged, 3);

    const creditsBefore = world.players[0].credits;
    cancelProduction(world, factory, 0);
    expect(world.players[0].credits).toBeCloseTo(creditsBefore + charged, 3);
    expect(prod.queue).toHaveLength(0);
  });
});

describe("building placement validation", () => {
  function withYard(world: GameWorld): void {
    const def = getBuilding("yard")!;
    const id = world.ecs.create();
    // Yard footprint anchored around tile (10,10).
    world.ecs.add(id, "transform", { pos: { x: 10.5 * TILE_SIZE, y: 10.5 * TILE_SIZE }, facing: 0 });
    world.ecs.add(id, "buildingKind", { defId: "yard" });
    world.ecs.add(id, "owner", { playerId: 0 });
    world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  }

  it("accepts a legal placement within build radius on buildable ground", () => {
    const world = makeWorld(32, 32);
    withYard(world);
    expect(canPlaceBuilding(world, 0, "power-plant", { tx: 13, ty: 13 })).toBe(true);
    const id = placeBuilding(world, 0, "power-plant", { tx: 13, ty: 13 });
    expect(id).toBeGreaterThan(0);
    expect(world.ecs.get(id, "buildingKind")!.defId).toBe("power-plant");
  });

  it("rejects placement with no nearby yard", () => {
    const world = makeWorld(32, 32);
    expect(canPlaceBuilding(world, 0, "power-plant", { tx: 5, ty: 5 })).toBe(false);
    expect(placeBuilding(world, 0, "power-plant", { tx: 5, ty: 5 })).toBe(0);
  });

  it("rejects placement outside the build radius", () => {
    const world = makeWorld(64, 64);
    withYard(world);
    const far = 10 + BUILD_RADIUS_TILES + 5;
    expect(canPlaceBuilding(world, 0, "power-plant", { tx: far, ty: far })).toBe(false);
  });

  it("rejects placement on unbuildable terrain", () => {
    const world = makeWorld(32, 32);
    withYard(world);
    setTile(world.map, 13, 13, "water");
    expect(canPlaceBuilding(world, 0, "power-plant", { tx: 13, ty: 13 })).toBe(false);
  });

  it("rejects placement overlapping an existing building", () => {
    const world = makeWorld(32, 32);
    withYard(world);
    placeBuilding(world, 0, "power-plant", { tx: 13, ty: 13 });
    // power-plant is 2x2, so (13,13) is occupied.
    expect(canPlaceBuilding(world, 0, "barracks", { tx: 13, ty: 13 })).toBe(false);
  });
});

/**
 * Building construction state machine with AUTO-PLACEMENT:
 *   queue -> drip-charge over build time -> auto-land near the base (no 2nd
 *   charge) -> queue frees for the next building. When the base is full the
 *   finished building parks and retries, surfacing a `buildPlacementBlocked`
 *   event (never a silent failure).
 */
describe("building construction state machine (queue -> drip -> auto-place)", () => {
  /** Give full power directly (no extra entity, so building counts stay clean). */
  function fullPower(world: GameWorld, playerId = 0): void {
    world.players[playerId].power = { produced: 1000, consumed: 0 };
  }

  /** A deployed Construction Yard (with the serial build queue) at tile (10,10). */
  function withYardQueue(world: GameWorld, playerId = 0): number {
    const def = getBuilding("yard")!;
    const id = world.ecs.create();
    world.ecs.add(id, "transform", { pos: { x: 10.5 * TILE_SIZE, y: 10.5 * TILE_SIZE }, facing: 0 });
    world.ecs.add(id, "buildingKind", { defId: "yard" });
    world.ecs.add(id, "owner", { playerId });
    world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
    world.ecs.add(id, "production", { queue: [], progressMs: 0 });
    return id;
  }

  /** Count live buildings of `defId` for sanity checks. */
  function countBuildings(world: GameWorld, defId: string): number {
    return world.ecs
      .query("buildingKind")
      .filter((e) => world.ecs.get(e, "buildingKind")!.defId === defId).length;
  }

  it("drip-charges over time (no entity mid-build) then auto-lands exactly once", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    fullPower(world, 0);

    expect(queueBuilding(world, 0, "power-plant")).toBe(true);
    const plant = getBuilding("power-plant")!; // cost 800, 6000ms

    let completeEvents = 0;
    let autoPlaced = 0;
    world.events.on("productionComplete", (e) => {
      if (e.defId === "power-plant") completeEvents++;
    });
    world.events.on("buildingAutoPlaced", (e) => {
      if (e.defId === "power-plant") autoPlaced++;
    });

    // Partway: charged proportionally, no building spawned yet.
    for (let i = 0; i < 180; i++) stepProduction(world); // 3000ms ~= half
    const mid = buildStatus(world, 0);
    expect(mid.defId).toBe("power-plant");
    expect(mid.ready).toBe(false);
    expect(mid.progress).toBeGreaterThan(0.3);
    expect(mid.progress).toBeLessThan(0.8);
    expect(countBuildings(world, "power-plant")).toBe(0);
    expect(world.players[0].credits).toBeLessThan(5000);
    expect(world.players[0].credits).toBeGreaterThan(5000 - plant.cost);

    // Finish the drip: it auto-lands, leaves the queue, fires both events once.
    for (let i = 0; i < 300; i++) stepProduction(world);
    expect(completeEvents).toBe(1);
    expect(autoPlaced).toBe(1);
    expect(countBuildings(world, "power-plant")).toBe(1);
    // Queue is freed (defId undefined): auto-placed buildings never park Ready.
    const after = buildStatus(world, 0);
    expect(after.defId).toBeUndefined();
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(0);
    // Full cost drip-charged exactly once; landing did NOT charge again.
    expect(world.players[0].credits).toBeCloseTo(5000 - plant.cost, 0);

    // No further spend or extra landings after completion.
    const creditsAfter = world.players[0].credits;
    for (let i = 0; i < 120; i++) stepProduction(world);
    expect(world.players[0].credits).toBe(creditsAfter);
    expect(autoPlaced).toBe(1);
    expect(countBuildings(world, "power-plant")).toBe(1);
  });

  it("auto-lands the building within the yard build radius on buildable ground", () => {
    const world = makeWorld(32, 32, 5000);
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");

    let landedAt: { tx: number; ty: number } | undefined;
    world.events.on("buildingAutoPlaced", (e) => {
      landedAt = e.at;
    });
    for (let i = 0; i < 500; i++) stepProduction(world);

    expect(landedAt).toBeDefined();
    // Within the build radius of the yard centered on (10,10)-ish.
    expect(Math.abs(landedAt!.tx - 11)).toBeLessThanOrEqual(BUILD_RADIUS_TILES);
    expect(Math.abs(landedAt!.ty - 11)).toBeLessThanOrEqual(BUILD_RADIUS_TILES);
    expect(countBuildings(world, "power-plant")).toBe(1);
  });

  it("is serial: a second building cannot be queued until the first lands", () => {
    const world = makeWorld(32, 32, 20000);
    withYardQueue(world);
    fullPower(world, 0);
    expect(queueBuilding(world, 0, "power-plant")).toBe(true);
    // Another prereq-met building (wall) is refused while the first is building.
    expect(queueBuilding(world, 0, "wall")).toBe(false);
    // After it finishes and auto-lands, the queue frees and a new one can start.
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(buildStatus(world, 0).defId).toBeUndefined();
    expect(queueBuilding(world, 0, "wall")).toBe(true);
  });

  it("parks and emits buildPlacementBlocked (once) when there is no space to land", () => {
    // A tiny all-water map with a single buildable yard footprint leaves no
    // legal tile to land a new building, so completion must NOT fail silently.
    const world = makeWorld(32, 32, 5000);
    for (let ty = 0; ty < 32; ty++) {
      for (let tx = 0; tx < 32; tx++) setTile(world.map, tx, ty, "water");
    }
    // Carve just the yard footprint (3x3 at origin (9,9)) back to land.
    const yardDef = getBuilding("yard")!;
    for (let dy = 0; dy < yardDef.footprint.h; dy++) {
      for (let dx = 0; dx < yardDef.footprint.w; dx++) setTile(world.map, 9 + dx, 9 + dy, "land");
    }
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");

    let blocked = 0;
    let lastBlockedDef = "";
    world.events.on("buildPlacementBlocked", (e) => {
      blocked++;
      lastBlockedDef = e.defId;
    });
    for (let i = 0; i < 500; i++) stepProduction(world);

    // No power-plant entity, but the player is told exactly once (not per-tick).
    expect(countBuildings(world, "power-plant")).toBe(0);
    expect(blocked).toBe(1);
    expect(lastBlockedDef).toBe("power-plant");
    // Parked Ready, blocking the serial queue until space frees.
    const parked = buildStatus(world, 0);
    expect(parked.defId).toBe("power-plant");
    expect(parked.ready).toBe(true);
    expect(queueBuilding(world, 0, "wall")).toBe(false);
  });

  it("lands a parked building as soon as space frees up (retry each tick)", () => {
    const world = makeWorld(32, 32, 5000);
    for (let ty = 0; ty < 32; ty++) {
      for (let tx = 0; tx < 32; tx++) setTile(world.map, tx, ty, "water");
    }
    const yardDef = getBuilding("yard")!;
    for (let dy = 0; dy < yardDef.footprint.h; dy++) {
      for (let dx = 0; dx < yardDef.footprint.w; dx++) setTile(world.map, 9 + dx, 9 + dy, "land");
    }
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(buildStatus(world, 0).ready).toBe(true);
    const creditsParked = world.players[0].credits;

    // Open up a 2x2 patch of land near the yard: the parked item now lands.
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) setTile(world.map, 13 + dx, 13 + dy, "land");
    }
    let autoPlaced = 0;
    world.events.on("buildingAutoPlaced", () => autoPlaced++);
    for (let i = 0; i < 2; i++) stepProduction(world);

    expect(autoPlaced).toBe(1);
    expect(countBuildings(world, "power-plant")).toBe(1);
    expect(buildStatus(world, 0).defId).toBeUndefined();
    // Still no second charge when it finally lands.
    expect(world.players[0].credits).toBe(creditsParked);
  });

  it("still supports placeReadyBuilding for a parked (blocked) building without a 2nd charge", () => {
    // placeReadyBuilding stays functional (AI/legacy command path) for a parked
    // building, landing it without charging again.
    const world = makeWorld(32, 32, 5000);
    for (let ty = 0; ty < 32; ty++) {
      for (let tx = 0; tx < 32; tx++) setTile(world.map, tx, ty, "water");
    }
    const yardDef = getBuilding("yard")!;
    for (let dy = 0; dy < yardDef.footprint.h; dy++) {
      for (let dx = 0; dx < yardDef.footprint.w; dx++) setTile(world.map, 9 + dx, 9 + dy, "land");
    }
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(buildStatus(world, 0).ready).toBe(true);

    // Carve a legal tile and place it explicitly via the command path.
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) setTile(world.map, 13 + dx, 13 + dy, "land");
    }
    const creditsBefore = world.players[0].credits;
    const placed = placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 });
    expect(placed).toBeGreaterThan(0);
    expect(world.players[0].credits).toBe(creditsBefore);
    expect(buildStatus(world, 0).defId).toBeUndefined();
  });

  it("gates the palette: prereqs greys a building out; 'busy' while one is in progress", () => {
    const world = makeWorld(32, 32, 20000);
    withYardQueue(world);
    fullPower(world, 0);

    // War Factory needs an Ore Refinery first -> blocked by prereq.
    const warVerdict = buildability(world, 0, "war-factory");
    expect(warVerdict.ok).toBe(false);
    expect(warVerdict.reason).toBe("prereq");

    // Power plant is buildable from a yard.
    expect(buildability(world, 0, "power-plant").ok).toBe(true);

    // Queue it; now a DIFFERENT prereq-met building (wall needs only the yard)
    // reports "busy", while the one being built stays ok so its icon stays live.
    queueBuilding(world, 0, "power-plant");
    expect(buildability(world, 0, "wall").reason).toBe("busy");
    expect(buildability(world, 0, "power-plant").ok).toBe(true);
  });

  it("reports insufficient funds when the player cannot afford the building", () => {
    const world = makeWorld(32, 32, 100); // too poor for a 800-credit plant
    withYardQueue(world);
    fullPower(world, 0);
    const v = buildability(world, 0, "power-plant");
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("funds");
  });
});
