/**
 * Terrain tileset generation.
 *
 * Renders the shared neutral terrain tiles (grass, dirt, water, rock, road,
 * ore, gem) plus a shore transition, each as a single 24x24 non-directional
 * frame. Terrain keys follow `terrain/<name>`; the renderer blits these tiles
 * per map cell (falling back to flat colours until the atlas decodes).
 *
 * Tiles are built to tile SEAMLESSLY: the base fill is a low-contrast flat or
 * wrap-safe pattern, and all deterministic detail (speckle, glints, waves) is
 * kept away from the cell borders so repeating the tile across the map shows no
 * visible seam. Every pixel derives from a per-key seeded RNG, so generation
 * stays byte-for-byte deterministic (no Math.random / time).
 */

import { PixelBuffer } from "./png";
import { rngForKey } from "./draw";
import { TERRAIN, TILE_SIZE, type Ramp, type Rgb } from "./style";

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

/** Inset from each edge kept free of heavy detail so tiles repeat seamlessly. */
const EDGE_MARGIN = 2;

/** True when (x, y) sits in the seam-safe interior of the cell. */
function interior(x: number, y: number): boolean {
  return (
    x >= EDGE_MARGIN &&
    y >= EDGE_MARGIN &&
    x < TILE_SIZE - EDGE_MARGIN &&
    y < TILE_SIZE - EDGE_MARGIN
  );
}

/** Mix two colours by t in [0, 1]. */
function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/**
 * Scatter small deterministic speckle in the seam-safe interior only. Each
 * speck leans toward `light`/`highlight` or `shadow` so the surface reads as a
 * textured material rather than a flat block.
 */
function speckle(buf: PixelBuffer, ox: number, oy: number, rng: ReturnType<typeof rngForKey>, ramp: Ramp, count: number): void {
  for (let i = 0; i < count; i++) {
    const x = EDGE_MARGIN + rng.int(TILE_SIZE - EDGE_MARGIN * 2);
    const y = EDGE_MARGIN + rng.int(TILE_SIZE - EDGE_MARGIN * 2);
    const pick = rng.next();
    const c = pick < 0.45 ? ramp.light : pick < 0.72 ? ramp.highlight : ramp.shadow;
    const a = 110 + rng.int(90);
    buf.blend(ox + x, oy + y, c[0], c[1], c[2], a);
  }
}

/** Fill the whole cell with a flat base colour (seamless by construction). */
function fillFlat(buf: PixelBuffer, ox: number, oy: number, c: Rgb): void {
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      buf.set(ox + x, oy + y, c[0], c[1], c[2], 255);
    }
  }
}

/** Draw one terrain tile for `key` into `buf` at (ox, oy). */
export function drawTerrain(buf: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("terrain/".length);
  const rng = rngForKey(key);

  if (name === "shore") {
    // Diagonal water-to-sand transition with a soft blended band; the diagonal
    // runs corner to corner so opposite edges still meet a like neighbour.
    const water = TERRAIN.water;
    const grass = TERRAIN.grass;
    const sand = TERRAIN.dirt;
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const t = (x + y) / (TILE_SIZE * 2 - 2);
        let c: Rgb;
        if (t < 0.42) c = water.base;
        else if (t < 0.52) c = mix(water.base, sand.mid, (t - 0.42) / 0.1);
        else if (t < 0.68) c = sand.mid;
        else c = mix(sand.mid, grass.base, (t - 0.68) / 0.32);
        buf.set(ox + x, oy + y, c[0], c[1], c[2], 255);
      }
    }
    // Light foam specks only along the wet band, kept off the borders.
    for (let i = 0; i < 18; i++) {
      const x = EDGE_MARGIN + rng.int(TILE_SIZE - EDGE_MARGIN * 2);
      const y = EDGE_MARGIN + rng.int(TILE_SIZE - EDGE_MARGIN * 2);
      const t = (x + y) / (TILE_SIZE * 2 - 2);
      if (t > 0.4 && t < 0.56) {
        const c = water.highlight;
        buf.blend(ox + x, oy + y, c[0], c[1], c[2], 150);
      }
    }
    return;
  }

  const ramp = TERRAIN[name] ?? TERRAIN.grass;

  // Flat base keeps the four edges uniform, which is what makes the tile
  // repeat without a seam. A faint, edge-safe detail pass adds material.
  fillFlat(buf, ox, oy, ramp.base);

  switch (name) {
    case "water": {
      // Two faint horizontal wave bands in the interior; symmetric so top and
      // bottom edges stay the flat base colour.
      for (let y = EDGE_MARGIN; y < TILE_SIZE - EDGE_MARGIN; y++) {
        const band = Math.sin((y / TILE_SIZE) * Math.PI * 2);
        if (band <= 0.35) continue;
        for (let x = EDGE_MARGIN; x < TILE_SIZE - EDGE_MARGIN; x++) {
          buf.blend(ox + x, oy + y, ramp.light[0], ramp.light[1], ramp.light[2], 60);
        }
      }
      speckle(buf, ox, oy, rng, ramp, 14);
      break;
    }
    case "road": {
      // Worn centre lane: a slightly lighter interior strip plus gravel fleck.
      for (let y = EDGE_MARGIN; y < TILE_SIZE - EDGE_MARGIN; y++) {
        for (let x = EDGE_MARGIN; x < TILE_SIZE - EDGE_MARGIN; x++) {
          buf.blend(ox + x, oy + y, ramp.mid[0], ramp.mid[1], ramp.mid[2], 50);
        }
      }
      speckle(buf, ox, oy, rng, ramp, 46);
      break;
    }
    case "rock": {
      // Cracked slabs: a few short interior crack lines plus coarse fleck.
      speckle(buf, ox, oy, rng, ramp, 54);
      const cracks = 3;
      for (let i = 0; i < cracks; i++) {
        let x = EDGE_MARGIN + 2 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 4);
        let y = EDGE_MARGIN + 2 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 4);
        const len = 3 + rng.int(4);
        for (let s = 0; s < len; s++) {
          if (interior(x, y)) {
            buf.blend(ox + x, oy + y, ramp.shadow[0], ramp.shadow[1], ramp.shadow[2], 140);
          }
          x += rng.next() < 0.5 ? 1 : 0;
          y += rng.next() < 0.5 ? 1 : 0;
        }
      }
      break;
    }
    case "ore": {
      // Glinty nuggets: bright highlight pips in the interior over the base.
      speckle(buf, ox, oy, rng, ramp, 30);
      for (let i = 0; i < 16; i++) {
        const x = EDGE_MARGIN + 1 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 2);
        const y = EDGE_MARGIN + 1 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 2);
        const c = ramp.highlight;
        buf.blend(ox + x, oy + y, c[0], c[1], c[2], 230);
        // A soft halo so the nugget glints.
        buf.blend(ox + x + 1, oy + y, c[0], c[1], c[2], 90);
        buf.blend(ox + x, oy + y + 1, c[0], c[1], c[2], 90);
      }
      break;
    }
    case "gem": {
      // Crystalline facets: small bright diamonds with a dark edge.
      speckle(buf, ox, oy, rng, ramp, 22);
      const facets = 7;
      for (let i = 0; i < facets; i++) {
        const cx = EDGE_MARGIN + 2 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 4);
        const cy = EDGE_MARGIN + 2 + rng.int(TILE_SIZE - EDGE_MARGIN * 2 - 4);
        const r = 1 + rng.int(2);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) + Math.abs(dy) > r) continue;
            const px = cx + dx;
            const py = cy + dy;
            if (!interior(px, py)) continue;
            const edge = Math.abs(dx) + Math.abs(dy) === r;
            const c = edge ? ramp.shadow : ramp.highlight;
            buf.blend(ox + px, oy + py, c[0], c[1], c[2], edge ? 150 : 235);
          }
        }
      }
      break;
    }
    case "dirt": {
      speckle(buf, ox, oy, rng, ramp, 50);
      break;
    }
    default: {
      // grass (and any future plain tile): dense low-contrast fleck.
      speckle(buf, ox, oy, rng, ramp, 56);
      break;
    }
  }
}
