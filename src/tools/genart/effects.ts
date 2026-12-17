/**
 * Transient effect sprites: muzzle flash, explosion, tracer, smoke, shield.
 *
 * All non-directional, 24x24, keyed `effect/<name>`. They are available to the
 * renderer and HUD for projectile/impact feedback and give the atlas a complete
 * effects set. Fully deterministic (seeded per key).
 */

import { PixelBuffer } from "./png";
import { fillCircle, rngForKey } from "./draw";
import { TILE_SIZE, type Ramp } from "./style";

export const EFFECT_KEYS = [
  "effect/muzzle-flash",
  "effect/explosion",
  "effect/tracer",
  "effect/smoke",
  "effect/shield",
] as const;

export const EFFECT_CELL = TILE_SIZE;

const FLAME: Ramp = {
  shadow: [120, 40, 10],
  base: [200, 90, 20],
  mid: [240, 150, 40],
  light: [255, 210, 90],
  highlight: [255, 245, 200],
};

const SMOKE: Ramp = {
  shadow: [40, 40, 44],
  base: [80, 80, 86],
  mid: [120, 120, 126],
  light: [160, 160, 166],
  highlight: [200, 200, 206],
};

const SHIELD: Ramp = {
  shadow: [20, 60, 90],
  base: [40, 120, 180],
  mid: [80, 170, 220],
  light: [140, 210, 240],
  highlight: [210, 240, 255],
};

function radialBlob(buf: PixelBuffer, key: string, ramp: Ramp, maxR: number, alpha: number): void {
  const rng = rngForKey(key);
  const cx = TILE_SIZE / 2;
  const cy = TILE_SIZE / 2;
  const blobs = 5;
  for (let i = 0; i < blobs; i++) {
    const r = maxR * (0.4 + 0.6 * rng.next());
    const ox = cx + rng.range(-maxR * 0.3, maxR * 0.3);
    const oy = cy + rng.range(-maxR * 0.3, maxR * 0.3);
    const scratch = new PixelBuffer(TILE_SIZE, TILE_SIZE);
    fillCircle(scratch, ox, oy, r, ramp);
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const si = (y * TILE_SIZE + x) * 4;
        if (scratch.data[si + 3] > 0) {
          buf.blend(x, y, scratch.data[si], scratch.data[si + 1], scratch.data[si + 2], alpha);
        }
      }
    }
  }
}

export function drawEffect(atlas: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("effect/".length);
  const cell = new PixelBuffer(TILE_SIZE, TILE_SIZE);
  const cx = TILE_SIZE / 2;
  const cy = TILE_SIZE / 2;

  switch (name) {
    case "muzzle-flash":
      fillCircle(cell, cx, cy, 5, FLAME);
      radialBlob(cell, key, FLAME, 4, 220);
      break;
    case "explosion":
      radialBlob(cell, key, FLAME, 10, 230);
      break;
    case "smoke":
      radialBlob(cell, key, SMOKE, 9, 150);
      break;
    case "shield": {
      // A translucent ring.
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > 7 && d <= 10) {
            const c = SHIELD.light;
            cell.blend(x, y, c[0], c[1], c[2], 170);
          }
        }
      }
      break;
    }
    case "tracer": {
      // A short bright streak across the cell.
      const c = FLAME.light;
      for (let i = 0; i < TILE_SIZE; i++) {
        cell.blend(i, cy, c[0], c[1], c[2], 200);
        cell.blend(i, cy - 1, c[0], c[1], c[2], 110);
      }
      break;
    }
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const i = (y * TILE_SIZE + x) * 4;
      if (cell.data[i + 3] === 0) continue;
      atlas.set(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}
