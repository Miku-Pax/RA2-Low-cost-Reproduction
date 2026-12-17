import { describe, it, expect } from "vitest";
import { makeWorld } from "./testutil";
import { getBuilding } from "../data";
import {
  addCredits,
  spendCredits,
  canAfford,
  depositOre,
  creditCapacity,
  recomputePower,
  brownoutFactor,
  isBrownout,
  stepEconomy,
  BASE_CREDIT_CAP,
  REFINERY_STORAGE,
  MIN_BROWNOUT_FACTOR,
} from "./economy";
import type { GameWorld } from "./world";

function placeBuildingEntity(world: GameWorld, defId: string, playerId: number): number {
  const def = getBuilding(defId)!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 100, y: 100 }, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

describe("economy credits + storage", () => {
  it("deposits ore and increases credits", () => {
    const world = makeWorld(16, 16, 0);
    placeBuildingEntity(world, "ore-refinery", 0);
    const stored = depositOre(world, 0, 500);
    expect(stored).toBe(500);
    expect(world.players[0].credits).toBe(500);
  });

  it("clamps credits to storage capacity and loses overflow", () => {
    const world = makeWorld(16, 16, 0);
    // No storage buildings: only the base buffer.
    expect(creditCapacity(world, 0)).toBe(BASE_CREDIT_CAP);
    const stored = addCredits(world, 0, BASE_CREDIT_CAP + 1000);
    expect(stored).toBe(BASE_CREDIT_CAP);
    expect(world.players[0].credits).toBe(BASE_CREDIT_CAP);
  });

  it("a refinery raises the cap", () => {
    const world = makeWorld(16, 16, 0);
    placeBuildingEntity(world, "ore-refinery", 0);
    expect(creditCapacity(world, 0)).toBe(BASE_CREDIT_CAP + REFINERY_STORAGE);
  });

  it("spend respects affordability", () => {
    const world = makeWorld(16, 16, 100);
    expect(canAfford(world, 0, 100)).toBe(true);
    expect(spendCredits(world, 0, 150)).toBe(false);
    expect(spendCredits(world, 0, 100)).toBe(true);
    expect(world.players[0].credits).toBe(0);
  });

  it("emits creditsChanged with the delta", () => {
    const world = makeWorld(16, 16, 0);
    placeBuildingEntity(world, "ore-refinery", 0);
    const deltas: number[] = [];
    world.events.on("creditsChanged", (p) => deltas.push(p.delta));
    addCredits(world, 0, 300);
    spendCredits(world, 0, 100);
    expect(deltas).toEqual([300, -100]);
  });
});

describe("power grid + brownout", () => {
  it("produced power meets consumption: no brownout, factor 1", () => {
    const world = makeWorld();
    placeBuildingEntity(world, "power-plant", 0); // +100
    placeBuildingEntity(world, "barracks", 0); // -20
    recomputePower(world, world.players[0]);
    expect(world.players[0].power.produced).toBe(100);
    expect(world.players[0].power.consumed).toBe(20);
    expect(isBrownout(world.players[0])).toBe(false);
    expect(brownoutFactor(world.players[0])).toBe(1);
  });

  it("power deficit triggers a brownout that slows systems", () => {
    const world = makeWorld();
    // No power plant, but a radar post (-40) and refinery (-50) consume power.
    placeBuildingEntity(world, "radar-post", 0);
    placeBuildingEntity(world, "ore-refinery", 0);
    recomputePower(world, world.players[0]);
    const p = world.players[0];
    expect(p.power.produced).toBe(0);
    expect(p.power.consumed).toBe(90);
    expect(isBrownout(p)).toBe(true);
    const f = brownoutFactor(p);
    expect(f).toBeLessThan(1);
    expect(f).toBeGreaterThanOrEqual(MIN_BROWNOUT_FACTOR);
  });

  it("stepEconomy recomputes power for every non-neutral player", () => {
    const world = makeWorld();
    placeBuildingEntity(world, "power-plant", 0);
    placeBuildingEntity(world, "power-plant", 1);
    stepEconomy(world);
    expect(world.players[0].power.produced).toBe(100);
    expect(world.players[1].power.produced).toBe(100);
  });
});
