import { describe, it, expect } from "vitest";
import type { TerrainKind } from "../types";
import { terrainSpriteKey } from "./terrainSprite";
import { TERRAIN_KEYS } from "../../tools/genart/terrain";

describe("terrainSpriteKey", () => {
  it("maps each engine TerrainKind to its terrain atlas key", () => {
    const cases: Array<[TerrainKind, string]> = [
      ["land", "terrain/grass"],
      ["water", "terrain/water"],
      ["rock", "terrain/rock"],
      ["ore", "terrain/ore"],
      ["gem", "terrain/gem"],
      ["road", "terrain/road"],
    ];
    for (const [kind, key] of cases) {
      expect(terrainSpriteKey(kind)).toBe(key);
    }
  });

  it("only returns keys that exist in the generated terrain set", () => {
    const kinds: TerrainKind[] = ["land", "water", "rock", "ore", "gem", "road"];
    for (const kind of kinds) {
      expect(TERRAIN_KEYS).toContain(terrainSpriteKey(kind) as (typeof TERRAIN_KEYS)[number]);
    }
  });
});
