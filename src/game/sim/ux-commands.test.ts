import { describe, it, expect } from "vitest";
import type { EntityId } from "../../engine/types";
import { TILE_SIZE } from "../../engine/types";
import { makeWorld } from "./testutil";
import { createSim } from "./step";
import { getBuilding, getUnit } from "../data";
import { getStance } from "./combat";
import { isRepairing } from "./repair";
import { queueProduction, rallyPoint, setRallyPoint } from "./production";

function spawnFactory(w: ReturnType<typeof makeWorld>, playerId: number): EntityId {
  const def = getBuilding("war-factory")!;
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { x: 6 * TILE_SIZE, y: 6 * TILE_SIZE }, facing: 0 });
  w.ecs.add(id, "buildingKind", { defId: "war-factory" });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  w.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  w.ecs.add(id, "production", { queue: [], progressMs: 0 });
  return id;
}

function spawnUnit(w: ReturnType<typeof makeWorld>, playerId: number): EntityId {
  const def = getUnit("allies-hunter-tank")!;
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { x: 48, y: 48 }, facing: 0 });
  w.ecs.add(id, "unitKind", { defId: "allies-hunter-tank" });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  w.ecs.add(id, "mobility", { speed: def.speed, domain: "land" });
  w.ecs.add(id, "weapon", { defId: "allies-hunter-tank", cooldownMs: 0 });
  return id;
}

describe("setStance command (UX item 10 — stances)", () => {
  it("applies the requested stance to the units", () => {
    const w = makeWorld();
    const sim = createSim(w);
    const u = spawnUnit(w, 0);
    w.submit({ t: "setStance", units: [u], stance: "guard" });
    sim.step();
    expect(getStance(w, u)).toBe("guard");
    w.submit({ t: "setStance", units: [u], stance: "holdFire" });
    sim.step();
    expect(getStance(w, u)).toBe("holdFire");
  });
});

describe("sellBuilding command (UX item 10 — sell)", () => {
  it("destroys the building and refunds through the sim", () => {
    const w = makeWorld(16, 16, 0);
    const sim = createSim(w);
    const f = spawnFactory(w, 0);
    w.submit({ t: "sellBuilding", building: f });
    sim.step();
    expect(w.ecs.alive(f)).toBe(false);
    expect(w.players[0].credits).toBeGreaterThan(0);
  });
});

describe("toggleRepair command (UX item 10 — repair)", () => {
  it("flags a damaged selection for repair via the sim", () => {
    const w = makeWorld(16, 16, 5000);
    const sim = createSim(w);
    const f = spawnFactory(w, 0);
    w.ecs.get(f, "health")!.hp = 100;
    w.submit({ t: "toggleRepair", entities: [f] });
    sim.step();
    expect(isRepairing(w, f)).toBe(true);
  });
});

describe("rally points (UX item 3)", () => {
  it("setRally command stores a building's rally point", () => {
    const w = makeWorld();
    const sim = createSim(w);
    const f = spawnFactory(w, 0);
    w.submit({ t: "setRally", building: f, to: { x: 300, y: 320 } });
    sim.step();
    expect(rallyPoint(w, f)).toEqual({ x: 300, y: 320 });
  });

  it("sends a freshly produced unit toward the rally point", () => {
    const w = makeWorld(24, 24, 20000);
    const sim = createSim(w);
    const f = spawnFactory(w, 0);
    // Give the base ample power so production runs at full speed.
    const pp = w.ecs.create();
    w.ecs.add(pp, "transform", { pos: { x: 2 * TILE_SIZE, y: 2 * TILE_SIZE }, facing: 0 });
    w.ecs.add(pp, "buildingKind", { defId: "advanced-power-plant" });
    w.ecs.add(pp, "owner", { playerId: 0 });
    w.ecs.add(pp, "health", { hp: 600, max: 600, armor: "building" });
    setRallyPoint(w, f, { x: 15 * TILE_SIZE, y: 15 * TILE_SIZE });
    queueProduction(w, f, "allies-scout-buggy");
    // Run enough ticks for the buggy to finish (5s build @ 60Hz ~= 300 ticks)
    // plus travel time toward the rally point.
    sim.run(600);
    const produced = w.ecs
      .query("unitKind", "owner", "mobility")
      .filter((id) => w.ecs.get(id, "unitKind")!.defId === "allies-scout-buggy");
    expect(produced.length).toBeGreaterThan(0);
    // The unit has moved off its spawn tile toward the rally (x grows).
    const tf = w.ecs.get(produced[0], "transform")!;
    expect(tf.pos.x).toBeGreaterThan(6 * TILE_SIZE);
  });
});
