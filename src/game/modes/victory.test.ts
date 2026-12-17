import { describe, it, expect } from "vitest";
import type { Player, TerrainKind, TileCoord } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "../sim/world";
import { getUnit } from "../data";
import {
  buildingCount,
  evaluateMatch,
  hasMcv,
  hasProduction,
  isDefeated,
  didPlayerWin,
} from "./victory";

/** Small all-land map for headless victory tests. */
function flatMap(): TileMap {
  const w = 12;
  const h = 12;
  const terrain: TerrainKind[] = new Array(w * h).fill("land");
  const resources: number[] = new Array(w * h).fill(0);
  return new TileMap(
    { name: "flat", width: w, height: h, terrain, resources, spawns: [] },
    { enabled: false, amountPerTick: 0, intervalTicks: 1, maxAmount: 0 },
  );
}

function twoPlayers(): Player[] {
  return [
    { id: 0, kind: "human", faction: "allies", credits: 0, power: { produced: 0, consumed: 0 }, color: "#00f", defeated: false, teamId: 0 },
    { id: 1, kind: "ai", faction: "soviets", credits: 0, power: { produced: 0, consumed: 0 }, color: "#f00", defeated: false, teamId: 1 },
  ];
}

function makeWorld(players: Player[] = twoPlayers()): GameWorld {
  return new GameWorld({ seed: 1, map: flatMap(), players });
}

/** Spawn a building entity for a player. */
function addBuilding(world: GameWorld, playerId: number, defId: string, at: TileCoord): number {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: world.map.tileToWorld(at), facing: 0 });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: 100, max: 100, armor: "building" });
  world.ecs.add(id, "footprint", { w: 2, h: 2 });
  return id;
}

/** Spawn an MCV entity for a player. */
function addMcv(world: GameWorld, playerId: number, at: TileCoord): number {
  const def = getUnit("base-crawler")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: world.map.tileToWorld(at), facing: 0 });
  world.ecs.add(id, "unitKind", { defId: "base-crawler" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  return id;
}

describe("victory: defeat detection", () => {
  it("a player with a building is not defeated", () => {
    const world = makeWorld();
    addBuilding(world, 0, "yard", { tx: 3, ty: 3 });
    expect(isDefeated(world, 0)).toBe(false);
    expect(buildingCount(world, 0)).toBe(1);
  });

  it("a player with no buildings but an undeployed MCV is not defeated", () => {
    const world = makeWorld();
    addMcv(world, 0, { tx: 3, ty: 3 });
    expect(buildingCount(world, 0)).toBe(0);
    expect(hasMcv(world, 0)).toBe(true);
    expect(isDefeated(world, 0)).toBe(false);
  });

  it("a player with no buildings and no MCV is defeated", () => {
    const world = makeWorld();
    expect(isDefeated(world, 0)).toBe(true);
  });

  it("hasProduction reflects producing buildings only", () => {
    const world = makeWorld();
    addBuilding(world, 0, "power-plant", { tx: 2, ty: 2 }); // no produces
    expect(hasProduction(world, 0)).toBe(false);
    addBuilding(world, 0, "barracks", { tx: 5, ty: 5 }); // produces infantry
    expect(hasProduction(world, 0)).toBe(true);
  });
});

describe("victory: match evaluation", () => {
  it("is ongoing while both teams have structures", () => {
    const world = makeWorld();
    addBuilding(world, 0, "yard", { tx: 2, ty: 2 });
    addBuilding(world, 1, "yard", { tx: 8, ty: 8 });
    const status = evaluateMatch(world);
    expect(status.outcome).toBe("ongoing");
    expect(status.survivors.sort()).toEqual([0, 1]);
  });

  it("declares a winner when one team loses everything", () => {
    const world = makeWorld();
    const p0yard = addBuilding(world, 0, "yard", { tx: 2, ty: 2 });
    addBuilding(world, 1, "yard", { tx: 8, ty: 8 });
    void p0yard;
    // Player 1 loses its only building -> player 0 wins.
    const enemyYard = world.ecs.query("buildingKind", "owner").find((e) => world.ecs.get(e, "owner")!.playerId === 1)!;
    world.ecs.destroy(enemyYard);
    const status = evaluateMatch(world);
    expect(status.outcome).toBe("win");
    expect(status.winnerTeamId).toBe(0);
    expect(status.newlyDefeated).toContain(1);
    expect(didPlayerWin(status, 0, world)).toBe(true);
    expect(didPlayerWin(status, 1, world)).toBe(false);
    expect(world.players[1].defeated).toBe(true);
  });

  it("reports a draw when the last two teams die on the same pass", () => {
    const world = makeWorld();
    // Neither player has any building or MCV.
    const status = evaluateMatch(world);
    expect(status.outcome).toBe("draw");
    expect(status.survivors).toHaveLength(0);
  });

  it("allied players (same teamId) do not fight each other for the win", () => {
    const players: Player[] = [
      { id: 0, kind: "human", faction: "allies", credits: 0, power: { produced: 0, consumed: 0 }, color: "#00f", defeated: false, teamId: 0 },
      { id: 1, kind: "ai", faction: "allies", credits: 0, power: { produced: 0, consumed: 0 }, color: "#0ff", defeated: false, teamId: 0 },
      { id: 2, kind: "ai", faction: "soviets", credits: 0, power: { produced: 0, consumed: 0 }, color: "#f00", defeated: false, teamId: 1 },
    ];
    const world = makeWorld(players);
    addBuilding(world, 0, "yard", { tx: 2, ty: 2 });
    addBuilding(world, 1, "yard", { tx: 4, ty: 4 });
    // Enemy team 1 has nothing -> team 0 wins even though two players survive.
    const status = evaluateMatch(world);
    expect(status.outcome).toBe("win");
    expect(status.winnerTeamId).toBe(0);
    expect(status.survivors.sort()).toEqual([0, 1]);
  });

  it("neutral players never count toward the win condition", () => {
    const players: Player[] = [
      { id: 0, kind: "human", faction: "allies", credits: 0, power: { produced: 0, consumed: 0 }, color: "#00f", defeated: false, teamId: 0 },
      { id: 1, kind: "neutral", faction: "soviets", credits: 0, power: { produced: 0, consumed: 0 }, color: "#999", defeated: false, teamId: 9 },
    ];
    const world = makeWorld(players);
    addBuilding(world, 0, "yard", { tx: 2, ty: 2 });
    const status = evaluateMatch(world);
    // Only the human survives among contenders -> win for team 0.
    expect(status.outcome).toBe("win");
    expect(status.winnerTeamId).toBe(0);
    expect(world.players[1].defeated).toBe(false);
  });
});
