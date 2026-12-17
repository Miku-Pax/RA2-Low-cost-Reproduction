import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../types";
import { TileMap } from "./tilemap";
import type { MapFileFormat } from "./format";
import { DEFAULT_REGROWTH } from "./terrain";

const SAMPLE: MapFileFormat = {
  version: 1,
  name: "test",
  width: 4,
  height: 3,
  rows: [
    ".o~#",
    "..==",
    "~~..",
  ],
  resources: [[1, 0, 300]],
};

describe("TileMap terrain and passability", () => {
  const map = new TileMap({
    name: SAMPLE.name,
    width: SAMPLE.width,
    height: SAMPLE.height,
    terrain: [
      "land",
      "ore",
      "water",
      "rock",
      "land",
      "land",
      "road",
      "road",
      "water",
      "water",
      "land",
      "land",
    ],
    resources: [0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    spawns: [],
  });

  it("reads terrain, treating out-of-bounds as rock", () => {
    expect(map.terrainAt(0, 0)).toBe("land");
    expect(map.terrainAt(1, 0)).toBe("ore");
    expect(map.terrainAt(3, 0)).toBe("rock");
    expect(map.terrainAt(-1, 0)).toBe("rock");
    expect(map.terrainAt(99, 99)).toBe("rock");
  });

  it("passability respects terrain and domain", () => {
    expect(map.passable(0, 0, "land")).toBe(true); // land
    expect(map.passable(0, 0, "water")).toBe(false);
    expect(map.passable(2, 0, "water")).toBe(true); // water
    expect(map.passable(2, 0, "land")).toBe(false);
    expect(map.passable(3, 0, "land")).toBe(false); // rock
    expect(map.passable(3, 0, "water")).toBe(false);
    expect(map.passable(1, 0, "land")).toBe(true); // ore sits on land
    expect(map.passable(-1, -1, "land")).toBe(false); // out of bounds
  });
});

describe("TileMap resources and harvest", () => {
  function freshMap() {
    return new TileMap({
      name: "r",
      width: 2,
      height: 1,
      terrain: ["ore", "land"],
      resources: [100, 0],
      spawns: [],
    });
  }

  it("reports resource amounts", () => {
    const map = freshMap();
    expect(map.resourceAt(0, 0)).toBe(100);
    expect(map.resourceAt(1, 0)).toBe(0);
    expect(map.resourceAt(99, 0)).toBe(0);
  });

  it("harvest never takes more than remains and depletes the tile", () => {
    const map = freshMap();
    expect(map.harvest(0, 0, 30)).toBe(30);
    expect(map.resourceAt(0, 0)).toBe(70);
    expect(map.harvest(0, 0, 1000)).toBe(70); // clamped to remaining
    expect(map.resourceAt(0, 0)).toBe(0);
    expect(map.harvest(0, 0, 10)).toBe(0); // empty
    expect(map.harvest(0, 0, -5)).toBe(0); // non-positive
  });
});

describe("TileMap regrowth", () => {
  it("regrows non-empty resource tiles up to the cap, per interval", () => {
    const map = new TileMap(
      {
        name: "g",
        width: 1,
        height: 1,
        terrain: ["ore"],
        resources: [10],
        spawns: [],
      },
      { enabled: true, amountPerTick: 5, intervalTicks: 3, maxAmount: 18 },
    );
    map.tickRegrowth();
    map.tickRegrowth();
    expect(map.resourceAt(0, 0)).toBe(10); // not yet at interval
    map.tickRegrowth();
    expect(map.resourceAt(0, 0)).toBe(15); // +5 at interval
    map.tickRegrowth();
    map.tickRegrowth();
    map.tickRegrowth();
    expect(map.resourceAt(0, 0)).toBe(18); // capped, not 20
  });

  it("does not regrow depleted tiles", () => {
    const map = new TileMap(
      {
        name: "d",
        width: 1,
        height: 1,
        terrain: ["ore"],
        resources: [0],
        spawns: [],
      },
      { enabled: true, amountPerTick: 5, intervalTicks: 1, maxAmount: 100 },
    );
    map.tickRegrowth();
    map.tickRegrowth();
    expect(map.resourceAt(0, 0)).toBe(0);
  });

  it("respects disabled regrowth", () => {
    const map = new TileMap(
      {
        name: "off",
        width: 1,
        height: 1,
        terrain: ["ore"],
        resources: [10],
        spawns: [],
      },
      { ...DEFAULT_REGROWTH, enabled: false, intervalTicks: 1 },
    );
    map.tickRegrowth();
    expect(map.resourceAt(0, 0)).toBe(10);
  });
});

describe("TileMap conversions and snapshot", () => {
  const map = TileMap.fromFile(SAMPLE);

  it("converts world <-> tile", () => {
    expect(map.worldToTile({ x: TILE_SIZE + 1, y: 1 })).toEqual({ tx: 1, ty: 0 });
    expect(map.tileToWorld({ tx: 1, ty: 0 })).toEqual({
      x: 1.5 * TILE_SIZE,
      y: 0.5 * TILE_SIZE,
    });
  });

  it("round-trips resource snapshot", () => {
    const snap = map.resourceSnapshot();
    map.harvest(1, 0, 100);
    expect(map.resourceAt(1, 0)).toBe(200);
    map.restoreResources(snap);
    expect(map.resourceAt(1, 0)).toBe(300);
    expect(() => map.restoreResources([1, 2])).toThrow();
  });
});
