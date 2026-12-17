/**
 * Shared atlas frame-map types.
 *
 * The art pipeline (`src/tools/genart`) writes one PNG per atlas plus a JSON
 * frame map of the same name. The runtime {@link AtlasProvider} reads those
 * JSON maps to resolve a `sprite` string key into pixel rectangles.
 *
 * A directional sprite (units) records 8 frames, one per facing in the engine's
 * 0..7 convention (0 = east, counter-clockwise). Non-directional sprites
 * (buildings, terrain, effects, ui) record a single frame; facing is ignored.
 *
 * These types are consumed by both Node (generation) and the browser (runtime),
 * so they stay free of any environment-specific imports.
 */

/** A rectangle inside an atlas image, in source pixels. */
export interface AtlasFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One sprite's frames. `directional` sprites hold exactly 8 facings. */
export interface AtlasSprite {
  directional: boolean;
  frames: AtlasFrame[];
}

/** A whole atlas: the image file it belongs to plus every sprite it contains. */
export interface AtlasFrameMap {
  /** Atlas image file name, e.g. "units.png". */
  image: string;
  /** Power-of-two atlas dimensions. */
  width: number;
  height: number;
  /** sprite key -> frames. */
  sprites: Record<string, AtlasSprite>;
}

/** Pick the frame index for a facing, clamped into 0..(count-1). */
export function frameForFacing(sprite: AtlasSprite, facing: number): AtlasFrame {
  if (!sprite.directional || sprite.frames.length <= 1) return sprite.frames[0];
  const n = sprite.frames.length;
  const f = ((Math.round(facing) % n) + n) % n;
  return sprite.frames[f];
}
