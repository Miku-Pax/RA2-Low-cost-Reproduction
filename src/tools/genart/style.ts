/**
 * Enforced style constants for the art pipeline (see assets/STYLE_GUIDE.md).
 *
 * Everything here is deterministic data: tile size, sprite boxes, the 8-facing
 * order, and the two faction colour ramps plus the shared neutral terrain ramp.
 * The genart scripts import these so the generated atlases always match the
 * documented spec.
 */

import { TILE_SIZE } from "../../engine/types";

export { TILE_SIZE };

/** Unit sprite box (vehicles/most units). Infantry are drawn smaller inside it. */
export const UNIT_BOX = 48;
/** Infantry visual footprint inside the unit box. */
export const INFANTRY_BOX = 32;
/** Building sprites are sized to whole-tile footprints at this per-tile size. */
export const BUILDING_TILE = TILE_SIZE;
/** Number of facings generated per directional unit sprite. */
export const FACINGS = 8;

/** An RGB triple. */
export type Rgb = [number, number, number];

/** A small ordered colour ramp (dark -> light) for shading a material. */
export interface Ramp {
  /** shadow, base, mid, light, highlight */
  shadow: Rgb;
  base: Rgb;
  mid: Rgb;
  light: Rgb;
  highlight: Rgb;
}

/** Western Pact: cool steel / blue. */
export const ALLIES_RAMP: Ramp = {
  shadow: [24, 38, 64],
  base: [38, 72, 128],
  mid: [64, 110, 176],
  light: [110, 160, 214],
  highlight: [186, 214, 240],
};

/** Red Union: olive / red. */
export const SOVIETS_RAMP: Ramp = {
  shadow: [52, 20, 20],
  base: [122, 38, 34],
  mid: [168, 60, 44],
  light: [202, 96, 64],
  highlight: [232, 168, 120],
};

/** Neutral metal used for shared buildings and the Base Crawler. */
export const NEUTRAL_RAMP: Ramp = {
  shadow: [40, 44, 40],
  base: [78, 84, 76],
  mid: [112, 118, 108],
  light: [150, 156, 144],
  highlight: [196, 200, 188],
};

/** Terrain base colours (match the renderer's fallback palette family). */
export const TERRAIN: Record<string, Ramp> = {
  grass: {
    shadow: [34, 52, 32],
    base: [52, 84, 48],
    mid: [66, 104, 58],
    light: [86, 128, 72],
    highlight: [120, 158, 96],
  },
  dirt: {
    shadow: [60, 46, 30],
    base: [92, 70, 44],
    mid: [116, 90, 58],
    light: [142, 114, 78],
    highlight: [170, 142, 104],
  },
  water: {
    shadow: [18, 40, 68],
    base: [28, 62, 100],
    mid: [40, 86, 132],
    light: [64, 118, 168],
    highlight: [110, 170, 210],
  },
  rock: {
    shadow: [40, 40, 44],
    base: [66, 66, 70],
    mid: [92, 92, 96],
    light: [120, 120, 124],
    highlight: [156, 156, 160],
  },
  ore: {
    shadow: [86, 70, 20],
    base: [130, 108, 34],
    mid: [168, 142, 48],
    light: [206, 180, 72],
    highlight: [240, 220, 120],
  },
  gem: {
    shadow: [56, 30, 78],
    base: [90, 48, 122],
    mid: [124, 72, 160],
    light: [162, 112, 200],
    highlight: [206, 170, 234],
  },
  road: {
    shadow: [58, 58, 50],
    base: [86, 86, 76],
    mid: [106, 106, 94],
    light: [128, 128, 114],
    highlight: [150, 150, 136],
  },
};

/** Select the faction ramp for a sprite key's `/<faction>/` segment. */
export function rampForFaction(faction: string): Ramp {
  if (faction === "allies") return ALLIES_RAMP;
  if (faction === "soviets") return SOVIETS_RAMP;
  return NEUTRAL_RAMP;
}

/**
 * A faction's full visual language: its body ramp plus the signature accent /
 * trim / glass colours the generators paint as warm-cool contrast points
 * (glowing cockpits, red embers, panel seams). See assets/STYLE_GUIDE.md.
 */
export interface FactionStyle {
  /** Logical faction id (`allies`, `soviets`, `neutral`). */
  faction: string;
  /** The body material ramp. */
  ramp: Ramp;
  /** Primary accent for marks, seams and highlights. */
  accent: Rgb;
  /** Secondary trim colour for plating edges / stripes. */
  trim: Rgb;
  /** Glowing glass / vent / emitter colour (the warm-cool contrast point). */
  glass: Rgb;
}

/** Western Pact: cool steel body, bright cyan glass, pale blue trim. */
export const ALLIES_STYLE: FactionStyle = {
  faction: "allies",
  ramp: ALLIES_RAMP,
  accent: [96, 196, 240],
  trim: [150, 196, 232],
  glass: [128, 224, 255],
};

/** Red Union: olive/red body, amber embers, rust trim. */
export const SOVIETS_STYLE: FactionStyle = {
  faction: "soviets",
  ramp: SOVIETS_RAMP,
  accent: [228, 84, 48],
  trim: [150, 88, 56],
  glass: [255, 184, 96],
};

/** Neutral: steel-grey body with a muted amber lamp accent. */
export const NEUTRAL_STYLE: FactionStyle = {
  faction: "neutral",
  ramp: NEUTRAL_RAMP,
  accent: [196, 200, 188],
  trim: [120, 124, 114],
  glass: [206, 196, 150],
};

/** Select the full {@link FactionStyle} for a faction segment. */
export function factionStyle(faction: string): FactionStyle {
  if (faction === "allies") return ALLIES_STYLE;
  if (faction === "soviets") return SOVIETS_STYLE;
  return NEUTRAL_STYLE;
}

/** Light direction: top-left, per the style guide. */
export const LIGHT: { x: number; y: number } = { x: -0.7071, y: -0.7071 };
