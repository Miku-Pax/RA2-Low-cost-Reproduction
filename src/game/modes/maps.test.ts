import { describe, it, expect } from "vitest";
import { MAPS } from "../data/maps";
import { loadMap, validateMap, hasConnectedWater, largestWaterRegion } from "./mapcheck";

/**
 * Map-validation suite. Every bundled map must load, place balanced starts, and
 * keep each start connected to the center and to ore. At least one map must
 * carry a navigable water region for naval units.
 */

describe("bundled skirmish maps", () => {
  it("ships at least 4 skirmish maps", () => {
    // Four new skirmish maps plus the original sample.
    expect(MAPS.length).toBeGreaterThanOrEqual(4);
  });

  for (const entry of MAPS) {
    it(`"${entry.name}" loads and validates (starts reach center + ore)`, () => {
      const map = loadMap(entry.file);
      expect(map.width).toBeGreaterThan(0);
      expect(map.height).toBeGreaterThan(0);
      expect(map.spawns.length).toBeGreaterThanOrEqual(2);
      expect(map.spawns.length).toBe(entry.players);

      const result = validateMap(map);
      expect(result.errors, result.errors.join("\n")).toHaveLength(0);
      expect(result.ok).toBe(true);
    });
  }

  it("includes at least one map with a connected water region (naval)", () => {
    const navalMaps = MAPS.filter((e) => hasConnectedWater(loadMap(e.file)));
    expect(navalMaps.length).toBeGreaterThanOrEqual(1);
  });

  it('"Tidal Divide" has a large navigable water lane', () => {
    const entry = MAPS.find((e) => e.id === "tidal-divide");
    expect(entry).toBeDefined();
    const map = loadMap(entry!.file);
    // A single connected lane spanning the board, not scattered puddles.
    expect(largestWaterRegion(map)).toBeGreaterThanOrEqual(40);
    expect(hasConnectedWater(map)).toBe(true);
  });

  it("includes at least one 4-player map", () => {
    expect(MAPS.some((e) => e.players >= 4)).toBe(true);
  });
});
