import type { TerrainKind } from "../types";

/**
 * Pure mapping from an engine {@link TerrainKind} to the terrain atlas sprite
 * key the renderer blits for that tile. Kept separate from the renderer so it
 * can be unit-tested without a canvas.
 *
 * `land` maps to grass (the default walkable ground); the remaining kinds map
 * one-to-one to their matching `terrain/<name>` tile. The returned key is always
 * one of {@link import("../../tools/genart/terrain").TERRAIN_KEYS}.
 */
export function terrainSpriteKey(kind: TerrainKind): string {
  switch (kind) {
    case "land":
      return "terrain/grass";
    case "water":
      return "terrain/water";
    case "rock":
      return "terrain/rock";
    case "ore":
      return "terrain/ore";
    case "gem":
      return "terrain/gem";
    case "road":
      return "terrain/road";
    default:
      return "terrain/grass";
  }
}
