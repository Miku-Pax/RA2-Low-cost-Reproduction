/**
 * Core shared types and interface contracts for the Red Tide engine.
 *
 * This file is the canonical contract that all subsystems (ECS, pathfinding,
 * economy, production, combat, rendering, input, AI) depend on. Subagents
 * implementing individual systems MUST conform to these types rather than
 * inventing their own. Extend this file additively; do not break existing
 * shapes.
 */

/** A 2D vector in world (pixel) space. */
export interface Vec2 {
  x: number;
  y: number;
}

/** A tile coordinate in the map grid. */
export interface TileCoord {
  tx: number;
  ty: number;
}

/** Faction identifiers. The game ships two playable factions. */
export type FactionId = "allies" | "soviets";

/** Player kinds. */
export type PlayerKind = "human" | "ai" | "neutral";

/** Opaque numeric entity handle. 0 is reserved for "no entity". */
export type EntityId = number;

/** Fixed simulation timestep in milliseconds (60 Hz logic). */
export const FIXED_STEP_MS = 1000 / 60;

/** World constants. Tiles are square. */
export const TILE_SIZE = 24;

/** Terrain classification per tile. */
export type TerrainKind = "land" | "water" | "rock" | "ore" | "gem" | "road";

/** Passability flags used by pathfinding. */
export interface TilePassability {
  land: boolean;
  water: boolean;
}

/** A player participating in a match. */
export interface Player {
  id: number;
  kind: PlayerKind;
  faction: FactionId;
  credits: number;
  power: { produced: number; consumed: number };
  color: string;
  defeated: boolean;
  /** Team/alliance id; players sharing a teamId do not fight. */
  teamId: number;
}

/** Result of a single logic tick for observers (renderer, HUD, tests). */
export interface TickInfo {
  tick: number;
  simTimeMs: number;
}
