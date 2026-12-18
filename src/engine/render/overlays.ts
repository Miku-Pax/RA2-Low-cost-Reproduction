import type { FactionId } from "../types";

/**
 * Pure helpers for the renderer's world-space identifiability overlays
 * (FEAT-007). These compute the colours, text and draw predicates for the
 * owner ring, persistent health bar + faction strip, type badge and name
 * label drawn by `Renderer` in `world.ts`.
 *
 * They are deliberately free of any canvas/DOM access so the overlay logic is
 * unit-testable without a rendering context (the canvas drawing in `world.ts`
 * only consumes the values these functions return). GOLDEN RULE 1 still holds:
 * nothing here reads or mutates sim state; callers pass in already-resolved
 * render-time data.
 */

/** The faction field on a unit/building def (allies/soviets or neutral). */
export type OverlayFaction = FactionId | "neutral";

/**
 * FIXED faction colours, independent of the per-player owner colour. The owner
 * ring encodes *whose* an entity is (player colour); this strip encodes *which
 * faction* it is, so the side still reads even when two players share a
 * faction. Western Pact = cool steel blue, Red Union = red, neutral = grey.
 */
const FACTION_COLORS: Record<OverlayFaction, string> = {
  allies: "#4a9fe0",
  soviets: "#d8433a",
  neutral: "#9aa0a6",
};

/** Fixed faction colour for the world-space faction strip. */
export function factionColor(faction: OverlayFaction | undefined): string {
  return FACTION_COLORS[faction ?? "neutral"] ?? FACTION_COLORS.neutral;
}

/**
 * FIXED faction ACCENT colours for the renderer's trim/accent pass on SHARED
 * (neutral) buildings. These are deliberately brighter/warmer than the subdued
 * `factionColor` strip so a steel-blue (Western Pact) vs olive/red (Red Union)
 * accent band reads clearly on the body. Neutral/undecided owners get no accent
 * (see {@link accentFactionColor} returning undefined).
 */
const FACTION_ACCENT_COLORS: Record<FactionId, string> = {
  allies: "#6fc4ff", // cool steel-blue trim
  soviets: "#e06a2a", // olive/red warm trim
};

/**
 * The faction accent colour to paint on a building for the given OWNER faction,
 * or `undefined` when there is no owner faction. This is what makes the SAME
 * `faction: "neutral"` building (barracks, war factory, refinery, ...) read as
 * Western Pact vs Red Union: the base atlas frame is identical for both sides,
 * so the renderer overlays an owner-faction accent. Pure; the caller resolves
 * the owner player's faction from the sim and passes it in.
 */
export function accentFactionColor(ownerFaction: FactionId | undefined): string | undefined {
  if (!ownerFaction) return undefined;
  return FACTION_ACCENT_COLORS[ownerFaction];
}

/**
 * Whether a building should get the renderer's faction-accent trim pass. Only
 * SHARED buildings (`faction: "neutral"`) need it, because faction-specific
 * structures already bake their side's palette into the atlas frame. Applying
 * it to a faction-tagged building would double up, so we skip those.
 */
export function shouldAccentBuilding(def: Pick<OverlayDef, "faction">): boolean {
  return def.faction === "neutral";
}

/** Minimal def shape the overlay helpers read (unit or building def). */
export interface OverlayDef {
  name: string;
  faction: OverlayFaction;
  /** Building category (buildings only). */
  category?: string;
  /** Unit role (units only). */
  role?: string;
  /** Building footprint in tiles (buildings only); sizes markers/accents. */
  footprint?: { w: number; h: number };
}

/** World tile size in pixels (mirrors `engine/types.ts#TILE_SIZE`). */
const TILE_PX = 24;

/**
 * On-screen pixel size (half-width/half-height from the entity centre) of a
 * building footprint at the given camera zoom. The renderer draws the owner
 * marker and the shared-building faction accent to this extent so they frame
 * the building's real body (2x2 ~48px, 3x3 ~72px world) instead of a fixed
 * one-tile box sized from the selection radius. Pure; no canvas/DOM access.
 */
export function footprintHalfExtentPx(
  footprint: { w: number; h: number } | undefined,
  zoom: number,
  fallbackHalfPx: number,
): { halfW: number; halfH: number } {
  if (!footprint) return { halfW: fallbackHalfPx, halfH: fallbackHalfPx };
  return {
    halfW: (footprint.w * TILE_PX * zoom) / 2,
    halfH: (footprint.h * TILE_PX * zoom) / 2,
  };
}

/** The name label text for an entity, straight from its original def.name. */
export function labelText(def: Pick<OverlayDef, "name">): string {
  return def.name;
}

/**
 * A short (1-2 char) glyph for the type badge, derived from a building
 * category or a unit role so the kind reads without selecting. Original
 * geometric/letter glyphs only (no trademarked insignia).
 */
export function badgeGlyph(def: Pick<OverlayDef, "category" | "role">): string {
  if (def.category) return BUILDING_CATEGORY_GLYPH[def.category] ?? "B";
  if (def.role) return UNIT_ROLE_GLYPH[def.role] ?? "U";
  return "?";
}

const BUILDING_CATEGORY_GLYPH: Record<string, string> = {
  yard: "Y",
  power: "P",
  refinery: "R",
  barracks: "B",
  factory: "F",
  tech: "T",
  defense: "D",
  wall: "W",
  radar: "A",
  super: "S",
};

const UNIT_ROLE_GLYPH: Record<string, string> = {
  infantry: "I",
  vehicle: "V",
  aircraft: "A",
  ship: "S",
  harvester: "H",
  mcv: "M",
};

/**
 * Whether to draw the persistent health bar + faction strip. We skip it when
 * the entity is too small on screen (zoomed out) to avoid clutter; the caller
 * passes the on-screen radius in pixels and a minimum threshold.
 */
export function shouldDrawPersistentBar(onScreenRadiusPx: number, minRadiusPx = 6): boolean {
  return onScreenRadiusPx >= minRadiusPx;
}

/**
 * Whether to draw the name label. Always shown when selected or hovered; also
 * shown for everything once zoomed past a high-zoom threshold (a compact
 * always-on label). `highZoomLabels` lets the caller disable the zoom-driven
 * labels if desired.
 */
export function shouldShowLabel(args: {
  selected: boolean;
  hovered: boolean;
  zoom: number;
  highZoomThreshold?: number;
  highZoomLabels?: boolean;
}): boolean {
  if (args.selected || args.hovered) return true;
  const highZoomLabels = args.highZoomLabels ?? true;
  const threshold = args.highZoomThreshold ?? 2.4;
  return highZoomLabels && args.zoom >= threshold;
}
