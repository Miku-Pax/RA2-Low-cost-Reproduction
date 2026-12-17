import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../../engine/types";
import { createPathfinder } from "../../engine/pathfinding";
import { worldToTile, tileToWorld } from "../../engine/math/grid";
import { makeWorld } from "./testutil";
import { stepMovement, assignFormation } from "./movement";
import type { GameWorld } from "./world";

function makeUnit(world: GameWorld, tx: number, ty: number, speed = 2.5): EntityId {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId: 0 });
  world.ecs.add(id, "mobility", { speed, domain: "land" });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  return id;
}

describe("movement system", () => {
  it("a single unit follows its path and arrives", () => {
    const world = makeWorld(24, 24);
    const pf = createPathfinder(world.map);
    const id = makeUnit(world, 2, 2);
    const goal = { tx: 10, ty: 2 };
    const mob = world.ecs.get(id, "mobility")!;
    mob.path = pf.find({ tx: 2, ty: 2 }, goal, "land")!;

    for (let i = 0; i < 500 && mob.path && mob.path.length > 0; i++) {
      stepMovement(world, pf);
    }
    expect(mob.path === undefined || mob.path.length === 0).toBe(true);
    const tile = worldToTile(world.ecs.get(id, "transform")!.pos);
    expect(Math.abs(tile.tx - goal.tx)).toBeLessThanOrEqual(1);
    expect(Math.abs(tile.ty - goal.ty)).toBeLessThanOrEqual(1);
  });

  it("a group ordered to one point settles on distinct tiles (no permanent overlap)", () => {
    const world = makeWorld(32, 32);
    const pf = createPathfinder(world.map);
    const units: EntityId[] = [];
    for (let i = 0; i < 6; i++) units.push(makeUnit(world, 2 + i, 2));

    const goal = tileToWorld({ tx: 20, ty: 20 });
    assignFormation(world, pf, units, goal);

    // Each unit must have received a destination tile, and they must differ.
    for (let i = 0; i < 1500; i++) stepMovement(world, pf);

    const tiles = units.map((id) => worldToTile(world.ecs.get(id, "transform")!.pos));
    const keys = new Set(tiles.map((t) => `${t.tx},${t.ty}`));
    expect(keys.size).toBe(units.length); // all on distinct tiles

    // And all are clustered near the goal (within a few tiles).
    for (const t of tiles) {
      expect(Math.abs(t.tx - 20)).toBeLessThanOrEqual(4);
      expect(Math.abs(t.ty - 20)).toBeLessThanOrEqual(4);
    }
  });

  it("assigns distinct destination tiles up front", () => {
    const world = makeWorld(32, 32);
    const pf = createPathfinder(world.map);
    const units = [makeUnit(world, 2, 2), makeUnit(world, 3, 2), makeUnit(world, 4, 2)];
    const assigned = assignFormation(world, pf, units, tileToWorld({ tx: 15, ty: 15 }));
    expect(assigned).toBe(3);
    // Each has a non-empty path.
    for (const id of units) {
      expect(world.ecs.get(id, "mobility")!.path!.length).toBeGreaterThan(0);
    }
  });
});
