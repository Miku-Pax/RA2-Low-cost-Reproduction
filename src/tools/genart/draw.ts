/**
 * Deterministic drawing helpers shared by the genart scripts.
 *
 * All sprite detail derives from a per-key seeded RNG (reusing the engine's
 * {@link Rng}) so the same sprite key always renders the same pixels. There is
 * no `Math.random` and no time input anywhere in the pipeline, which keeps
 * atlas generation byte-for-byte reproducible.
 */

import { Rng } from "../../engine/math/rng";
import { PixelBuffer } from "./png";
import type { Ramp, Rgb } from "./style";
import { LIGHT } from "./style";

/** Hash a string into a 32-bit seed (FNV-1a) for a per-sprite deterministic RNG. */
export function seedFromKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A deterministic RNG seeded from a sprite key. */
export function rngForKey(key: string): Rng {
  return new Rng(seedFromKey(key));
}

/** Shade a ramp by a light factor in [-1, 1] (negative = shadow side). */
export function shade(ramp: Ramp, factor: number): Rgb {
  if (factor <= -0.5) return ramp.shadow;
  if (factor <= -0.15) return ramp.base;
  if (factor < 0.3) return ramp.mid;
  if (factor < 0.7) return ramp.light;
  return ramp.highlight;
}

/** Fill a circle (optionally with top-left light shading from the ramp). */
export function fillCircle(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  r: number,
  ramp: Ramp,
): void {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const nx = dx / r;
      const ny = dy / r;
      const lit = -(nx * LIGHT.x + ny * LIGHT.y);
      const [cr, cg, cb] = shade(ramp, lit);
      buf.set(x, y, cr, cg, cb, 255);
    }
  }
}

/** Fill a rounded rectangle with simple top-left light shading. */
export function fillRoundRect(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  ramp: Ramp,
): void {
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      // Corner rounding.
      const inCornerX = Math.min(xx, w - 1 - xx);
      const inCornerY = Math.min(yy, h - 1 - yy);
      if (inCornerX < radius && inCornerY < radius) {
        const dx = radius - inCornerX;
        const dy = radius - inCornerY;
        if (dx * dx + dy * dy > radius * radius) continue;
      }
      // Light ramp: brighter toward the top-left.
      const fx = 1 - xx / w;
      const fy = 1 - yy / h;
      const lit = (fx + fy) - 1; // in [-1, 1]
      const [cr, cg, cb] = shade(ramp, lit);
      buf.set(x + xx, y + yy, cr, cg, cb, 255);
    }
  }
}

/** Outline the opaque pixels of a box region with a dark 1px edge. */
export function outline(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  color: Rgb = [0, 0, 0],
  alpha = 150,
): void {
  const isSolid = (px: number, py: number): boolean => {
    if (px < 0 || py < 0 || px >= buf.width || py >= buf.height) return false;
    return buf.data[(py * buf.width + px) * 4 + 3] > 10;
  };
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (!isSolid(xx, yy)) continue;
      const edge =
        !isSolid(xx - 1, yy) ||
        !isSolid(xx + 1, yy) ||
        !isSolid(xx, yy - 1) ||
        !isSolid(xx, yy + 1);
      if (edge) buf.blend(xx, yy, color[0], color[1], color[2], alpha);
    }
  }
}

/** Draw a filled, rotated triangle (used for directional unit noses/turrets). */
export function fillTriangle(
  buf: PixelBuffer,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  color: Rgb,
  alpha = 255,
): void {
  const minX = Math.floor(Math.min(ax, bx, cx));
  const maxX = Math.ceil(Math.max(ax, bx, cx));
  const minY = Math.floor(Math.min(ay, by, cy));
  const maxY = Math.ceil(Math.max(ay, by, cy));
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (area === 0) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const w0 = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
      const w1 = ((cx - bx) * (y - by) - (cy - by) * (x - bx)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        buf.blend(x, y, color[0], color[1], color[2], alpha);
      }
    }
  }
}

/** Facing (0..7, 0 = east CCW) to a unit direction vector in screen space. */
export function facingVector(facing: number): { x: number; y: number } {
  const angle = (facing * Math.PI) / 4;
  // +y is downward in image space; mirror the sine so facing 2 points "up".
  return { x: Math.cos(angle), y: -Math.sin(angle) };
}
