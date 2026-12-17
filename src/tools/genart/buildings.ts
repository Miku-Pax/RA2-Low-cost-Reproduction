/**
 * Building sprite generation.
 *
 * Each building renders into a square cell sized to the largest footprint
 * (3x3 tiles = 72px); smaller buildings are centred inside it. Sprites are
 * non-directional. A shared faction ramp gives both factions a cohesive look;
 * the building category drives a small glyph (power bolt, radar dish, gun
 * barrel, ...) so types read apart at a glance.
 *
 * Keys follow `building/<faction>/<id>`, enumerated from the data registry by
 * the orchestrator, which also passes each building's footprint.
 */

import { PixelBuffer } from "./png";
import { fillRoundRect, outline, rngForKey } from "./draw";
import { rampForFaction, type Ramp, type Rgb } from "./style";

/** Largest footprint is 3x3; cell is sized for it so every building fits. */
export const BUILDING_CELL = 72;

export interface BuildingSpriteSpec {
  key: string;
  faction: string;
  category: string;
  footprint: { w: number; h: number };
}

function glyph(buf: PixelBuffer, category: string, cx: number, cy: number, ramp: Ramp): void {
  const hi = ramp.highlight;
  const dark = ramp.shadow;
  const put = (x: number, y: number, c: Rgb, a = 255): void => buf.blend(x, y, c[0], c[1], c[2], a);
  switch (category) {
    case "power":
      // Lightning bolt.
      for (let i = 0; i < 10; i++) put(cx + (i < 5 ? 2 : -2), cy - 8 + i * 1.6, hi);
      break;
    case "radar":
      // Dish ring.
      for (let a = 0; a < Math.PI * 2; a += 0.3) {
        put(Math.round(cx + Math.cos(a) * 7), Math.round(cy + Math.sin(a) * 7), hi);
      }
      break;
    case "refinery":
      put(cx - 6, cy, hi);
      put(cx + 6, cy, hi);
      buf.fillRect(cx - 7, cy - 2, 14, 4, dark[0], dark[1], dark[2], 200);
      break;
    case "defense":
      // Gun barrel pointing up-right.
      for (let i = 0; i < 10; i++) put(cx + i, cy - i, dark);
      break;
    case "super":
      // Bright core.
      buf.fillRect(cx - 3, cy - 3, 6, 6, hi[0], hi[1], hi[2], 255);
      break;
    case "factory":
    case "barracks":
      buf.fillRect(cx - 6, cy + 4, 12, 3, dark[0], dark[1], dark[2], 220);
      break;
    default:
      buf.fillRect(cx - 4, cy - 4, 8, 8, hi[0], hi[1], hi[2], 120);
  }
}

export function drawBuilding(atlas: PixelBuffer, spec: BuildingSpriteSpec, ox: number, oy: number): void {
  const ramp = rampForFaction(spec.faction);
  const cell = new PixelBuffer(BUILDING_CELL, BUILDING_CELL);
  const rng = rngForKey(spec.key);

  // Footprint box, in pixels, centred in the cell. 1 tile == 20px here so a
  // 3x3 fills most of the 72px cell with a small margin.
  const unit = 20;
  const w = Math.min(BUILDING_CELL - 6, spec.footprint.w * unit);
  const h = Math.min(BUILDING_CELL - 6, spec.footprint.h * unit);
  const bx = Math.round((BUILDING_CELL - w) / 2);
  const by = Math.round((BUILDING_CELL - h) / 2);

  fillRoundRect(cell, bx, by, w, h, 3, ramp);

  // A couple of panel lines / rivets for texture.
  const [dr, dg, db] = ramp.shadow;
  for (let i = 0; i < 4; i++) {
    const rx = bx + 3 + rng.int(Math.max(1, w - 6));
    const ry = by + 3 + rng.int(Math.max(1, h - 6));
    cell.blend(rx, ry, dr, dg, db, 180);
  }
  // Top edge highlight.
  const [hr, hg, hb] = ramp.highlight;
  for (let x = bx + 1; x < bx + w - 1; x++) cell.blend(x, by + 1, hr, hg, hb, 90);

  glyph(cell, spec.category, BUILDING_CELL / 2, BUILDING_CELL / 2, ramp);
  outline(cell, bx - 1, by - 1, w + 2, h + 2, [0, 0, 0], 150);

  for (let y = 0; y < BUILDING_CELL; y++) {
    for (let x = 0; x < BUILDING_CELL; x++) {
      const i = (y * BUILDING_CELL + x) * 4;
      if (cell.data[i + 3] === 0) continue;
      atlas.set(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}
