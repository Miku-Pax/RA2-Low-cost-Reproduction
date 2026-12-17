import { describe, it, expect } from "vitest";
import {
  codeToTerrain,
  decodeMap,
  encodeMap,
  terrainToCode,
  type MapFileFormat,
} from "./format";
import duelCrossing from "../../../src/game/data/maps/duel-crossing.json";

const FILE: MapFileFormat = {
  version: 1,
  name: "mini",
  width: 3,
  height: 2,
  rows: [".o~", "#=g"],
  resources: [[1, 0, 250]],
  spawns: [{ tx: 0, ty: 0 }],
};

describe("map format codes", () => {
  it("maps codes to terrain and back", () => {
    expect(codeToTerrain(".")).toBe("land");
    expect(codeToTerrain("~")).toBe("water");
    expect(codeToTerrain("#")).toBe("rock");
    expect(codeToTerrain("o")).toBe("ore");
    expect(codeToTerrain("g")).toBe("gem");
    expect(codeToTerrain("=")).toBe("road");
    expect(terrainToCode("land")).toBe(".");
    expect(terrainToCode("gem")).toBe("g");
  });

  it("throws on an unknown code", () => {
    expect(() => codeToTerrain("x")).toThrow();
  });
});

describe("decodeMap", () => {
  it("produces a dense terrain grid and sparse resources", () => {
    const decoded = decodeMap(FILE);
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(2);
    expect(decoded.terrain).toEqual([
      "land",
      "ore",
      "water",
      "rock",
      "road",
      "gem",
    ]);
    expect(decoded.resources[1]).toBe(250); // tile (1,0)
    expect(decoded.resources[0]).toBe(0);
    expect(decoded.spawns).toEqual([{ tx: 0, ty: 0 }]);
  });

  it("rejects dimension mismatches and out-of-bounds resources", () => {
    expect(() =>
      decodeMap({ version: 1, name: "bad", width: 2, height: 2, rows: ["..", ".."] , resources: [[5, 5, 10]] }),
    ).toThrow();
    expect(() =>
      decodeMap({ version: 1, name: "bad", width: 3, height: 1, rows: [".."] }),
    ).toThrow();
    expect(() =>
      decodeMap({ version: 1, name: "bad", width: 2, height: 2, rows: [".."] }),
    ).toThrow();
  });

  it("round-trips decode -> encode -> decode", () => {
    const decoded = decodeMap(FILE);
    const re = encodeMap(decoded);
    const again = decodeMap(re);
    expect(again.terrain).toEqual(decoded.terrain);
    expect(again.resources).toEqual(decoded.resources);
    expect(again.spawns).toEqual(decoded.spawns);
  });
});

describe("bundled sample map", () => {
  it("loads duel-crossing with correct dimensions and resources", () => {
    const decoded = decodeMap(duelCrossing as MapFileFormat);
    expect(decoded.width).toBe(16);
    expect(decoded.height).toBe(12);
    expect(decoded.terrain).toHaveLength(16 * 12);
    // Spawn-adjacent ore tile from the file.
    expect(decoded.resources[1 * 16 + 1]).toBe(500);
    expect(decoded.spawns.length).toBeGreaterThanOrEqual(2);
  });
});
