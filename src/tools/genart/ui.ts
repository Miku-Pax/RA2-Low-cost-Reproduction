/**
 * UI sprites: cursors, button/panel frames, selection bracket, faction badges,
 * minimap blip.
 *
 * All non-directional, 24x24, keyed `ui/<name>`. They give the HUD a stable,
 * cohesive RA2-style set of chrome glyphs and complete the atlas. Deterministic
 * (purely geometric; no RNG, no Math.random / time anywhere).
 *
 * Faction marks are ORIGINAL geometric shapes per assets/STYLE_GUIDE.md: the
 * Western Pact uses a chevron ("^"), the Red Union a diamond/lozenge. No
 * real-world or EA insignia.
 */

import { PixelBuffer } from "./png";
import { fillPolygon, fillRectVGradient, type Point } from "./draw";
import { TILE_SIZE, ALLIES_STYLE, SOVIETS_STYLE, type Rgb } from "./style";

export const UI_KEYS = [
  "ui/cursor-default",
  "ui/cursor-attack",
  "ui/cursor-move",
  "ui/button",
  "ui/panel",
  "ui/panel-corner",
  "ui/select-bracket",
  "ui/badge-allies",
  "ui/badge-soviets",
  "ui/blip",
] as const;

export const UI_CELL = TILE_SIZE;

// Steel chrome palette (cool, single bright accent).
const STEEL_HI: Rgb = [196, 206, 220];
const STEEL: Rgb = [150, 160, 176];
const STEEL_MID: Rgb = [104, 114, 130];
const STEEL_DARK: Rgb = [58, 66, 80];
const STEEL_SHADOW: Rgb = [34, 40, 50];
const ACCENT: Rgb = [138, 255, 223];
const RED: Rgb = [214, 64, 64];
const INK: Rgb = [16, 20, 26];

function line(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, c: Rgb, a = 255): void {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  for (;;) {
    buf.blend(x, y, c[0], c[1], c[2], a);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

/** A beveled steel plate: raised look via a light top/left edge + dark bottom/right. */
function bevelPlate(buf: PixelBuffer, x: number, y: number, w: number, h: number): void {
  fillRectVGradient(buf, x, y, w, h, STEEL, STEEL_MID);
  // Top-left bright edge.
  line(buf, x, y, x + w - 1, y, STEEL_HI);
  line(buf, x, y, x, y + h - 1, STEEL_HI);
  // Inner highlight sheen along the top.
  line(buf, x + 1, y + 1, x + w - 2, y + 1, STEEL_HI, 110);
  // Bottom-right dark edge.
  line(buf, x, y + h - 1, x + w - 1, y + h - 1, STEEL_DARK);
  line(buf, x + w - 1, y, x + w - 1, y + h - 1, STEEL_DARK);
}

export function drawUi(atlas: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("ui/".length);
  const cell = new PixelBuffer(TILE_SIZE, TILE_SIZE);
  const c = TILE_SIZE / 2;

  switch (name) {
    case "cursor-default": {
      // Filled arrow with a dark outline so it reads on any background.
      const arrow: Point[] = [
        { x: 4, y: 3 },
        { x: 4, y: 18 },
        { x: 8, y: 14 },
        { x: 11, y: 20 },
        { x: 13, y: 19 },
        { x: 10, y: 13 },
        { x: 15, y: 13 },
      ];
      fillPolygon(cell, arrow, INK, 255);
      const inner: Point[] = [
        { x: 5, y: 5 },
        { x: 5, y: 15 },
        { x: 8, y: 12 },
        { x: 11, y: 17 },
        { x: 12, y: 16 },
        { x: 9, y: 11 },
        { x: 13, y: 11 },
      ];
      fillPolygon(cell, inner, STEEL_HI, 255);
      break;
    }
    case "cursor-move": {
      // Four-way arrow, accent-coloured with a dark halo.
      line(cell, c, 2, c, 21, INK, 255);
      line(cell, 2, c, 21, c, INK, 255);
      line(cell, c, 3, c, 20, ACCENT);
      line(cell, 3, c, 20, c, ACCENT);
      // Arrowheads.
      const heads: Array<[number, number, number, number]> = [
        [c, 3, 3, 1], // up
        [c, 20, 3, -1], // down
      ];
      for (const [hx, hy, len, dir] of heads) {
        line(cell, hx, hy, hx - 2, hy + len * dir, ACCENT);
        line(cell, hx, hy, hx + 2, hy + len * dir, ACCENT);
      }
      line(cell, 3, c, 6, c - 3, ACCENT);
      line(cell, 3, c, 6, c + 3, ACCENT);
      line(cell, 20, c, 17, c - 3, ACCENT);
      line(cell, 20, c, 17, c + 3, ACCENT);
      break;
    }
    case "cursor-attack": {
      // Red targeting reticle: ring with a cross gap.
      for (let a = 0; a < 360; a += 6) {
        const rad = (a * Math.PI) / 180;
        const x = Math.round(c + Math.cos(rad) * 8);
        const y = Math.round(c + Math.sin(rad) * 8);
        cell.blend(x, y, RED[0], RED[1], RED[2], 255);
      }
      line(cell, c, 1, c, 6, RED);
      line(cell, c, 17, c, 22, RED);
      line(cell, 1, c, 6, c, RED);
      line(cell, 17, c, 22, c, RED);
      cell.blend(c, c, RED[0], RED[1], RED[2], 255);
      break;
    }
    case "button": {
      // RA2-style beveled steel plate, filling the cell with a 1px margin.
      bevelPlate(cell, 1, 1, TILE_SIZE - 2, TILE_SIZE - 2);
      break;
    }
    case "panel": {
      // Dark riveted panel field with a faint vertical gradient and rivets.
      fillRectVGradient(cell, 0, 0, TILE_SIZE, TILE_SIZE, STEEL_DARK, STEEL_SHADOW);
      const rivets: Array<[number, number]> = [
        [3, 3],
        [TILE_SIZE - 4, 3],
        [3, TILE_SIZE - 4],
        [TILE_SIZE - 4, TILE_SIZE - 4],
      ];
      for (const [rx, ry] of rivets) {
        cell.blend(rx, ry, STEEL[0], STEEL[1], STEEL[2], 220);
        cell.blend(rx, ry - 1, STEEL_HI[0], STEEL_HI[1], STEEL_HI[2], 160);
      }
      break;
    }
    case "panel-corner": {
      // An L-shaped bevel frame corner for stitching panel borders.
      fillRectVGradient(cell, 0, 0, TILE_SIZE, 4, STEEL, STEEL_MID);
      fillRectVGradient(cell, 0, 0, 4, TILE_SIZE, STEEL, STEEL_MID);
      line(cell, 0, 0, TILE_SIZE - 1, 0, STEEL_HI);
      line(cell, 0, 0, 0, TILE_SIZE - 1, STEEL_HI);
      line(cell, 0, 3, TILE_SIZE - 1, 3, STEEL_DARK, 180);
      line(cell, 3, 0, 3, TILE_SIZE - 1, STEEL_DARK, 180);
      break;
    }
    case "select-bracket": {
      // Four corner brackets (RTS selection marquee), bright accent.
      const m = 2; // margin from the cell edge
      const len = 6; // arm length
      const far = TILE_SIZE - 1 - m;
      const corners: Array<[number, number, number, number]> = [
        [m, m, 1, 1], // top-left
        [far, m, -1, 1], // top-right
        [m, far, 1, -1], // bottom-left
        [far, far, -1, -1], // bottom-right
      ];
      for (const [bx, by, dx, dy] of corners) {
        line(cell, bx, by, bx + dx * len, by, ACCENT);
        line(cell, bx, by, bx, by + dy * len, ACCENT);
        // dark backing one pixel in so it reads over bright sprites too.
        line(cell, bx + dx, by + dy, bx + dx * len, by + dy, INK, 120);
        line(cell, bx + dx, by + dy, bx + dx, by + dy * len, INK, 120);
      }
      break;
    }
    case "badge-allies": {
      // Western Pact chevron "^": an original angular mark on a steel disc.
      badgeDisc(cell, c, ALLIES_STYLE.ramp.base, ALLIES_STYLE.ramp.shadow);
      const chevron: Point[] = [
        { x: c, y: 6 },
        { x: c + 6, y: 15 },
        { x: c + 3, y: 15 },
        { x: c, y: 11 },
        { x: c - 3, y: 15 },
        { x: c - 6, y: 15 },
      ];
      fillPolygon(cell, chevron, ALLIES_STYLE.glass, 255);
      break;
    }
    case "badge-soviets": {
      // Red Union diamond/lozenge: an original geometric mark on a steel disc.
      badgeDisc(cell, c, SOVIETS_STYLE.ramp.base, SOVIETS_STYLE.ramp.shadow);
      const diamond: Point[] = [
        { x: c, y: 5 },
        { x: c + 6, y: c },
        { x: c, y: TILE_SIZE - 5 },
        { x: c - 6, y: c },
      ];
      fillPolygon(cell, diamond, SOVIETS_STYLE.glass, 255);
      break;
    }
    case "blip": {
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          const dx = x - c;
          const dy = y - c;
          if (dx * dx + dy * dy <= 9) cell.set(x, y, ACCENT[0], ACCENT[1], ACCENT[2], 255);
        }
      }
      break;
    }
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const i = (y * TILE_SIZE + x) * 4;
      if (cell.data[i + 3] === 0) continue;
      atlas.blend(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}

/** Fill a round steel disc with a dark ring, used as a faction-badge backing. */
function badgeDisc(buf: PixelBuffer, c: number, fill: Rgb, ring: Rgb): void {
  const r = 10;
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const d = Math.hypot(x - c, y - c);
      if (d <= r - 1.5) {
        const t = 1 - d / r;
        buf.set(
          x,
          y,
          Math.round(fill[0] * (0.7 + 0.4 * t)),
          Math.round(fill[1] * (0.7 + 0.4 * t)),
          Math.round(fill[2] * (0.7 + 0.4 * t)),
          255,
        );
      } else if (d <= r) {
        buf.blend(x, y, ring[0], ring[1], ring[2], 255);
      }
    }
  }
}
