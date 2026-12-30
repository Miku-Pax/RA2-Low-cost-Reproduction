import { describe, it, expect } from "vitest";
import { type EntityId } from "../../engine/types";
import { tileToWorld, worldToTile } from "../../engine/math/grid";
import { makeWorld, setTile } from "./testutil";
import { getBuilding } from "../data";
import { createSim } from "./step";
import type { GameWorld } from "./world";

function addYard(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("yard")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

function addBarracks(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("barracks")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "barracks" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  return id;
}

function addPower(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("power-plant")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "power-plant" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

describe("sim tick order + command application", () => {
  it("advances the tick counter one per step", () => {
    const world = makeWorld();
    const sim = createSim(world);
    sim.run(10);
    expect(world.tick).toBe(10);
  });

  it("is deterministic for the same seed + command stream", () => {
    const build = () => {
      const w = makeWorld(24, 24, 5000, 99);
      addPower(w, 0, 3, 3);
      addBarracks(w, 0, 6, 6);
      setTile(w.map, 9, 9, "ore", 1000);
      return w;
    };
    const a = build();
    const b = build();
    const simA = createSim(a);
    const simB = createSim(b);
    const barracksA = a.ecs.query("production")[0];
    const barracksB = b.ecs.query("production")[0];
    a.submit({ t: "queueProduction", building: barracksA, defId: "allies-rifleman" });
    b.submit({ t: "queueProduction", building: barracksB, defId: "allies-rifleman" });
    simA.run(300);
    simB.run(300);
    expect(a.players[0].credits).toBe(b.players[0].credits);
    expect(a.ecs.query("unitKind").length).toBe(b.ecs.query("unitKind").length);
    expect(a.rng.getState()).toBe(b.rng.getState());
  });

  it("queued production spawns a unit through the full tick", () => {
    const world = makeWorld(24, 24, 5000);
    addPower(world, 0, 3, 3);
    const barracks = addBarracks(world, 0, 6, 6);
    const sim = createSim(world);
    world.submit({ t: "queueProduction", building: barracks, defId: "allies-rifleman" });
    sim.run(220);
    expect(world.ecs.query("unitKind").length).toBe(1);
  });

  it("a move command routes a unit across the map", () => {
    const world = makeWorld(24, 24);
    const sim = createSim(world);
    const unit = world.ecs.create();
    world.ecs.add(unit, "transform", { pos: tileToWorld({ tx: 2, ty: 2 }), facing: 0 });
    world.ecs.add(unit, "owner", { playerId: 0 });
    world.ecs.add(unit, "mobility", { speed: 3, domain: "land" });
    world.submit({ t: "move", units: [unit], to: tileToWorld({ tx: 18, ty: 2 }), formation: false });
    sim.run(600);
    const tile = worldToTile(world.ecs.get(unit, "transform")!.pos);
    expect(Math.abs(tile.tx - 18)).toBeLessThanOrEqual(1);
  });

  it("placeBuilding command is validated and spawns on legal ground", () => {
    const world = makeWorld(32, 32);
    addYard(world, 0, 10, 10);
    const sim = createSim(world);
    world.submit({ t: "placeBuilding", playerId: 0, defId: "power-plant", at: { tx: 14, ty: 14 } });
    sim.step();
    const built = world.ecs
      .query("buildingKind")
      .filter((e) => world.ecs.get(e, "buildingKind")!.defId === "power-plant");
    expect(built.length).toBe(1);
  });

  it("human build flow: queueProduction(building) drip-builds then PARKS Ready and places on command", () => {
    const world = makeWorld(32, 32, 5000);
    const yard = addYard(world, 0, 10, 10);
    // Yard hosts the serial building queue (as a deployed yard would).
    world.ecs.add(yard, "production", { queue: [], progressMs: 0 });
    world.players[0].power = { produced: 1000, consumed: 0 };
    const sim = createSim(world);

    let ready = 0;
    world.events.on("buildingReady", (e) => {
      if (e.defId === "power-plant" && e.playerId === 0) ready++;
    });

    // A building defId sent as queueProduction routes to the serial yard queue.
    world.submit({ t: "queueProduction", building: yard, defId: "power-plant" });
    sim.step();
    expect(world.ecs.get(yard, "production")!.queue[0]?.defId).toBe("power-plant");

    // Mid-build: no power-plant entity exists yet (still drip-charging).
    sim.run(60);
    expect(
      world.ecs.query("buildingKind").filter((e) => world.ecs.get(e, "buildingKind")!.defId === "power-plant"),
    ).toHaveLength(0);

    // Drive past completion: the finished building PARKS Ready (no auto-land).
    sim.run(500);
    expect(ready).toBe(1);
    expect(
      world.ecs.query("buildingKind").filter((e) => world.ecs.get(e, "buildingKind")!.defId === "power-plant"),
    ).toHaveLength(0);
    expect(world.ecs.get(yard, "production")!.queue[0]?.ready).toBe(true);

    // Cost drip-charged exactly once by now.
    const plant = getBuilding("power-plant")!;
    expect(world.players[0].credits).toBeCloseTo(5000 - plant.cost, 0);
    const creditsReady = world.players[0].credits;

    // The player places it via the command path: spawns, frees the queue, no 2nd charge.
    world.submit({ t: "placeReadyBuilding", playerId: 0, building: yard, defId: "power-plant", at: { tx: 14, ty: 14 } });
    sim.step();
    expect(
      world.ecs.query("buildingKind").filter((e) => world.ecs.get(e, "buildingKind")!.defId === "power-plant"),
    ).toHaveLength(1);
    expect(world.ecs.get(yard, "production")!.queue).toHaveLength(0);
    expect(world.players[0].credits).toBe(creditsReady);

    // No further spend after it lands and no repeated Ready event.
    const creditsAfter = world.players[0].credits;
    sim.run(120);
    expect(world.players[0].credits).toBe(creditsAfter);
    expect(ready).toBe(1);
  });
});
