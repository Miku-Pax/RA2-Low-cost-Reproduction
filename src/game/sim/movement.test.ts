import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../../engine/types";
import { createPathfinder } from "../../engine/pathfinding";
import { worldToTile, tileToWorld, chebyshev } from "../../engine/math/grid";
import { makeWorld, setTile } from "./testutil";
import { stepMovement, assignFormation, setMoveGoal } from "./movement";
import type { GameWorld } from "./world";

function makeUnit(world: GameWorld, tx: number, ty: number, speed = 2.5): EntityId {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId: 0 });
  world.ecs.add(id, "mobility", { speed, domain: "land" });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  return id;
}

/** Give one unit a direct path to a goal tile and record the goal for repath. */
function sendTo(world: GameWorld, pf: ReturnType<typeof createPathfinder>, id: EntityId, goal: { tx: number; ty: number }): void {
  const from = worldToTile(world.ecs.get(id, "transform")!.pos);
  const path = pf.find(from, goal, "land")!;
  world.ecs.get(id, "mobility")!.path = path;
  setMoveGoal(world, id, goal);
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

describe("movement avoidance (RA-style pathing)", () => {
  it("routes a mover around a stationary unit parked on its straight-line path", () => {
    const world = makeWorld(24, 24);
    const pf = createPathfinder(world.map);
    const mover = makeUnit(world, 2, 12);
    // A parked (path-less) unit sitting directly on the straight-line route.
    const parked = makeUnit(world, 10, 12);
    const parkedStart = { ...world.ecs.get(parked, "transform")!.pos };

    const goal = { tx: 20, ty: 12 };
    sendTo(world, pf, mover, goal);

    for (let i = 0; i < 600; i++) stepMovement(world, pf);

    const moverTile = worldToTile(world.ecs.get(mover, "transform")!.pos);
    expect(chebyshev(moverTile, goal)).toBeLessThanOrEqual(1);
    // The mover reached the goal without permanently shoving the parked unit far.
    const parkedEnd = world.ecs.get(parked, "transform")!.pos;
    expect(Math.abs(parkedEnd.x - parkedStart.x)).toBeLessThan(TILE_SIZE * 4);
  });

  it("nudges a stationary friendly blocker off the lane so the passer gets through", () => {
    // 2-tile-wide horizontal corridor at rows 6-7; walls above and below. The
    // blocker can step onto the parallel lane to let the passer by (RA2 yield).
    const world = makeWorld(22, 13);
    for (let tx = 0; tx < 22; tx++) {
      for (let ty = 0; ty < 13; ty++) {
        if (ty !== 6 && ty !== 7) setTile(world.map, tx, ty, "rock");
      }
    }
    const pf = createPathfinder(world.map);
    const passer = makeUnit(world, 1, 6);
    const blocker = makeUnit(world, 10, 6); // idle, parked on the passer's lane
    const blockerStart = { ...world.ecs.get(blocker, "transform")!.pos };

    const goal = { tx: 20, ty: 6 };
    sendTo(world, pf, passer, goal);

    for (let i = 0; i < 1500; i++) stepMovement(world, pf);

    // The passer advanced well past the blocker's original tile.
    const passerTile = worldToTile(world.ecs.get(passer, "transform")!.pos);
    expect(passerTile.tx).toBeGreaterThan(10);
    // The blocker got nudged aside (moved from where it was parked).
    const blockerEnd = world.ecs.get(blocker, "transform")!.pos;
    const blockerMoved =
      Math.abs(blockerEnd.x - blockerStart.x) > 1 || Math.abs(blockerEnd.y - blockerStart.y) > 1;
    expect(blockerMoved).toBe(true);
  });

  it("a dense group through a 1-2 tile gap all settle on distinct tiles with none permanently stuck", () => {
    // A vertical wall at column 10 with a 2-tile gap at rows 11-12.
    const world = makeWorld(28, 24);
    for (let ty = 0; ty < 24; ty++) {
      if (ty !== 11 && ty !== 12) setTile(world.map, 10, ty, "rock");
    }
    const pf = createPathfinder(world.map);
    const units: EntityId[] = [];
    for (let i = 0; i < 6; i++) units.push(makeUnit(world, 3 + (i % 3), 10 + Math.floor(i / 3)));

    assignFormation(world, pf, units, tileToWorld({ tx: 22, ty: 12 }));

    for (let i = 0; i < 2500; i++) stepMovement(world, pf);

    const tiles = units.map((id) => worldToTile(world.ecs.get(id, "transform")!.pos));
    // No two units permanently overlap.
    const keys = new Set(tiles.map((t) => `${t.tx},${t.ty}`));
    expect(keys.size).toBe(units.length);
    // Every unit crossed to the far side of the wall (made it through the gap).
    for (const t of tiles) {
      expect(t.tx).toBeGreaterThan(10);
    }
    // None remain with an unmade path indefinitely (all paths resolved).
    for (const id of units) {
      const p = world.ecs.get(id, "mobility")!.path;
      expect(p === undefined || p.length === 0).toBe(true);
    }
  });

  it("stuck recovery is deterministic: same seed + commands yield identical final positions", () => {
    function run(seed: number): { x: number; y: number }[] {
      // Crowd several units toward a single tile through a tight gap so recovery
      // (which uses world.rng) actually fires.
      const world = makeWorld(24, 20, 5000, seed);
      for (let ty = 0; ty < 20; ty++) {
        if (ty !== 9 && ty !== 10) setTile(world.map, 12, ty, "rock");
      }
      const pf = createPathfinder(world.map);
      const units: EntityId[] = [];
      for (let i = 0; i < 5; i++) units.push(makeUnit(world, 3 + (i % 2), 8 + Math.floor(i / 2)));
      assignFormation(world, pf, units, tileToWorld({ tx: 20, ty: 10 }));
      for (let i = 0; i < 1500; i++) stepMovement(world, pf);
      return units.map((id) => {
        const p = world.ecs.get(id, "transform")!.pos;
        return { x: p.x, y: p.y };
      });
    }

    const a = run(12345);
    const b = run(12345);
    expect(b).toEqual(a);
    // Different seed should be allowed to diverge but must still resolve; sanity
    // check that the run actually did something (units moved off the start col).
    expect(a.some((p) => worldToTile(p).tx > 12)).toBe(true);
  });
});
