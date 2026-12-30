import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../../engine/types";
import { createFog } from "../../engine/map/fog";
import { makeWorld, setTile } from "../sim/testutil";
import { getBuilding } from "../data";
import type { GameWorld } from "../sim/world";
import {
  footprintOriginFromWorld,
  placementOrigin,
  canPlaceForView,
} from "./placement";

/**
 * FEAT-004: pure placement helpers for the manual building-placement UI. These
 * cover the mouse-world-point -> footprint origin math (across footprint sizes)
 * and the combined view-legality predicate (green on a legal tile, red for each
 * failing condition), all without a canvas or DOM.
 */

/** Spawn a Construction Yard for a player at an origin tile. */
function spawnYard(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("yard")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", {
    pos: { x: (tx + def.footprint.w / 2) * TILE_SIZE, y: (ty + def.footprint.h / 2) * TILE_SIZE },
    facing: 0,
  });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

/** Reveal a rectangle of tiles for a player on the fog. */
function revealRect(
  fog: ReturnType<typeof createFog>,
  playerId: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      fog.reveal(playerId, tx, ty, 0);
    }
  }
}

describe("footprintOriginFromWorld (mouse -> footprint origin tile)", () => {
  it("centres a 1x1 footprint on the tile under the cursor", () => {
    // Cursor in the middle of tile (5,5).
    const pt = { x: 5.5 * TILE_SIZE, y: 5.5 * TILE_SIZE };
    expect(footprintOriginFromWorld(pt, { w: 1, h: 1 })).toEqual({ tx: 5, ty: 5 });
  });

  it("centres a 2x2 footprint so the cursor sits at its centre", () => {
    // Cursor at the shared corner of tiles (5,5): a 2x2 centred there has
    // origin (4,4) so tiles (4,4),(5,4),(4,5),(5,5) surround the cursor.
    const pt = { x: 5 * TILE_SIZE, y: 5 * TILE_SIZE };
    expect(footprintOriginFromWorld(pt, { w: 2, h: 2 })).toEqual({ tx: 4, ty: 4 });
  });

  it("centres a 3x3 footprint under the cursor tile", () => {
    const pt = { x: 10.5 * TILE_SIZE, y: 7.5 * TILE_SIZE };
    expect(footprintOriginFromWorld(pt, { w: 3, h: 3 })).toEqual({ tx: 9, ty: 6 });
  });

  it("handles a non-square footprint", () => {
    const pt = { x: 8 * TILE_SIZE, y: 8 * TILE_SIZE };
    expect(footprintOriginFromWorld(pt, { w: 2, h: 4 })).toEqual({ tx: 7, ty: 6 });
  });

  it("is zoom-independent (operates on world coordinates)", () => {
    // Same world point yields the same origin regardless of camera zoom, since
    // the caller has already converted screen -> world.
    const pt = { x: 12.5 * TILE_SIZE, y: 3.5 * TILE_SIZE };
    expect(footprintOriginFromWorld(pt, { w: 1, h: 1 })).toEqual({ tx: 12, ty: 3 });
  });

  it("placementOrigin resolves a real building footprint, undefined for unknown", () => {
    const pt = { x: 6.5 * TILE_SIZE, y: 6.5 * TILE_SIZE };
    const def = getBuilding("power-plant")!;
    expect(placementOrigin("power-plant", pt)).toEqual(
      footprintOriginFromWorld(pt, def.footprint),
    );
    expect(placementOrigin("not-a-building", pt)).toBeUndefined();
  });
});

describe("canPlaceForView (green/red predicate)", () => {
  const pid = 0;
  const defId = "power-plant";

  function setup(): { world: GameWorld; fog: ReturnType<typeof createFog> } {
    const world = makeWorld(32, 32, 5000);
    spawnYard(world, pid, 10, 10);
    const fog = createFog(32, 32);
    // Reveal a wide area around the base so fog is not the limiting factor.
    revealRect(fog, pid, 0, 0, 31, 31);
    return { world, fog };
  }

  it("is GREEN on a buildable, in-radius, non-fog, non-overlapping tile", () => {
    const { world, fog } = setup();
    const at = { tx: 14, ty: 10 };
    expect(canPlaceForView(world, fog, pid, defId, at)).toBe(true);
  });

  it("is RED on water terrain", () => {
    const { world, fog } = setup();
    const def = getBuilding(defId)!;
    const at = { tx: 14, ty: 10 };
    // Make one footprint tile water.
    setTile(world.map, at.tx, at.ty, "water");
    expect(def.footprint.w).toBeGreaterThan(0);
    expect(canPlaceForView(world, fog, pid, defId, at)).toBe(false);
  });

  it("is RED on rock terrain", () => {
    const { world, fog } = setup();
    const at = { tx: 14, ty: 10 };
    setTile(world.map, at.tx, at.ty, "rock");
    expect(canPlaceForView(world, fog, pid, defId, at)).toBe(false);
  });

  it("is RED when the footprint overlaps an existing building", () => {
    const { world, fog } = setup();
    // The yard sits at origin (10,10); placing on top of it overlaps.
    expect(canPlaceForView(world, fog, pid, defId, { tx: 10, ty: 10 })).toBe(false);
  });

  it("is RED outside the build radius of any yard", () => {
    const { world, fog } = setup();
    // Far from the yard at (10,10); BUILD_RADIUS_TILES is 12.
    expect(canPlaceForView(world, fog, pid, defId, { tx: 30, ty: 30 })).toBe(false);
  });

  it("is RED on a fogged (unrevealed) tile even when the sim would allow it", () => {
    const world = makeWorld(32, 32, 5000);
    spawnYard(world, pid, 10, 10);
    const fog = createFog(32, 32);
    // Reveal everything EXCEPT the target footprint so only fog fails.
    revealRect(fog, pid, 0, 0, 31, 31);
    const at = { tx: 14, ty: 10 };
    // The sim alone would allow it...
    const fogAll = createFog(32, 32);
    revealRect(fogAll, pid, 0, 0, 31, 31);
    expect(canPlaceForView(world, fogAll, pid, defId, at)).toBe(true);
    // ...but a fog with the target tiles unrevealed makes it red.
    const fogNone = createFog(32, 32);
    expect(canPlaceForView(world, fogNone, pid, defId, at)).toBe(false);
  });

  it("accepts explored-but-not-currently-visible tiles (RA2 reveal rule)", () => {
    const world = makeWorld(32, 32, 5000);
    spawnYard(world, pid, 10, 10);
    const fog = createFog(32, 32);
    const at = { tx: 14, ty: 10 };
    // Reveal then clear the frame: tiles stay explored but not visible.
    revealRect(fog, pid, 0, 0, 31, 31);
    fog.clearFrame();
    const def = getBuilding(defId)!;
    expect(fog.visible(pid, at.tx, at.ty)).toBe(false);
    expect(fog.explored(pid, at.tx, at.ty)).toBe(true);
    expect(def.footprint.w).toBeGreaterThan(0);
    expect(canPlaceForView(world, fog, pid, defId, at)).toBe(true);
  });
});
