import type { TileCoord } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import type { MapFileFormat } from "../../engine/map/format";
import { createPathfinder } from "../../engine/pathfinding";
import type { Domain } from "../../engine/map/terrain";

/**
 * Pure map-validation helpers used by the map tests and (optionally) by tools.
 *
 * A skirmish map is "valid" when:
 *   1. it loads (decodes) without error and has >= 2 spawns;
 *   2. every spawn sits on a land-buildable 3x3 pad so an MCV can deploy;
 *   3. every spawn can path (land) to a reachable land tile at the map center;
 *   4. every spawn can path (land) to an ore field.
 *
 * Separately, {@link hasConnectedWater} reports whether a map contains a water
 * region of at least `minTiles` connected tiles (naval playability).
 *
 * All checks are pure: no DOM, no RNG, read-only over the loaded map.
 */

export interface MapValidation {
  ok: boolean;
  errors: string[];
}

/** Nearest tile to `target` passable for `domain` (BFS ring), or null. */
function nearestPassable(map: TileMap, target: TileCoord, domain: Domain): TileCoord | null {
  if (map.passable(target.tx, target.ty, domain)) return target;
  const maxR = Math.max(map.width, map.height);
  for (let r = 1; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const t: TileCoord = { tx: target.tx + dx, ty: target.ty + dy };
        if (map.passable(t.tx, t.ty, domain)) return t;
      }
    }
  }
  return null;
}

/** All ore/gem tiles on the map. */
export function resourceTiles(map: TileMap): TileCoord[] {
  const out: TileCoord[] = [];
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      if (map.resourceAt(tx, ty) > 0) out.push({ tx, ty });
    }
  }
  return out;
}

/** True if the whole 3x3 pad centered on `spawn` is land-buildable. */
export function hasBasePad(map: TileMap, spawn: TileCoord): boolean {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const kind = map.terrainAt(spawn.tx + dx, spawn.ty + dy);
      if (kind !== "land" && kind !== "road") return false;
    }
  }
  return true;
}

/**
 * Size of the largest connected water region (4-connectivity). Used to confirm
 * naval maps have a real lane, not scattered single tiles.
 */
export function largestWaterRegion(map: TileMap): number {
  const seen = new Set<number>();
  let best = 0;
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      if (map.terrainAt(tx, ty) !== "water") continue;
      const key = ty * map.width + tx;
      if (seen.has(key)) continue;
      // Flood fill this region.
      let size = 0;
      const stack: TileCoord[] = [{ tx, ty }];
      seen.add(key);
      while (stack.length > 0) {
        const c = stack.pop()!;
        size++;
        const neighbors: TileCoord[] = [
          { tx: c.tx + 1, ty: c.ty },
          { tx: c.tx - 1, ty: c.ty },
          { tx: c.tx, ty: c.ty + 1 },
          { tx: c.tx, ty: c.ty - 1 },
        ];
        for (const n of neighbors) {
          if (n.tx < 0 || n.ty < 0 || n.tx >= map.width || n.ty >= map.height) continue;
          if (map.terrainAt(n.tx, n.ty) !== "water") continue;
          const nk = n.ty * map.width + n.tx;
          if (seen.has(nk)) continue;
          seen.add(nk);
          stack.push(n);
        }
      }
      best = Math.max(best, size);
    }
  }
  return best;
}

/** True if the map has a connected water region of at least `minTiles` tiles. */
export function hasConnectedWater(map: TileMap, minTiles = 12): boolean {
  return largestWaterRegion(map) >= minTiles;
}

/**
 * Validate a loaded map against the skirmish requirements. Returns the collected
 * errors (empty when valid).
 */
export function validateMap(map: TileMap): MapValidation {
  const errors: string[] = [];
  const pathfinder = createPathfinder(map);
  const spawns = map.spawns;

  if (spawns.length < 2) {
    errors.push(`${map.name}: needs >= 2 spawns, has ${spawns.length}`);
  }

  // Reachable land tile nearest the geometric center.
  const centerTile: TileCoord = { tx: Math.floor(map.width / 2), ty: Math.floor(map.height / 2) };
  const center = nearestPassable(map, centerTile, "land");
  if (!center) {
    errors.push(`${map.name}: no land-passable tile near center`);
  }

  const ores = resourceTiles(map);
  if (ores.length === 0) errors.push(`${map.name}: has no ore`);

  spawns.forEach((spawn, i) => {
    if (!hasBasePad(map, spawn)) {
      errors.push(`${map.name}: spawn ${i} (${spawn.tx},${spawn.ty}) lacks a 3x3 land pad`);
    }
    const from = nearestPassable(map, spawn, "land");
    if (!from) {
      errors.push(`${map.name}: spawn ${i} has no land tile`);
      return;
    }
    // Path to center.
    if (center && !pathfinder.find(from, center, "land")) {
      errors.push(`${map.name}: spawn ${i} cannot path to center`);
    }
    // Path to the nearest reachable ore field.
    const reachableOre = ores.some((ore) => {
      const oreTile = nearestPassable(map, ore, "land");
      return oreTile ? pathfinder.find(from, oreTile, "land") !== null : false;
    });
    if (!reachableOre) {
      errors.push(`${map.name}: spawn ${i} cannot reach any ore`);
    }
  });

  return { ok: errors.length === 0, errors };
}

/** Load a map file into a TileMap (thin wrapper for tests/tools). */
export function loadMap(file: MapFileFormat): TileMap {
  return TileMap.fromFile(file);
}
