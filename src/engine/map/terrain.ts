import type { TerrainKind } from "../types";

/**
 * Terrain rules: per-domain passability and movement cost multipliers, plus ore
 * regrowth configuration. Content (which tile is which) lives in map data; this
 * module only encodes the fixed rules of each terrain kind.
 */

export type Domain = "land" | "water";

/** Can a unit of the given domain traverse this terrain kind? */
export function terrainPassable(kind: TerrainKind, domain: Domain): boolean {
  switch (kind) {
    case "land":
    case "road":
      return domain === "land";
    case "ore":
    case "gem":
      // Resource tiles sit on traversable ground for land units.
      return domain === "land";
    case "water":
      return domain === "water";
    case "rock":
      // Impassable cliffs/obstacles for everyone.
      return false;
    default:
      return false;
  }
}

/**
 * Relative movement cost for a tile (1 = baseline). Roads are faster; ore/gem
 * slow land units slightly as in the classics. Used by A* so paths prefer roads.
 */
export function terrainCost(kind: TerrainKind): number {
  switch (kind) {
    case "road":
      return 0.5;
    case "ore":
    case "gem":
      return 1.25;
    default:
      return 1;
  }
}

/** Does this terrain kind carry a harvestable resource? */
export function isResourceTerrain(kind: TerrainKind): boolean {
  return kind === "ore" || kind === "gem";
}

/** Ore regrowth tuning. Set `enabled` false to disable regen entirely. */
export interface RegrowthConfig {
  enabled: boolean;
  /** Amount added per regrowth tick to an eligible (non-empty) resource tile. */
  amountPerTick: number;
  /** Sim ticks between regrowth passes. */
  intervalTicks: number;
  /** A resource tile never regrows above this cap. */
  maxAmount: number;
}

export const DEFAULT_REGROWTH: RegrowthConfig = {
  enabled: true,
  amountPerTick: 5,
  intervalTicks: 300, // ~5s at 60 Hz
  maxAmount: 1000,
};

/** Default starting amount for a freshly placed resource tile. */
export const DEFAULT_ORE_AMOUNT = 500;
export const DEFAULT_GEM_AMOUNT = 1000;
