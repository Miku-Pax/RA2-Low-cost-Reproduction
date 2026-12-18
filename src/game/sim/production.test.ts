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
 * Full RA-style building construction state machine:
 *   queue -> drip-charge over build time -> Ready -> player places (no 2nd
 *   charge) -> queue frees for the next building.
 */
describe("building construction state machine (queue -> drip -> Ready -> place)", () => {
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

  it("queues a building, drip-charges it over time, then parks it Ready without placing", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    fullPower(world, 0);

    expect(queueBuilding(world, 0, "power-plant")).toBe(true);
    const plant = getBuilding("power-plant")!; // cost 800, 6000ms

    let readyEvents = 0;
    world.events.on("productionComplete", (e) => {
      if (e.defId === "power-plant") readyEvents++;
    });

    // Partway: charged proportionally, no building spawned yet.
    for (let i = 0; i < 180; i++) stepProduction(world); // 3000ms ~= half
    const mid = buildStatus(world, 0);
    expect(mid.defId).toBe("power-plant");
    expect(mid.ready).toBe(false);
    expect(mid.progress).toBeGreaterThan(0.3);
    expect(mid.progress).toBeLessThan(0.8);
    expect(world.players[0].credits).toBeLessThan(5000);
    expect(world.players[0].credits).toBeGreaterThan(5000 - plant.cost);

    // Finish the drip: the item goes Ready and parks (no building entity yet).
    for (let i = 0; i < 300; i++) stepProduction(world);
    const ready = buildStatus(world, 0);
    expect(ready.defId).toBe("power-plant");
    expect(ready.ready).toBe(true);
    expect(ready.progress).toBe(1);
    expect(readyEvents).toBe(1);
    // Full cost drip-charged exactly once.
    expect(world.players[0].credits).toBeCloseTo(5000 - plant.cost, 0);
    // No power-plant entity exists until the player places it.
    const plants = world.ecs
      .query("buildingKind")
      .filter((e) => world.ecs.get(e, "buildingKind")!.defId === "power-plant");
    expect(plants).toHaveLength(0);

    // A Ready item does NOT keep spending even after many more ticks.
    const creditsAtReady = world.players[0].credits;
    for (let i = 0; i < 120; i++) stepProduction(world);
    expect(world.players[0].credits).toBe(creditsAtReady);

    // Yard entity exists (referenced by the test helper).
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(1);
  });

  it("places a Ready building without charging again and frees the queue", () => {
    const world = makeWorld(32, 32, 5000);
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(buildStatus(world, 0).ready).toBe(true);

    const creditsBefore = world.players[0].credits;
    const placed = placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 });
    expect(placed).toBeGreaterThan(0);
    // No second charge on placement (cost was paid during the drip).
    expect(world.players[0].credits).toBe(creditsBefore);
    expect(world.ecs.get(placed, "buildingKind")!.defId).toBe("power-plant");
    // Queue is freed for the next building.
    expect(buildStatus(world, 0).defId).toBeUndefined();
  });

  it("is serial: a second building cannot be queued while one is in progress or Ready", () => {
    const world = makeWorld(32, 32, 20000);
    withYardQueue(world);
    fullPower(world, 0);
    expect(queueBuilding(world, 0, "power-plant")).toBe(true);
    // Another prereq-met building (wall) is refused while the first is building.
    expect(queueBuilding(world, 0, "wall")).toBe(false);
    // Drive to Ready; still refused while Ready (waiting to place).
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(buildStatus(world, 0).ready).toBe(true);
    expect(queueBuilding(world, 0, "wall")).toBe(false);
    // After placing, the queue frees and a new building can start.
    placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 });
    expect(queueBuilding(world, 0, "wall")).toBe(true);
  });

  it("refuses to place when not Ready or the defId does not match", () => {
    const world = makeWorld(32, 32, 5000);
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");
    // Mid-build: placement is refused.
    for (let i = 0; i < 60; i++) stepProduction(world);
    expect(buildStatus(world, 0).ready).toBe(false);
    expect(placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 })).toBe(0);
    // Finish; then a mismatched defId is refused, the matching one succeeds.
    for (let i = 0; i < 500; i++) stepProduction(world);
    expect(placeReadyBuilding(world, 0, "barracks", { tx: 13, ty: 13 })).toBe(0);
    expect(placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 })).toBeGreaterThan(0);
  });

  it("refuses to place on an illegal tile and keeps the building Ready", () => {
    const world = makeWorld(32, 32, 5000);
    withYardQueue(world);
    fullPower(world, 0);
    queueBuilding(world, 0, "power-plant");
    for (let i = 0; i < 500; i++) stepProduction(world);
    // Far outside the build radius is illegal.
    const far = 10 + BUILD_RADIUS_TILES + 5;
    expect(placeReadyBuilding(world, 0, "power-plant", { tx: far, ty: far })).toBe(0);
    // Still Ready (not consumed), so a legal placement still works.
    expect(buildStatus(world, 0).ready).toBe(true);
    expect(placeReadyBuilding(world, 0, "power-plant", { tx: 13, ty: 13 })).toBeGreaterThan(0);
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
