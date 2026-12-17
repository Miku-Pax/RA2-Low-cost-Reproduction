export type { GameMap } from "./tilemap";
export { TileMap, createMapFromFile } from "./tilemap";
export type { Fog } from "./fog";
export { FogOfWar, createFog } from "./fog";
export {
  terrainPassable,
  terrainCost,
  isResourceTerrain,
  DEFAULT_REGROWTH,
  DEFAULT_ORE_AMOUNT,
  DEFAULT_GEM_AMOUNT,
  type Domain,
  type RegrowthConfig,
} from "./terrain";
export {
  decodeMap,
  encodeMap,
  codeToTerrain,
  terrainToCode,
  type MapFileFormat,
  type DecodedMap,
} from "./format";
