import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../types";
import { findPath, type PassableFn } from "./astar";
import { worldToTile } from "../math/grid";

/** Build a passable predicate from an ASCII grid ('#' = blocked). */
function gridPassable(rows: string[]): { passable: PassableFn; w: number; h: number } {
  const h = rows.length;
  const w = rows[0].length;
  const passable: PassableFn = (tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
    return rows[ty][tx] !== "#";
  };
  return { passable, w, h };
}

describe("A* findPath", () => {
  it("returns the goal tile center for a zero-length path", () => {
    const { passable } = gridPassable(["..."]);
    const path = findPath({ tx: 1, ty: 0 }, { tx: 1, ty: 0 }, passable);
    expect(path).toEqual([{ x: 1.5 * TILE_SIZE, y: 0.5 * TILE_SIZE }]);
  });

  it("finds a straight open path", () => {
    const { passable } = gridPassable(["....."]);
    const path = findPath({ tx: 0, ty: 0 }, { tx: 4, ty: 0 }, passable);
    expect(path).not.toBeNull();
    expect(path!).toHaveLength(4); // excludes the start tile
    expect(worldToTile(path![path!.length - 1])).toEqual({ tx: 4, ty: 0 });
  });

  it("routes around an obstacle wall", () => {
    // A vertical wall with a gap forces a detour.
    const rows = [
      ".#...",
      ".#...",
      ".#...",
      ".....",
    ];
    const { passable } = gridPassable(rows);
    const path = findPath({ tx: 0, ty: 0 }, { tx: 4, ty: 0 }, passable);
    expect(path).not.toBeNull();
    const tiles = path!.map(worldToTile);
    // Never steps onto a blocked tile.
    for (const t of tiles) expect(passable(t.tx, t.ty)).toBe(true);
    // Ends at the goal.
    expect(tiles[tiles.length - 1]).toEqual({ tx: 4, ty: 0 });
  });

  it("returns null when the goal is walled off", () => {
    const rows = [
      "..#..",
      "..#..",
      "..#..",
      "..#..",
    ];
    const { passable } = gridPassable(rows);
    const path = findPath({ tx: 0, ty: 0 }, { tx: 4, ty: 0 }, passable);
    expect(path).toBeNull();
  });

  it("returns null when an endpoint is impassable", () => {
    const { passable } = gridPassable([".#."]);
    expect(findPath({ tx: 1, ty: 0 }, { tx: 0, ty: 0 }, passable)).toBeNull();
    expect(findPath({ tx: 0, ty: 0 }, { tx: 1, ty: 0 }, passable)).toBeNull();
  });

  it("does not cut the corner between two diagonally-adjacent blocked tiles", () => {
    // Moving from (0,0) toward (1,1) must not squeeze through the blocked
    // diagonal formed by (1,0) and (0,1).
    const rows = [
      ".#",
      "#.",
    ];
    const { passable } = gridPassable(rows);
    const path = findPath({ tx: 0, ty: 0 }, { tx: 1, ty: 1 }, passable);
    expect(path).toBeNull();
  });

  it("allows a diagonal when only one flank is blocked is still disallowed; both must be open", () => {
    // One flank open, one blocked => still no corner cut.
    const rows = [
      "..",
      "#.",
    ];
    const { passable } = gridPassable(rows);
    // (0,0)->(1,1): flanks are (1,0)=open and (0,1)=blocked -> diagonal blocked,
    // but a path via (1,0) then (1,1) exists.
    const path = findPath({ tx: 0, ty: 0 }, { tx: 1, ty: 1 }, passable);
    expect(path).not.toBeNull();
    const tiles = path!.map(worldToTile);
    expect(tiles).toContainEqual({ tx: 1, ty: 0 });
    expect(tiles[tiles.length - 1]).toEqual({ tx: 1, ty: 1 });
  });

  it("is deterministic across repeated runs", () => {
    const rows = [
      "......",
      ".###..",
      "......",
      "..###.",
      "......",
    ];
    const { passable } = gridPassable(rows);
    const a = findPath({ tx: 0, ty: 0 }, { tx: 5, ty: 4 }, passable);
    const b = findPath({ tx: 0, ty: 0 }, { tx: 5, ty: 4 }, passable);
    expect(a).toEqual(b);
  });
});
