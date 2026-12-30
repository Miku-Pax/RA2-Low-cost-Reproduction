import { TILE_SIZE, type TileCoord, type Vec2 } from "../../engine/types";
import type { Fog } from "../../engine/map/fog";
import { getBuilding } from "../data";
import { canPlaceBuilding } from "../sim/production";
import type { World } from "../sim/world";

/**
 * Pure helpers for the RA2 manual building-placement UI (FEAT-004).
 *
 * These are extracted from {@link MatchView} so the mouse->tile math and the
 * view-side legality check are unit-testable without a canvas or DOM. They read
 * the world + fog only and never mutate the sim (golden rule 1).
 */

/** A building footprint in tiles. */
export interface Footprint {
  w: number;
  h: number;
}

/**
 * The footprint origin (top-left) tile for a footprint centred under a world
 * point. {@link placeBuilding} anchors a building's transform at its footprint
 * CENTRE (`(origin + footprint/2) * TILE_SIZE`), so to centre the footprint on
 * the cursor we invert that: `origin = round(worldPoint/TILE_SIZE - footprint/2)`.
 * Rounding (rather than floor) keeps the footprint visually centred on the tile
 * nearest the cursor at any zoom.
 */
export function footprintOriginFromWorld(worldPt: Vec2, fp: Footprint): TileCoord {
  const tx = Math.round(worldPt.x / TILE_SIZE - fp.w / 2);
  const ty = Math.round(worldPt.y / TILE_SIZE - fp.h / 2);
  return { tx, ty };
}

/**
 * The footprint origin tile for a building `defId` centred under a world point.
 * Returns `undefined` when the def is unknown (nothing to place).
 */
export function placementOrigin(defId: string, worldPt: Vec2): TileCoord | undefined {
  const def = getBuilding(defId);
  if (!def) return undefined;
  return footprintOriginFromWorld(worldPt, def.footprint);
}

/**
 * View-side placement legality for the green/red preview and the left-click
 * gate. A tile is legal (green) when BOTH:
 *   1. the sim accepts it ({@link canPlaceBuilding}: buildable terrain, no
 *      overlap, within build radius of a yard); and
 *   2. every footprint tile is revealed for the player (visible OR explored) -
 *      RA2 forbids building on unrevealed shroud, which the sim does not check.
 *
 * Pure and read-only, so it drives both the preview colour and the click gate
 * without touching the sim.
 */
export function canPlaceForView(
  world: World,
  fog: Fog,
  playerId: number,
  defId: string,
  at: TileCoord,
): boolean {
  const def = getBuilding(defId);
  if (!def) return false;
  if (!canPlaceBuilding(world, playerId, defId, at)) return false;
  const { w, h } = def.footprint;
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const tx = at.tx + dx;
      const ty = at.ty + dy;
      if (!fog.visible(playerId, tx, ty) && !fog.explored(playerId, tx, ty)) {
        return false; // unrevealed shroud: cannot build here
      }
    }
  }
  return true;
}
