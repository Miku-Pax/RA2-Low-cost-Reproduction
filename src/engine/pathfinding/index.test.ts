import { describe, it, expect } from "vitest";
import { TileMap } from "../map/tilemap";
import { worldToTile } from "../math/grid";
import { createPathfinder } from "./index";

function makeMap(): TileMap {
  // 5x3; a rock wall at column 2 rows 0-1 forcing a detour through (2,2).
  return new TileMap({
    name: "pf",
    width: 5,
    height: 3,
    terrain: [
      "land", "land", "rock", "land", "land",
      "land", "land", "rock", "land", "land",
      "land", "land", "land", "land", "water",
    ],
    resources: new Array(15).fill(0),
    spawns: [],
  });
}

describe("GridPathfinder facade", () => {
  it("finds a land path around a rock wall", () => {
    const pf = createPathfinder(makeMap());
    const path = pf.find({ tx: 0, ty: 0 }, { tx: 4, ty: 0 }, "land");
    expect(path).not.toBeNull();
    const tiles = path!.map(worldToTile);
    expect(tiles[tiles.length - 1]).toEqual({ tx: 4, ty: 0 });
    // Must pass through the gap row at (2,2).
    expect(tiles).toContainEqual({ tx: 2, ty: 2 });
  });

  it("respects the movement domain", () => {
    const pf = createPathfinder(makeMap());
    // Water unit cannot path onto land tiles.
    expect(pf.find({ tx: 0, ty: 0 }, { tx: 4, ty: 2 }, "water")).toBeNull();
  });

  it("builds a flow field toward a goal", () => {
    const pf = createPathfinder(makeMap());
    const field = pf.flowField({ tx: 4, ty: 0 }, "land");
    const d = field.dirAt(0, 0);
    expect(d.x !== 0 || d.y !== 0).toBe(true);
  });
});
