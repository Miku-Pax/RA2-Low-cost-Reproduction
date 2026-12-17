import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../../engine/types";
import { createPathfinder } from "../../engine/pathfinding";
import { tileToWorld } from "../../engine/math/grid";
import { makeWorld, setTile } from "./testutil";
import { getBuilding } from "../data";
import { stepHarvesters, findNearestOre, findNearestRefinery } from "./harvester";
import { stepMovement } from "./movement";
import type { GameWorld } from "./world";
import type { Pathfinder } from "../../engine/pathfinding";

/** Mirror the sim tick order: movement runs, then the harvest cycle. */
function tick(world: GameWorld, pf: Pathfinder): void {
  stepMovement(world, pf);
  stepHarvesters(world, pf);
}

function makeRefinery(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("ore-refinery")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "ore-refinery" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

function makeHarvester(world: GameWorld, playerId: number, tx: number, ty: number, capacity = 500): EntityId {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "mobility", { speed: 3, domain: "land" });
  world.ecs.add(id, "harvester", { carrying: 0, capacity, state: "idle" });
  return id;
}

describe("harvester cycle", () => {
  it("finds the nearest ore and nearest refinery", () => {
    const world = makeWorld(24, 24, 0);
    setTile(world.map, 8, 4, "ore", 1000);
    const ref = makeRefinery(world, 0, 4, 4);
    expect(findNearestOre(world, tileToWorld({ tx: 4, ty: 4 }))).toEqual({ tx: 8, ty: 4 });
    expect(findNearestRefinery(world, 0, tileToWorld({ tx: 8, ty: 4 }))).toBe(ref);
  });

  it("completes a full cycle and credits increase by the carried amount", () => {
    const world = makeWorld(24, 24, 0);
    const pf = createPathfinder(world.map);
    setTile(world.map, 6, 4, "ore", 1000);
    makeRefinery(world, 0, 4, 4);
    const h = makeHarvester(world, 0, 4, 4, 300);

    // Run until the first deposit lands (credits go up).
    let deposited = 0;
    for (let i = 0; i < 4000 && deposited === 0; i++) {
      tick(world, pf);
      deposited = world.players[0].credits;
    }
    expect(deposited).toBeGreaterThan(0);
    // Deposited at most one capacity's worth on the first unload.
    expect(deposited).toBeLessThanOrEqual(world.ecs.get(h, "harvester")!.capacity);
  });

  it("depletes the patch and emits resourceDepleted", () => {
    const world = makeWorld(24, 24, 0);
    const pf = createPathfinder(world.map);
    setTile(world.map, 5, 4, "ore", 60); // small patch
    makeRefinery(world, 0, 4, 4);
    makeHarvester(world, 0, 4, 4, 1000);

    let depleted = false;
    world.events.on("resourceDepleted", () => (depleted = true));
    for (let i = 0; i < 2000 && !depleted; i++) tick(world, pf);
    expect(depleted).toBe(true);
    expect(world.map.resourceAt(5, 4)).toBe(0);
  });
});

describe("harvester self-defense / auto-evade (UX 1)", () => {
  it("flees toward the refinery when an enemy is near", () => {
    const world = makeWorld(24, 24, 0);
    const pf = createPathfinder(world.map);
    setTile(world.map, 18, 4, "ore", 1000);
    const ref = makeRefinery(world, 0, 2, 4);
    const h = makeHarvester(world, 0, 10, 4);

    // Enemy armed unit right next to the harvester.
    const enemy = world.ecs.create();
    world.ecs.add(enemy, "transform", { pos: tileToWorld({ tx: 11, ty: 4 }), facing: 0 });
    world.ecs.add(enemy, "owner", { playerId: 1 });
    world.ecs.add(enemy, "weapon", { defId: "soviets-trooper", cooldownMs: 0 });

    stepHarvesters(world, pf);
    const mob = world.ecs.get(h, "mobility")!;
    // It should now have a path heading back toward the refinery (lower tx).
    expect(mob.path && mob.path.length > 0).toBe(true);
    const refTf = world.ecs.get(ref, "transform")!;
    const last = mob.path![mob.path!.length - 1];
    // Final waypoint is near the refinery, not the distant ore field.
    expect(Math.abs(last.x - refTf.pos.x)).toBeLessThan(18 * TILE_SIZE);
    expect(last.x).toBeLessThan(tileToWorld({ tx: 10, ty: 4 }).x);
  });

  it("an armed harvester returns fire by taking the threat as its weapon target", () => {
    const world = makeWorld(24, 24, 0);
    const pf = createPathfinder(world.map);
    makeRefinery(world, 0, 2, 4);
    const h = makeHarvester(world, 0, 10, 4);
    // Arm the harvester.
    world.ecs.add(h, "weapon", { defId: "allies-rifleman", cooldownMs: 0 });

    const enemy = world.ecs.create();
    world.ecs.add(enemy, "transform", { pos: tileToWorld({ tx: 11, ty: 4 }), facing: 0 });
    world.ecs.add(enemy, "owner", { playerId: 1 });
    world.ecs.add(enemy, "weapon", { defId: "soviets-trooper", cooldownMs: 0 });

    stepHarvesters(world, pf);
    expect(world.ecs.get(h, "weapon")!.targetId).toBe(enemy);
  });
});
