import type { TerrainKind } from "../types";

/**
 * Compact JSON map format and loader.
 *
 * A map is a rectangular grid. Terrain is stored as a row-major array of short
 * single-character codes (one per tile) to keep files small and readable.
 * Resource amounts are stored sparsely as a list of `[tx, ty, amount]` triples
 * so that empty maps stay tiny.
 */

export interface MapFileFormat {
  /** Format version for forward-compatibility. */
  version: number;
  name: string;
  width: number;
  height: number;
  /** Row-major terrain codes; one string per row, each char a tile code. */
  rows: string[];
  /** Sparse resource overrides: [tx, ty, amount]. */
  resources?: Array<[number, number, number]>;
  /** Optional player spawn points in tile coordinates. */
  spawns?: Array<{ tx: number; ty: number }>;
}

/** Map between short file codes and {@link TerrainKind}. */
const CODE_TO_TERRAIN: Record<string, TerrainKind> = {
  ".": "land",
  "~": "water",
  "#": "rock",
  o: "ore",
  g: "gem",
  "=": "road",
};

const TERRAIN_TO_CODE: Record<TerrainKind, string> = {
  land: ".",
  water: "~",
  rock: "#",
  ore: "o",
  gem: "g",
  road: "=",
};

export function codeToTerrain(code: string): TerrainKind {
  const kind = CODE_TO_TERRAIN[code];
  if (!kind) throw new Error(`Unknown terrain code: '${code}'`);
  return kind;
}

export function terrainToCode(kind: TerrainKind): string {
  return TERRAIN_TO_CODE[kind];
}

/** A decoded, validated map: dense terrain + sparse resources. */
export interface DecodedMap {
  name: string;
  width: number;
  height: number;
  /** Row-major terrain grid of length width*height. */
  terrain: TerrainKind[];
  /** Row-major resource amounts of length width*height (0 where none). */
  resources: number[];
  spawns: Array<{ tx: number; ty: number }>;
}

export function decodeMap(file: MapFileFormat): DecodedMap {
  if (file.rows.length !== file.height) {
    throw new Error(
      `Map '${file.name}': ${file.rows.length} rows but height=${file.height}`,
    );
  }
  const terrain: TerrainKind[] = new Array(file.width * file.height);
  for (let ty = 0; ty < file.height; ty++) {
    const row = file.rows[ty];
    if (row.length !== file.width) {
      throw new Error(
        `Map '${file.name}': row ${ty} has length ${row.length}, expected ${file.width}`,
      );
    }
    for (let tx = 0; tx < file.width; tx++) {
      terrain[ty * file.width + tx] = codeToTerrain(row[tx]);
    }
  }
  const resources = new Array<number>(file.width * file.height).fill(0);
  for (const [tx, ty, amount] of file.resources ?? []) {
    if (tx < 0 || tx >= file.width || ty < 0 || ty >= file.height) {
      throw new Error(`Map '${file.name}': resource out of bounds at ${tx},${ty}`);
    }
    resources[ty * file.width + tx] = amount;
  }
  return {
    name: file.name,
    width: file.width,
    height: file.height,
    terrain,
    resources,
    spawns: file.spawns ?? [],
  };
}

/** Encode a decoded map back into the compact file format (round-trip helper). */
export function encodeMap(map: DecodedMap, version = 1): MapFileFormat {
  const rows: string[] = [];
  for (let ty = 0; ty < map.height; ty++) {
    let row = "";
    for (let tx = 0; tx < map.width; tx++) {
      row += terrainToCode(map.terrain[ty * map.width + tx]);
    }
    rows.push(row);
  }
  const resources: Array<[number, number, number]> = [];
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      const amount = map.resources[ty * map.width + tx];
      if (amount > 0) resources.push([tx, ty, amount]);
    }
  }
  return {
    version,
    name: map.name,
    width: map.width,
    height: map.height,
    rows,
    resources: resources.length > 0 ? resources : undefined,
    spawns: map.spawns.length > 0 ? map.spawns : undefined,
  };
}
