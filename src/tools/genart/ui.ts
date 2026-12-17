/**
 * UI sprites: cursors, button/panel frames, minimap blips.
 *
 * All non-directional, 24x24, keyed `ui/<name>`. They give the HUD a stable set
 * of chrome glyphs and complete the atlas. Deterministic (no RNG needed; purely
 * geometric).
 */

import { PixelBuffer } from "./png";
import { TILE_SIZE, type Rgb } from "./style";

export const UI_KEYS = [
  "ui/cursor-default",
  "ui/cursor-attack",
  "ui/cursor-move",
  "ui/button",
  "ui/panel",
  "ui/blip",
] as const;

export const UI_CELL = TILE_SIZE;

const STEEL: Rgb = [150, 160, 176];
const STEEL_DARK: Rgb = [70, 78, 92];
const ACCENT: Rgb = [138, 255, 223];
const RED: Rgb = [214, 64, 64];

function line(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, c: Rgb): void {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  for (;;) {
    buf.set(x, y, c[0], c[1], c[2], 255);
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

export function drawUi(atlas: PixelBuffer, key: string, ox: number, oy: number): void {
  const name = key.slice("ui/".length);
  const cell = new PixelBuffer(TILE_SIZE, TILE_SIZE);
  const c = TILE_SIZE / 2;

  switch (name) {
    case "cursor-default":
      // Arrow.
      line(cell, 4, 3, 4, 17, ACCENT);
      line(cell, 4, 3, 14, 13, ACCENT);
      line(cell, 4, 17, 8, 13, ACCENT);
      line(cell, 8, 13, 14, 13, ACCENT);
      break;
    case "cursor-move":
      line(cell, c, 3, c, 20, ACCENT);
      line(cell, 3, c, 20, c, ACCENT);
      break;
    case "cursor-attack":
      line(cell, 3, 3, 20, 20, RED);
      line(cell, 20, 3, 3, 20, RED);
      break;
    case "button":
      cell.fillRect(2, 2, TILE_SIZE - 4, TILE_SIZE - 4, STEEL[0], STEEL[1], STEEL[2], 255);
      cell.fillRect(2, 2, TILE_SIZE - 4, 3, 255, 255, 255, 40);
      line(cell, 2, 2, TILE_SIZE - 3, 2, STEEL_DARK);
      line(cell, 2, TILE_SIZE - 3, TILE_SIZE - 3, TILE_SIZE - 3, STEEL_DARK);
      break;
    case "panel":
      cell.fillRect(0, 0, TILE_SIZE, TILE_SIZE, STEEL_DARK[0], STEEL_DARK[1], STEEL_DARK[2], 220);
      line(cell, 0, 0, TILE_SIZE - 1, 0, STEEL);
      line(cell, 0, 0, 0, TILE_SIZE - 1, STEEL);
      break;
    case "blip":
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          const dx = x - c;
          const dy = y - c;
          if (dx * dx + dy * dy <= 9) cell.set(x, y, ACCENT[0], ACCENT[1], ACCENT[2], 255);
        }
      }
      break;
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const i = (y * TILE_SIZE + x) * 4;
      if (cell.data[i + 3] === 0) continue;
      atlas.set(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}
