import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../../engine/types";
import { makeWorld, setTile } from "./testutil";
import { getBuilding, getUnit } from "../data";
import {
  queueProduction,
  cancelProduction,
  canPlaceBuilding,
  placeBuilding,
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
