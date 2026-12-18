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

/** A 2D point used by the polygon / polyline helpers. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Fill a convex-or-concave polygon with top-left light shading.
 *
 * Uses the even-odd scanline rule so arbitrary (even self-touching) outlines
 * fill correctly. When `fill` is a {@link Ramp} the interior is shaded brighter
 * toward the top-left (consistent with {@link LIGHT}); when it is an {@link Rgb}
 * the polygon fills flat. Fully deterministic: no RNG, no time.
 */
export function fillPolygon(
  buf: PixelBuffer,
  points: Point[],
  fill: Ramp | Rgb,
  alpha = 255,
): void {
  if (points.length < 3) return;
  const flat = Array.isArray(fill);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const y0 = Math.floor(minY);
  const y1 = Math.ceil(maxY);
  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    // Collect scanline crossings.
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const ay = a.y;
      const by = b.y;
      if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) {
        const t = (sy - ay) / (by - ay);
        xs.push(a.x + t * (b.x - a.x));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.round(xs[k]);
      const xEnd = Math.round(xs[k + 1]);
      for (let x = xStart; x < xEnd; x++) {
        let r: number;
        let g: number;
        let bb: number;
        if (flat) {
          [r, g, bb] = fill as Rgb;
        } else {
          const fx = 1 - (x - minX) / spanX;
          const fy = 1 - (y - minY) / spanY;
          const lit = fx + fy - 1; // in [-1, 1]
          [r, g, bb] = shade(fill as Ramp, lit);
        }
        buf.blend(x, y, r, g, bb, alpha);
      }
    }
  }
}

/**
 * Cast a soft drop shadow for the already-drawn opaque pixels in a region.
 *
 * For every solid pixel inside the box, darkens the pixel offset by (dx, dy)
 * toward the lower-right so forms sit on the ground. Reads the alpha channel
 * only, so it is deterministic and order-independent given the same source.
 */
export function dropShadow(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  dx: number,
  dy: number,
  alpha = 90,
): void {
  const isSolid = (px: number, py: number): boolean => {
    if (px < 0 || py < 0 || px >= buf.width || py >= buf.height) return false;
    return buf.data[(py * buf.width + px) * 4 + 3] > 10;
  };
  // Snapshot source solidity first so the shadow does not feed on itself.
  const shadow: Array<[number, number]> = [];
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (!isSolid(xx, yy)) continue;
      const tx = xx + dx;
      const ty = yy + dy;
      if (isSolid(tx, ty)) continue; // only shade empty ground, not the form
      shadow.push([tx, ty]);
    }
  }
  for (const [px, py] of shadow) {
    buf.blend(px, py, 0, 0, 0, alpha);
  }
}

/** Stroke a polyline of a given thickness using disc-stamped segments. */
export function strokePolyline(
  buf: PixelBuffer,
  points: Point[],
  color: Rgb,
  thickness = 1,
  alpha = 255,
): void {
  if (points.length === 0) return;
  const rad = Math.max(0, (thickness - 1) / 2);
  const r2 = (rad + 0.5) * (rad + 0.5);
  const stamp = (cx: number, cy: number): void => {
    const x0 = Math.floor(cx - rad);
    const x1 = Math.ceil(cx + rad);
    const y0 = Math.floor(cy - rad);
    const y1 = Math.ceil(cy + rad);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const ddx = px - cx;
        const ddy = py - cy;
        if (ddx * ddx + ddy * ddy <= r2) {
          buf.blend(px, py, color[0], color[1], color[2], alpha);
        }
      }
    }
  };
  if (points.length === 1) {
    stamp(points[0].x, points[0].y);
    return;
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      stamp(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    }
  }
}

/**
 * Fill an axis-aligned rectangle with a vertical gradient from `top` to
 * `bottom`. Interpolation is linear per row; fully deterministic.
 */
export function fillRectVGradient(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  top: Rgb,
  bottom: Rgb,
  alpha = 255,
): void {
  if (w <= 0 || h <= 0) return;
  const denom = h <= 1 ? 1 : h - 1;
  for (let yy = 0; yy < h; yy++) {
    const t = yy / denom;
    const r = Math.round(top[0] + (bottom[0] - top[0]) * t);
    const g = Math.round(top[1] + (bottom[1] - top[1]) * t);
    const b = Math.round(top[2] + (bottom[2] - top[2]) * t);
    for (let xx = 0; xx < w; xx++) {
      buf.blend(x + xx, y + yy, r, g, b, alpha);
    }
  }
}

/**
 * A tiny fixed 3x5 bitmap font covering uppercase A-Z and 0-9 (plus space and
 * a hyphen). Each glyph is five rows of three bits, MSB = leftmost column. Used
 * for optional baked labels/glyphs on sprites; the runtime HUD uses canvas text
 * for live labels. Unknown characters render nothing.
 */
const FONT_3X5: Record<string, number[]> = {
  " ": [0b000, 0b000, 0b000, 0b000, 0b000],
  "-": [0b000, 0b000, 0b111, 0b000, 0b000],
  A: [0b010, 0b101, 0b111, 0b101, 0b101],
  B: [0b110, 0b101, 0b110, 0b101, 0b110],
  C: [0b011, 0b100, 0b100, 0b100, 0b011],
  D: [0b110, 0b101, 0b101, 0b101, 0b110],
  E: [0b111, 0b100, 0b110, 0b100, 0b111],
  F: [0b111, 0b100, 0b110, 0b100, 0b100],
  G: [0b011, 0b100, 0b101, 0b101, 0b011],
  H: [0b101, 0b101, 0b111, 0b101, 0b101],
  I: [0b111, 0b010, 0b010, 0b010, 0b111],
  J: [0b001, 0b001, 0b001, 0b101, 0b010],
  K: [0b101, 0b101, 0b110, 0b101, 0b101],
  L: [0b100, 0b100, 0b100, 0b100, 0b111],
  M: [0b101, 0b111, 0b111, 0b101, 0b101],
  N: [0b101, 0b111, 0b111, 0b111, 0b101],
  O: [0b010, 0b101, 0b101, 0b101, 0b010],
  P: [0b110, 0b101, 0b110, 0b100, 0b100],
  Q: [0b010, 0b101, 0b101, 0b110, 0b011],
  R: [0b110, 0b101, 0b110, 0b101, 0b101],
  S: [0b011, 0b100, 0b010, 0b001, 0b110],
  T: [0b111, 0b010, 0b010, 0b010, 0b010],
  U: [0b101, 0b101, 0b101, 0b101, 0b011],
  V: [0b101, 0b101, 0b101, 0b010, 0b010],
  W: [0b101, 0b101, 0b111, 0b111, 0b101],
  X: [0b101, 0b101, 0b010, 0b101, 0b101],
  Y: [0b101, 0b101, 0b010, 0b010, 0b010],
  Z: [0b111, 0b001, 0b010, 0b100, 0b111],
  "0": [0b111, 0b101, 0b101, 0b101, 0b111],
  "1": [0b010, 0b110, 0b010, 0b010, 0b111],
  "2": [0b110, 0b001, 0b010, 0b100, 0b111],
  "3": [0b111, 0b001, 0b011, 0b001, 0b111],
  "4": [0b101, 0b101, 0b111, 0b001, 0b001],
  "5": [0b111, 0b100, 0b111, 0b001, 0b111],
  "6": [0b111, 0b100, 0b111, 0b101, 0b111],
  "7": [0b111, 0b001, 0b010, 0b010, 0b010],
  "8": [0b111, 0b101, 0b111, 0b101, 0b111],
  "9": [0b111, 0b101, 0b111, 0b001, 0b111],
};

/** Width of a single glyph cell in the baked font (3px glyph + 1px gap). */
export const FONT_GLYPH_W = 4;
/** Height of a glyph in the baked font. */
export const FONT_GLYPH_H = 5;

/**
 * Render `text` with the fixed 3x5 bitmap font at (x, y), top-left anchored.
 * Uppercases input; draws A-Z, 0-9, space and hyphen, skipping unknown glyphs.
 * Fully deterministic (no RNG / time). Pixels out of bounds are clipped.
 */
export function drawText(
  buf: PixelBuffer,
  x: number,
  y: number,
  text: string,
  color: Rgb,
  alpha = 255,
): void {
  let cx = x;
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_3X5[ch];
    if (glyph) {
      for (let row = 0; row < FONT_GLYPH_H; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 3; col++) {
          if ((bits >> (2 - col)) & 1) {
            buf.blend(cx + col, y + row, color[0], color[1], color[2], alpha);
          }
        }
      }
    }
    cx += FONT_GLYPH_W;
  }
}
