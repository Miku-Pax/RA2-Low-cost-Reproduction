import { describe, it, expect } from "vitest";
import type { Player, TerrainKind, TileCoord } from "../../engine/types";
import { tileToWorld } from "../../engine/math/grid";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "../sim/world";
import { getBuilding, getUnit } from "../data";
import { DIFFICULTY, HARD_CREDIT_TRICKLE } from "./build-order";
import { planEconomy } from "./economy";
import { visibleEnemies, myArmy } from "./knowledge";
import {
  createScoutMemory,
  seedCandidates,
  believedEnemyBase,
  planScout,
} from "./scout";
import { createMilitaryMemory, planMilitary } from "./military";
import type { EntityId } from "../../engine/types";

/** A 40x40 all-land map with two spawns, regrowth off. */
function map40(spawns: TileCoord[] = [{ tx: 5, ty: 5 }, { tx: 34, ty: 34 }]): TileMap {
  const w = 40;
  const h = 40;
  const terrain: TerrainKind[] = new Array(w * h).fill("land");
  const resources: number[] = new Array(w * h).fill(0);
  return new TileMap(
    { name: "t", width: w, height: h, terrain, resources, spawns },
    { enabled: false, amountPerTick: 0, intervalTicks: 1, maxAmount: 0 },
  );
}

function twoPlayers(credits = 5000): Player[] {
  return [
    {
      id: 0,
      kind: "human",
      faction: "allies",
      credits,
      power: { produced: 0, consumed: 0 },
      color: "#3b6",
      defeated: false,
      teamId: 0,
    },
    {
      id: 1,
      kind: "ai",
      faction: "soviets",
      credits,
      power: { produced: 0, consumed: 0 },
      color: "#b33",
      defeated: false,
      teamId: 1,
    },
  ];
}

function world(credits = 5000, spawns?: TileCoord[]): GameWorld {
  return new GameWorld({ seed: 7, map: map40(spawns), players: twoPlayers(credits) });
}

/** Add a building with the usual components for player `pid` at a tile. */
function addBuilding(w: GameWorld, pid: number, defId: string, tx: number, ty: number): EntityId {
  const def = getBuilding(defId)!;
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  w.ecs.add(id, "buildingKind", { defId });
  w.ecs.add(id, "owner", { playerId: pid });
  w.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  w.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  w.ecs.add(id, "vision", { range: def.vision });
  if (def.produces && def.produces.length > 0) {
    w.ecs.add(id, "production", { queue: [], progressMs: 0 });
  }
  return id;
}

/** Add a unit with transform/owner/vision (and weapon if the def has one). */
function addUnit(w: GameWorld, pid: number, defId: string, tx: number, ty: number): EntityId {
  const def = getUnit(defId)!;
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  w.ecs.add(id, "unitKind", { defId });
  w.ecs.add(id, "owner", { playerId: pid });
  w.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  w.ecs.add(id, "vision", { range: def.vision });
  w.ecs.add(id, "mobility", { speed: def.speed, domain: "land" });
  if (def.weapon) w.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  return id;
}

describe("ai economy planning", () => {
  it("builds a power plant before brownout when spare power is thin", () => {
    const w = world(5000);
    // Yard + a consuming refinery, but no power plant -> negative headroom.
    addBuilding(w, 1, "yard", 20, 20);
    addBuilding(w, 1, "ore-refinery", 24, 20);
    w.players[1].power = { produced: 0, consumed: 50 };
    const cmds = planEconomy(w, 1, "soviets", DIFFICULTY.normal);
    const power = cmds.find((c) => c.t === "placeBuilding" && c.defId === "power-plant");
    expect(power).toBeTruthy();
  });

  it("does not emit commands it cannot afford", () => {
    const w = world(0); // no money
    addBuilding(w, 1, "yard", 20, 20);
    w.players[1].power = { produced: 0, consumed: 50 };
    const cmds = planEconomy(w, 1, "soviets", DIFFICULTY.normal);
    expect(cmds.filter((c) => c.t === "placeBuilding")).toHaveLength(0);
  });

  it("queues harvesters from a war factory once a refinery exists", () => {
    const w = world(5000);
    addBuilding(w, 1, "yard", 20, 20);
    addBuilding(w, 1, "power-plant", 24, 20);
    addBuilding(w, 1, "ore-refinery", 20, 24);
    const factory = addBuilding(w, 1, "war-factory", 24, 24);
    w.players[1].power = { produced: 100, consumed: 50 };
    const cmds = planEconomy(w, 1, "soviets", DIFFICULTY.normal);
    const harv = cmds.find(
      (c) => c.t === "queueProduction" && c.building === factory && c.defId === "soviets-ore-crawler",
    );
    expect(harv).toBeTruthy();
  });
});

describe("ai scouting + fog belief", () => {
  it("seeds enemy-base candidates from spawns, excluding our own", () => {
    const w = world(5000, [{ tx: 5, ty: 5 }, { tx: 34, ty: 34 }]);
    addBuilding(w, 1, "yard", 34, 34); // our base near spawn 2
    const mem = createScoutMemory();
    seedCandidates(w, 1, mem);
    // Only the far spawn (5,5) should remain as an enemy candidate.
    expect(mem.candidates).toHaveLength(1);
    expect(mem.candidates[0]).toEqual({ tx: 5, ty: 5 });
    const believed = believedEnemyBase(mem);
    expect(believed).toEqual(tileToWorld({ tx: 5, ty: 5 }));
  });

  it("only confirms the enemy base when a unit can actually see it (fog)", () => {
    const w = world(5000, [{ tx: 5, ty: 5 }, { tx: 34, ty: 34 }]);
    addBuilding(w, 1, "yard", 34, 34);
    // Enemy yard far away, out of any of our vision.
    addBuilding(w, 0, "yard", 5, 5);
    const mem = createScoutMemory();
    planScout(w, 1, mem);
    expect(mem.confirmed).toBeUndefined();

    // Put a scout right next to the enemy yard; now it is visible and confirmed.
    addUnit(w, 1, "soviets-scout", 6, 6);
    planScout(w, 1, mem);
    expect(mem.confirmed).toBeDefined();
  });

  it("visibleEnemies returns only enemies within our vision", () => {
    const w = world(5000);
    addUnit(w, 1, "soviets-scout", 20, 20); // vision 8 tiles
    addUnit(w, 0, "allies-rifleman", 22, 20); // ~2 tiles away: visible
    addUnit(w, 0, "allies-rifleman", 2, 2); // far away: hidden
    const seen = visibleEnemies(w, 1);
    expect(seen).toHaveLength(1);
  });
});

describe("ai military", () => {
  it("defends: when an enemy is near the base, issues an attack with the army", () => {
    const w = world(5000);
    addBuilding(w, 1, "yard", 20, 20);
    addBuilding(w, 1, "power-plant", 24, 20);
    addBuilding(w, 1, "barracks", 20, 24);
    const defender = addUnit(w, 1, "soviets-trooper", 21, 21);
    // Enemy right on the doorstep, within our vision.
    addUnit(w, 0, "allies-rifleman", 22, 22);
    const mem = createMilitaryMemory();
    const scout = createScoutMemory();
    const cmds = planMilitary(w, 1, "soviets", DIFFICULTY.normal, mem, scout);
    const atk = cmds.find((c) => c.t === "attack");
    expect(atk).toBeTruthy();
    expect(atk && "units" in atk && atk.units.includes(defender)).toBe(true);
    expect(mem.attacking).toBe(false); // not launching an away-wave while defending
  });

  it("launches an attack wave once the army meets the difficulty target", () => {
    const w = world(5000, [{ tx: 5, ty: 5 }, { tx: 34, ty: 34 }]);
    addBuilding(w, 1, "yard", 34, 34);
    // Field exactly the Easy army target (4) of combat units.
    for (let i = 0; i < DIFFICULTY.easy.armyTarget; i++) {
      addUnit(w, 1, "soviets-trooper", 34 + (i % 3), 30 + Math.floor(i / 3));
    }
    const mem = createMilitaryMemory();
    const scout = createScoutMemory();
    seedCandidates(w, 1, scout);
    const cmds = planMilitary(w, 1, "soviets", DIFFICULTY.easy, mem, scout);
    const wave = cmds.find((c) => c.t === "attackMove");
    expect(wave).toBeTruthy();
    expect(mem.attacking).toBe(true);
    expect(mem.firstAttackTick).toBe(w.tick);
  });

  it("retreats a wave that has been ground down below the floor", () => {
    const w = world(5000);
    addBuilding(w, 1, "yard", 20, 20);
    const a = addUnit(w, 1, "soviets-trooper", 20, 22);
    const b = addUnit(w, 1, "soviets-trooper", 21, 22);
    const mem = createMilitaryMemory();
    const scout = createScoutMemory();
    // Simulate an in-progress wave launched at full strength, then losses.
    mem.attacking = true;
    mem.wave = [a, b];
    mem.launchStrength = 100000; // pretend launch strength was huge
    const cmds = planMilitary(w, 1, "soviets", DIFFICULTY.normal, mem, scout);
    const retreat = cmds.find((c) => c.t === "move");
    expect(retreat).toBeTruthy();
    expect(mem.attacking).toBe(false);
  });
});

describe("ai difficulty + handicap", () => {
  it("only Hard carries a credit trickle, and it equals the documented value", () => {
    expect(DIFFICULTY.easy.creditTrickle).toBe(0);
    expect(DIFFICULTY.normal.creditTrickle).toBe(0);
    expect(DIFFICULTY.hard.creditTrickle).toBe(HARD_CREDIT_TRICKLE);
  });

  it("Hard masses a larger army target and bigger queues than Easy", () => {
    expect(DIFFICULTY.hard.armyTarget).toBeGreaterThan(DIFFICULTY.easy.armyTarget);
    expect(DIFFICULTY.hard.maxQueuePerBuilding).toBeGreaterThanOrEqual(
      DIFFICULTY.easy.maxQueuePerBuilding,
    );
    expect(DIFFICULTY.easy.cadenceMs).toBeGreaterThan(DIFFICULTY.hard.cadenceMs);
  });
});

describe("knowledge: army excludes non-combat roles", () => {
  it("harvesters and MCVs are not counted as army", () => {
    const w = world(5000);
    addUnit(w, 1, "soviets-trooper", 10, 10);
    // Harvester + MCV should be excluded from myArmy.
    const harv = w.ecs.create();
    w.ecs.add(harv, "transform", { pos: tileToWorld({ tx: 11, ty: 10 }), facing: 0 });
    w.ecs.add(harv, "unitKind", { defId: "soviets-ore-crawler" });
    w.ecs.add(harv, "owner", { playerId: 1 });
    w.ecs.add(harv, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
    addUnit(w, 1, "base-crawler", 12, 10);
    expect(myArmy(w, 1)).toHaveLength(1);
  });
});
