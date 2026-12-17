/**
 * Terrain tileset generation.
 *
 * Renders the shared neutral terrain tiles (grass, dirt, water, rock, road,
 * ore, gem) plus a shore transition, each as a single 24x24 non-directional
 * frame. Terrain keys follow `terrain/<name>`; the renderer currently draws
 * terrain with flat colours, so these tiles back a future tiled terrain layer
 * and give the atlas coverage test a complete, documented set.
 */

import { PixelBuffer } from "./png";
import { rngForKey } from "./draw";
import { TERRAIN, TILE_SIZE, type Ramp } from "./style";

/** Terrain sprite keys produced by this module. */
export const TERRAIN_KEYS = [
  "terrain/grass",
  "terrain/dirt",
  "terrain/water",
  "terrain/rock",
  "terrain/road",
  "terrain/ore",
  "terrain/gem",
  "terrain/shore",
] as const;

/** All terrain tiles are a single plain 24x24 cell. */
export const TERRAIN_CELL = TILE_SIZE;

function speckle(buf: PixelBuffer, key: string, ramp: Ramp, count: number): void {
  const rng = rngForKey(key);
  for (let i = 0; i < count; i++) {
    const x = rng.int(TILE_SIZE);
    const y = rng.int(TILE_SIZE);
    const pick = rng.next();
    const c = pick < 0.5 ? ramp.light : pick < 0.8 ? ramp.highlight : ramp.shadow;
    buf.set(x, y, c[0], c[1], c[2], 255);
  }
}

/** Draw one terrain tile for `key` into `buf` at (ox, oy). */
export function drawTerrain(buf: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("terrain/".length);
  const cell = new PixelBuffer(TILE_SIZE, TILE_SIZE);

  if (name === "shore") {
    // Diagonal water-to-grass transition.
    const water = TERRAIN.water;
    const grass = TERRAIN.grass;
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const t = (x + y) / (TILE_SIZE * 2);
        const r = t < 0.5 ? water.base : grass.base;
        cell.set(x, y, r[0], r[1], r[2], 255);
      }
    }
    speckle(cell, key, grass, 24);
  } else {
    const ramp = TERRAIN[name] ?? TERRAIN.grass;
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        // Gentle vertical gradient for a hint of lighting.
        const f = y / TILE_SIZE;
        const c = f < 0.4 ? ramp.mid : f < 0.8 ? ramp.base : ramp.shadow;
        cell.set(x, y, c[0], c[1], c[2], 255);
      }
    }
    const density = name === "ore" || name === "gem" ? 70 : name === "water" ? 20 : 40;
    speckle(cell, key, ramp, density);
  }

  // Copy into the atlas buffer at the target origin.
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const i = (y * TILE_SIZE + x) * 4;
      buf.set(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}
