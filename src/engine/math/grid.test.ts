import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../types";
import {
  bresenham,
  chebyshev,
  dirTo8,
  manhattan,
  neighbors4,
  neighbors8,
  tileToWorld,
  worldToTile,
} from "./grid";

describe("grid conversions", () => {
  it("maps world points into the right tile", () => {
    expect(worldToTile({ x: 0, y: 0 })).toEqual({ tx: 0, ty: 0 });
    expect(worldToTile({ x: TILE_SIZE - 1, y: TILE_SIZE - 1 })).toEqual({ tx: 0, ty: 0 });
    expect(worldToTile({ x: TILE_SIZE, y: TILE_SIZE })).toEqual({ tx: 1, ty: 1 });
  });

  it("tileToWorld returns the tile center", () => {
    expect(tileToWorld({ tx: 0, ty: 0 })).toEqual({ x: TILE_SIZE / 2, y: TILE_SIZE / 2 });
    expect(tileToWorld({ tx: 2, ty: 3 })).toEqual({
      x: 2.5 * TILE_SIZE,
      y: 3.5 * TILE_SIZE,
    });
  });

  it("round-trips world->tile->world center", () => {
    const c = worldToTile({ x: 100, y: 55 });
    const back = worldToTile(tileToWorld(c));
    expect(back).toEqual(c);
  });
});

describe("grid distances and neighbours", () => {
  it("chebyshev and manhattan", () => {
    expect(chebyshev({ tx: 0, ty: 0 }, { tx: 3, ty: 1 })).toBe(3);
    expect(manhattan({ tx: 0, ty: 0 }, { tx: 3, ty: 1 })).toBe(4);
  });

  it("neighbours", () => {
    expect(neighbors4({ tx: 0, ty: 0 })).toHaveLength(4);
    expect(neighbors8({ tx: 0, ty: 0 })).toHaveLength(8);
  });
});

describe("bresenham", () => {
  it("includes both endpoints", () => {
    const line = bresenham({ tx: 0, ty: 0 }, { tx: 3, ty: 0 });
    expect(line[0]).toEqual({ tx: 0, ty: 0 });
    expect(line[line.length - 1]).toEqual({ tx: 3, ty: 0 });
    expect(line).toHaveLength(4);
  });

  it("handles a single point", () => {
    expect(bresenham({ tx: 2, ty: 2 }, { tx: 2, ty: 2 })).toEqual([{ tx: 2, ty: 2 }]);
  });

  it("produces a diagonal", () => {
    const line = bresenham({ tx: 0, ty: 0 }, { tx: 2, ty: 2 });
    expect(line).toEqual([
      { tx: 0, ty: 0 },
      { tx: 1, ty: 1 },
      { tx: 2, ty: 2 },
    ]);
  });
});

describe("dirTo8", () => {
  it("maps cardinal directions", () => {
    expect(dirTo8({ x: 0, y: 0 }, { x: 1, y: 0 })).toBe(0); // east
    expect(dirTo8({ x: 0, y: 0 }, { x: 0, y: 0 })).toBe(0); // zero vector
    const south = dirTo8({ x: 0, y: 0 }, { x: 0, y: 1 });
    expect(south).toBeGreaterThanOrEqual(0);
    expect(south).toBeLessThan(8);
  });
});
