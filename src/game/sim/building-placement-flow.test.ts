import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../../engine/types";
import { makeWorld, setTile } from "./testutil";
import { getBuilding } from "../data";
import { Sim } from "./step";
import { buildStatus, cancelProduction, playerYard } from "./production";
import type { GameWorld } from "./world";

/**
 * FEAT-003: the HUMAN building flow is the classic RA2 manual-placement state
 * machine, driven entirely through the deterministic command path (no view):
 *
 *   queueProduction(building) -> drip-charge over build time -> READY (parked at
 *   head of yard queue, no auto-land, no 2nd charge) -> placeReadyBuilding at a
 *   legal tile -> building spawns, queue empties, cost charged exactly once.
 *
 * The AI path (placeBuilding: full charge, instant) must be unaffected.
 */

const PID = 0;

/** A deployed Construction Yard (with the serial build queue) at tile (10,10). */
function withYardQueue(world: GameWorld, playerId = PID): number {
  const def = getBuilding("yard")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 10.5 * TILE_SIZE, y: 10.5 * TILE_SIZE }, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  return id;
}

/** Give a player full power directly so brownout never slows the drip. */
function fullPower(world: GameWorld, playerId = PID): void {
  world.players[playerId].power = { produced: 1000, consumed: 0 };
}

function countBuildings(world: GameWorld, defId: string, playerId = PID): number {
  let n = 0;
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId === defId) n++;
  }
  return n;
}

describe("FEAT-003 human manual-placement state machine (command path)", () => {
  it("queues, drips, PARKS Ready (no auto-spawn), then places once at a legal tile", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    fullPower(world);
    const sim = new Sim(world);
    const plant = getBuilding("power-plant")!; // cost 800, 6000ms

    // Queue the building through the command router (building defId -> yard queue).
    world.submit({ t: "queueProduction", building: yard, defId: "power-plant" });
    sim.step();

    // Run past the build time (6000ms ~= 360 ticks) with ample legal space.
    sim.run(500);

    // Parked READY: fully drip-charged, NOT auto-spawned.
    const ready = buildStatus(world, PID);
    expect(ready.defId).toBe("power-plant");
    expect(ready.ready).toBe(true);
    expect(ready.progress).toBe(1);
    expect(countBuildings(world, "power-plant")).toBe(0);
    expect(world.players[PID].credits).toBeCloseTo(5000 - plant.cost, 0);
    const creditsReady = world.players[PID].credits;

    // Place it at a legal tile via the command path.
    world.submit({ t: "placeReadyBuilding", playerId: PID, building: yard, defId: "power-plant", at: { tx: 13, ty: 13 } });
    sim.step();

    // Spawned, queue empty, and NOT charged again (drip total == full cost once).
    expect(countBuildings(world, "power-plant")).toBe(1);
    expect(buildStatus(world, PID).defId).toBeUndefined();
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(0);
    expect(world.players[PID].credits).toBe(creditsReady);
    expect(world.players[PID].credits).toBeCloseTo(5000 - plant.cost, 0);
  });

  it("rejects placeReadyBuilding at an illegal tile: no spawn, item stays READY", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    fullPower(world);
    const sim = new Sim(world);

    world.submit({ t: "queueProduction", building: yard, defId: "power-plant" });
    sim.run(500);
    expect(buildStatus(world, PID).ready).toBe(true);

    // Make (13,13) unbuildable, then try to place there.
    setTile(world.map, 13, 13, "water");
    const creditsBefore = world.players[PID].credits;
    world.submit({ t: "placeReadyBuilding", playerId: PID, building: yard, defId: "power-plant", at: { tx: 13, ty: 13 } });
    sim.step();

    expect(countBuildings(world, "power-plant")).toBe(0);
    const still = buildStatus(world, PID);
    expect(still.defId).toBe("power-plant");
    expect(still.ready).toBe(true);
    expect(world.players[PID].credits).toBe(creditsBefore);
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(1);
  });

  it("cancelling a READY building refunds the full drip cost and frees the queue", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    fullPower(world);
    const sim = new Sim(world);
    const plant = getBuilding("power-plant")!;

    world.submit({ t: "queueProduction", building: yard, defId: "power-plant" });
    sim.run(500);
    expect(buildStatus(world, PID).ready).toBe(true);
    expect(world.players[PID].credits).toBeCloseTo(5000 - plant.cost, 0);

    expect(cancelProduction(world, yard, 0)).toBe(true);
    expect(world.players[PID].credits).toBeCloseTo(5000, 0);
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(0);
    expect(buildStatus(world, PID).defId).toBeUndefined();
    expect(countBuildings(world, "power-plant")).toBe(0);
  });

  it("AI placeBuilding path is unaffected: instant spawn, charged exactly once", () => {
    const world = makeWorld(32, 32, 5000);
    // AI (playerId 1) owns a yard so its placeBuilding is legal and in-radius.
    const def = getBuilding("yard")!;
    const aiYard = world.ecs.create();
    world.ecs.add(aiYard, "transform", { pos: { x: 10.5 * TILE_SIZE, y: 10.5 * TILE_SIZE }, facing: 0 });
    world.ecs.add(aiYard, "buildingKind", { defId: "yard" });
    world.ecs.add(aiYard, "owner", { playerId: 1 });
    world.ecs.add(aiYard, "footprint", { w: def.footprint.w, h: def.footprint.h });
    world.ecs.add(aiYard, "production", { queue: [], progressMs: 0 });
    const sim = new Sim(world);
    const plant = getBuilding("power-plant")!;

    const before = world.players[1].credits;
    world.submit({ t: "placeBuilding", playerId: 1, defId: "power-plant", at: { tx: 13, ty: 13 } });
    sim.step();

    // Instant spawn, charged once, and never enters the READY/yard-queue flow.
    expect(countBuildings(world, "power-plant", 1)).toBe(1);
    expect(world.players[1].credits).toBe(before - plant.cost);
    expect(world.ecs.get(aiYard, "production")!.queue).toHaveLength(0);
    expect(buildStatus(world, 1).defId).toBeUndefined();

    // No extra spawn or charge on subsequent ticks.
    const after = world.players[1].credits;
    sim.run(120);
    expect(countBuildings(world, "power-plant", 1)).toBe(1);
    expect(world.players[1].credits).toBe(after);
  });

  it("is deterministic: same seed + same command stream => identical credits and entity counts", () => {
    function runFlow(seed: number): { credits: number; entities: number; plants: number } {
      const world = makeWorld(32, 32, 5000, seed);
      const yard = withYardQueue(world);
      fullPower(world);
      const sim = new Sim(world);

      world.submit({ t: "queueProduction", building: yard, defId: "power-plant" });
      sim.run(500); // drip to READY
      world.submit({ t: "placeReadyBuilding", playerId: PID, building: yard, defId: "power-plant", at: { tx: 13, ty: 13 } });
      sim.run(60);

      let entities = 0;
      for (const _ of world.ecs.query("buildingKind")) entities++;
      return {
        credits: world.players[PID].credits,
        entities,
        plants: countBuildings(world, "power-plant"),
      };
    }

    const a = runFlow(12345);
    const b = runFlow(12345);
    expect(a).toEqual(b);
    expect(a.plants).toBe(1);
  });

  it("playerYard resolves the human yard that hosts the construction queue", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = withYardQueue(world);
    expect(playerYard(world, PID)).toBe(yard);
  });
});
