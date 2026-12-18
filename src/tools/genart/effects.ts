/**
 * Transient effect sprites: muzzle flash, explosion, tracer, smoke, shield,
 * plus landing/construction dust and projectile-impact/beam glows.
 *
 * All non-directional, 24x24, keyed `effect/<name>`. They are available to the
 * renderer and HUD for projectile/impact/landing feedback and give the atlas a
 * complete effects set. Fully deterministic (seeded per key; no Math.random /
 * time anywhere).
 */

import { PixelBuffer } from "./png";
import { fillCircle, rngForKey } from "./draw";
import { TILE_SIZE, type Ramp, type Rgb } from "./style";

export const EFFECT_KEYS = [
  "effect/muzzle-flash",
  "effect/explosion",
  "effect/tracer",
  "effect/smoke",
  "effect/shield",
  // New feedback added by the art overhaul:
  "effect/dust", // landing / construction dust
  "effect/impact", // generic bullet/shell impact burst
  "effect/beam", // energy-weapon beam glow (beam projectile kind)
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

/** Warm dust/earth ramp for landing and construction kick-up. */
const DUST: Ramp = {
  shadow: [92, 74, 50],
  base: [140, 118, 86],
  mid: [170, 150, 116],
  light: [200, 184, 150],
  highlight: [226, 214, 186],
};

/** Cool energy ramp for beam glows. */
const BEAM: Ramp = {
  shadow: [40, 90, 150],
  base: [80, 150, 220],
  mid: [140, 200, 245],
  light: [200, 235, 255],
  highlight: [245, 252, 255],
};

/** Scatter soft overlapping blobs around the centre, brighter toward the core. */
function radialBlob(buf: PixelBuffer, key: string, ramp: Ramp, maxR: number, alpha: number): void {
  const rng = rngForKey(key);
  const cx = TILE_SIZE / 2;
  const cy = TILE_SIZE / 2;
  const blobs = 6;
  for (let i = 0; i < blobs; i++) {
    const r = maxR * (0.35 + 0.65 * rng.next());
    const ox = cx + rng.range(-maxR * 0.35, maxR * 0.35);
    const oy = cy + rng.range(-maxR * 0.35, maxR * 0.35);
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

/** A soft radial glow: full-alpha core fading to transparent at radius `r`. */
function radialGlow(buf: PixelBuffer, cx: number, cy: number, r: number, color: Rgb, coreAlpha: number): void {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const t = 1 - d / r;
      buf.blend(x, y, color[0], color[1], color[2], Math.round(coreAlpha * t * t));
    }
  }
}

export function drawEffect(atlas: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("effect/".length);
  const cell = new PixelBuffer(TILE_SIZE, TILE_SIZE);
  const cx = TILE_SIZE / 2;
  const cy = TILE_SIZE / 2;
  const rng = rngForKey(key);

  switch (name) {
    case "muzzle-flash": {
      // A bright starburst: hot core, a few radiating spikes.
      radialGlow(cell, cx, cy, 8, FLAME.mid, 150);
      const spikes = 5;
      for (let i = 0; i < spikes; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const len = 5 + rng.range(0, 5);
        for (let s = 0; s <= len; s++) {
          const x = cx + Math.cos(ang) * s;
          const y = cy + Math.sin(ang) * s;
          const c = s < len * 0.5 ? FLAME.highlight : FLAME.light;
          cell.blend(x, y, c[0], c[1], c[2], 220 - s * 12);
        }
      }
      fillCircle(cell, cx, cy, 3, FLAME);
      break;
    }
    case "explosion": {
      // Smoke underlay, fireball, hot core, and a few ejecta sparks.
      radialBlob(cell, key + "/smoke", SMOKE, 11, 120);
      radialBlob(cell, key, FLAME, 10, 240);
      radialGlow(cell, cx, cy, 5, FLAME.highlight, 255);
      const sparks = 7;
      for (let i = 0; i < sparks; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const d = 7 + rng.range(0, 4);
        const x = cx + Math.cos(ang) * d;
        const y = cy + Math.sin(ang) * d;
        cell.blend(x, y, FLAME.highlight[0], FLAME.highlight[1], FLAME.highlight[2], 230);
      }
      break;
    }
    case "smoke": {
      radialBlob(cell, key, SMOKE, 10, 160);
      radialGlow(cell, cx, cy - 2, 6, SMOKE.highlight, 90);
      break;
    }
    case "dust": {
      // Low, wide ground kick-up: a flattened ring of pale dust puffs.
      const puffs = 8;
      for (let i = 0; i < puffs; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const rx = 7 + rng.range(0, 3);
        const px = cx + Math.cos(ang) * rx;
        const py = cy + Math.sin(ang) * rx * 0.55; // flattened to the ground
        const r = 2.5 + rng.range(0, 2);
        const scratch = new PixelBuffer(TILE_SIZE, TILE_SIZE);
        fillCircle(scratch, px, py, r, DUST);
        for (let y = 0; y < TILE_SIZE; y++) {
          for (let x = 0; x < TILE_SIZE; x++) {
            const si = (y * TILE_SIZE + x) * 4;
            if (scratch.data[si + 3] > 0) {
              cell.blend(x, y, scratch.data[si], scratch.data[si + 1], scratch.data[si + 2], 130);
            }
          }
        }
      }
      radialGlow(cell, cx, cy, 5, DUST.highlight, 70);
      break;
    }
    case "impact": {
      // Compact shell/bullet hit: tight hot core with short debris spray.
      radialGlow(cell, cx, cy, 6, FLAME.light, 200);
      fillCircle(cell, cx, cy, 2.5, FLAME);
      const debris = 6;
      for (let i = 0; i < debris; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const d = 4 + rng.range(0, 4);
        const x = cx + Math.cos(ang) * d;
        const y = cy + Math.sin(ang) * d;
        cell.blend(x, y, SMOKE.light[0], SMOKE.light[1], SMOKE.light[2], 200);
      }
      break;
    }
    case "beam": {
      // A vertical energy beam with a bright core and a cool glow halo.
      for (let y = 0; y < TILE_SIZE; y++) {
        cell.blend(cx, y, BEAM.highlight[0], BEAM.highlight[1], BEAM.highlight[2], 240);
        cell.blend(cx - 1, y, BEAM.light[0], BEAM.light[1], BEAM.light[2], 170);
        cell.blend(cx + 1, y, BEAM.light[0], BEAM.light[1], BEAM.light[2], 170);
        cell.blend(cx - 2, y, BEAM.mid[0], BEAM.mid[1], BEAM.mid[2], 90);
        cell.blend(cx + 2, y, BEAM.mid[0], BEAM.mid[1], BEAM.mid[2], 90);
      }
      radialGlow(cell, cx, cy, 9, BEAM.light, 110);
      break;
    }
    case "shield": {
      // A translucent cool ring with a soft inner glow.
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > 6.5 && d <= 10) {
            const t = 1 - Math.abs(d - 8.25) / 1.75;
            const c = SHIELD.light;
            cell.blend(x, y, c[0], c[1], c[2], Math.round(190 * t));
          } else if (d <= 6.5) {
            const c = SHIELD.base;
            cell.blend(x, y, c[0], c[1], c[2], 40);
          }
        }
      }
      break;
    }
    case "tracer": {
      // A bright horizontal streak that fades at both ends.
      const c = FLAME.light;
      for (let i = 0; i < TILE_SIZE; i++) {
        const t = 1 - Math.abs(i - cx) / cx;
        const a = Math.round(220 * t);
        cell.blend(i, cy, c[0], c[1], c[2], a);
        cell.blend(i, cy - 1, FLAME.highlight[0], FLAME.highlight[1], FLAME.highlight[2], Math.round(a * 0.6));
        cell.blend(i, cy + 1, c[0], c[1], c[2], Math.round(a * 0.4));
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
