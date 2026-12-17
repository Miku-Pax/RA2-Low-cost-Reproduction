/**
 * Art pipeline orchestrator (run via `npm run genart`).
 *
 * Enumerates every `sprite` key used by the content registry (src/game/data)
 * plus the fixed terrain/effect/ui key sets, packs each category into a
 * power-of-two atlas, renders the sprites deterministically, and writes one
 * PNG + one JSON frame map per category into src/assets/atlases/.
 *
 * Determinism: all detail derives from a per-key seeded RNG and the PNG encoder
 * uses stored zlib blocks, so repeated runs produce byte-for-byte identical
 * files. The coverage test asserts every data sprite key resolves to a frame.
 *
 * This module is Node-only (filesystem + process). It is never imported by the
 * browser bundle; the runtime reads the JSON frame maps and PNGs it emits.
 */

import { getBuilding, getUnit, UNITS, BUILDINGS } from "../../game/data";
import type { AtlasFrame, AtlasFrameMap, AtlasSprite } from "../../engine/render/atlas";
import { PixelBuffer, encodePng } from "./png";
import { drawTerrain, TERRAIN_KEYS, TERRAIN_CELL } from "./terrain";
import { drawEffect, EFFECT_KEYS, EFFECT_CELL } from "./effects";
import { drawUi, UI_KEYS, UI_CELL } from "./ui";
import { drawBuilding, BUILDING_CELL } from "./buildings";
import { drawUnit, UNIT_CELL, FACINGS } from "./units";

/** Smallest power of two >= n. */
function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

interface PackResult {
  atlas: AtlasFrameMap;
  buffer: PixelBuffer;
}

/** A sprite to pack: its key, cell width/height, directional flag, and drawer. */
interface PackItem {
  key: string;
  cellW: number;
  cellH: number;
  frames: number;
  directional: boolean;
  draw: (buf: PixelBuffer, ox: number, oy: number) => void;
}

/**
 * Pack items into a grid atlas. Each item occupies `frames` horizontal cells
 * (units use 8 for facings). Cells are laid out left-to-right, top-to-bottom in
 * a fixed number of columns so the layout is deterministic.
 */
function packAtlas(image: string, items: PackItem[], cols: number): PackResult {
  const cellW = Math.max(...items.map((i) => i.cellW));
  const cellH = Math.max(...items.map((i) => i.cellH));
  // Each item spans `frames` columns; place items so none straddles a row wrap.
  const layout: Array<{ item: PackItem; col: number; row: number }> = [];
  let col = 0;
  let row = 0;
  for (const item of items) {
    if (col + item.frames > cols) {
      col = 0;
      row++;
    }
    layout.push({ item, col, row });
    col += item.frames;
    if (col >= cols) {
      col = 0;
      row++;
    }
  }
  const rows = layout.reduce((m, l) => Math.max(m, l.row + 1), 0);
  const width = nextPow2(cols * cellW);
  const height = nextPow2(rows * cellH);
  const buffer = new PixelBuffer(width, height);

  const sprites: Record<string, AtlasSprite> = {};
  for (const { item, col: c, row: r } of layout) {
    const ox = c * cellW;
    const oy = r * cellH;
    item.draw(buffer, ox, oy);
    const frames: AtlasFrame[] = [];
    for (let f = 0; f < item.frames; f++) {
      frames.push({ x: ox + f * item.cellW, y: oy, w: item.cellW, h: item.cellH });
    }
    sprites[item.key] = { directional: item.directional, frames };
  }

  return { atlas: { image, width, height, sprites }, buffer };
}

/** Build the terrain atlas. */
function buildTerrain(): PackResult {
  const items: PackItem[] = TERRAIN_KEYS.map((key) => ({
    key,
    cellW: TERRAIN_CELL,
    cellH: TERRAIN_CELL,
    frames: 1,
    directional: false,
    draw: (buf, ox, oy) => drawTerrain(buf, key, ox, oy),
  }));
  return packAtlas("terrain.png", items, 8);
}

/** Build the effects atlas. */
function buildEffects(): PackResult {
  const items: PackItem[] = EFFECT_KEYS.map((key) => ({
    key,
    cellW: EFFECT_CELL,
    cellH: EFFECT_CELL,
    frames: 1,
    directional: false,
    draw: (buf, ox, oy) => drawEffect(buf, key, ox, oy),
  }));
  return packAtlas("effects.png", items, 8);
}

/** Build the UI atlas. */
function buildUi(): PackResult {
  const items: PackItem[] = UI_KEYS.map((key) => ({
    key,
    cellW: UI_CELL,
    cellH: UI_CELL,
    frames: 1,
    directional: false,
    draw: (buf, ox, oy) => drawUi(buf, key, ox, oy),
  }));
  return packAtlas("ui.png", items, 8);
}

/** Build the buildings atlas from the data registry (stable key order). */
function buildBuildings(): PackResult {
  const keys = Object.keys(BUILDINGS).sort();
  const items: PackItem[] = keys.map((id) => {
    const def = getBuilding(id)!;
    return {
      key: def.sprite,
      cellW: BUILDING_CELL,
      cellH: BUILDING_CELL,
      frames: 1,
      directional: false,
      draw: (buf, ox, oy) =>
        drawBuilding(
          buf,
          { key: def.sprite, faction: def.faction, category: def.category, footprint: def.footprint },
          ox,
          oy,
        ),
    };
  });
  return packAtlas("buildings.png", items, 8);
}

/** Build the units atlas: 8 facings per unit. */
function buildUnits(): PackResult {
  const keys = Object.keys(UNITS).sort();
  const items: PackItem[] = keys.map((id) => {
    const def = getUnit(id)!;
    return {
      key: def.sprite,
      cellW: UNIT_CELL,
      cellH: UNIT_CELL,
      frames: FACINGS,
      directional: true,
      draw: (buf, ox, oy) =>
        drawUnit(buf, { key: def.sprite, faction: def.faction, role: def.role }, ox, oy),
    };
  });
  // 16 columns = two 8-facing units per row.
  return packAtlas("units.png", items, 16);
}

/** All atlases, keyed by base name. */
export function buildAllAtlases(): Record<string, PackResult> {
  return {
    terrain: buildTerrain(),
    buildings: buildBuildings(),
    units: buildUnits(),
    effects: buildEffects(),
    ui: buildUi(),
  };
}

/** Deterministically encode every atlas to PNG bytes + frame-map JSON. */
export function encodeAllAtlases(): Record<string, { png: Uint8Array; json: string }> {
  const out: Record<string, { png: Uint8Array; json: string }> = {};
  for (const [name, result] of Object.entries(buildAllAtlases())) {
    out[name] = {
      png: encodePng(result.buffer),
      json: JSON.stringify(result.atlas, null, 2) + "\n",
    };
  }
  return out;
}

/** Write all atlases to disk. Node-only; invoked by the `genart` CLI. */
export async function writeAllAtlases(): Promise<string[]> {
  const { writeFile, mkdir } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const path = await import("node:path");

  const here = path.dirname(fileURLToPath(import.meta.url));
  const outDir = path.resolve(here, "../../assets/atlases");
  await mkdir(outDir, { recursive: true });

  const written: string[] = [];
  const encoded = encodeAllAtlases();
  for (const [name, { png, json }] of Object.entries(encoded)) {
    const pngPath = path.join(outDir, `${name}.png`);
    const jsonPath = path.join(outDir, `${name}.json`);
    await writeFile(pngPath, png);
    await writeFile(jsonPath, json);
    written.push(pngPath, jsonPath);
  }
  return written;
}
