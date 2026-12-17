/**
 * Faction build orders, tech progression, and the per-difficulty tuning that
 * scales the whole AI.
 *
 * A build order is an ordered list of building defIds the AI wants on the
 * battlefield. The AI walks the list and builds the first entry it does not yet
 * own whose prerequisites are satisfied, so the sequence is always played out
 * respecting the tech tree (prereqs are defined in the data tables, never here).
 *
 * Difficulty scales three independent dials:
 *   - `cadenceMs`:  how much sim time passes between AI "thinks" (slower on
 *                   Easy, faster on Hard). This is applied by the controller.
 *   - `buildHandicapMs`: an extra delay the AI imposes on itself before it will
 *                   start each new structure/unit batch (a self-handicap, NOT a
 *                   game rule). Easy sits on its hands longer; Hard barely does.
 *   - `armyTarget`: how many combat units the AI masses before it attacks, and
 *                   the wave size. Bigger on Hard.
 *
 * HARD ECONOMY HANDICAP (documented bonus): Hard — and only Hard — receives a
 * small deterministic credit trickle each think so its faster build order is not
 * starved. The value is {@link HARD_CREDIT_TRICKLE} credits per think. This is a
 * modest, documented ECONOMY bonus only: Hard never gains map vision, never sees
 * through fog, and never issues commands it could not legally afford or place.
 * Easy and Normal receive zero bonus.
 */

import type { FactionId } from "../../engine/types";

export type Difficulty = "easy" | "normal" | "hard";

/**
 * Credits granted to a HARD AI player per think tick. Documented economy
 * handicap (see module header). 0 for Easy/Normal. At the default Hard cadence
 * (~400ms) this is roughly 60 credits/sec — enough to keep a faster build order
 * fed without replacing the need to harvest.
 */
export const HARD_CREDIT_TRICKLE = 25;

export interface DifficultyConfig {
  /** Sim-time between AI decision passes. */
  cadenceMs: number;
  /** Self-imposed delay before starting each new build batch. */
  buildHandicapMs: number;
  /** Combat units massed before launching an attack wave. */
  armyTarget: number;
  /** Credits granted per think (Hard only; see HARD_CREDIT_TRICKLE). */
  creditTrickle: number;
  /** Max simultaneous units the AI keeps queued in a production building. */
  maxQueuePerBuilding: number;
  /** Whether the AI builds static defenses proactively. */
  buildsDefenses: boolean;
}

export const DIFFICULTY: Record<Difficulty, DifficultyConfig> = {
  easy: {
    cadenceMs: 900,
    buildHandicapMs: 6000,
    armyTarget: 4,
    creditTrickle: 0,
    maxQueuePerBuilding: 1,
    buildsDefenses: false,
  },
  normal: {
    cadenceMs: 600,
    buildHandicapMs: 2500,
    armyTarget: 8,
    creditTrickle: 0,
    maxQueuePerBuilding: 2,
    buildsDefenses: true,
  },
  hard: {
    cadenceMs: 400,
    buildHandicapMs: 0,
    armyTarget: 14,
    creditTrickle: HARD_CREDIT_TRICKLE,
    maxQueuePerBuilding: 3,
    buildsDefenses: true,
  },
};

/**
 * The core base build order, shared by both factions because the economy /
 * production spine is neutral. Ordered by priority; the AI builds the first
 * missing entry whose prereqs are met. Power plants are interleaved so the base
 * stays out of brownout as consumers come online (economy.ts adds extra power
 * reactively on top of this).
 */
const CORE_BUILD_ORDER: string[] = [
  "power-plant",
  "ore-refinery",
  "barracks",
  "power-plant",
  "war-factory",
  "radar-post",
  "power-plant",
];

/** Faction-specific tail (defenses + tech). Appended after the core spine. */
const FACTION_TAIL: Record<FactionId, string[]> = {
  allies: ["tech-lab", "allies-bunker"],
  soviets: ["tech-lab", "soviets-flak-cannon"],
};

/** The full ordered building wishlist for a faction. */
export function buildOrderFor(faction: FactionId): string[] {
  return [...CORE_BUILD_ORDER, ...FACTION_TAIL[faction]];
}

/**
 * The combat units each faction trains, cheapest/most-flexible first. The
 * military layer picks from the front of this list that is currently buildable
 * (prereqs satisfied + affordable). Harvesters and MCVs are intentionally
 * excluded; those are the economy layer's concern.
 */
const ARMY_UNITS: Record<FactionId, string[]> = {
  allies: [
    "allies-rifleman",
    "allies-hunter-tank",
    "allies-scout-buggy",
    "allies-phantom-tank",
  ],
  soviets: [
    "soviets-trooper",
    "soviets-rhombus-mbt",
    "soviets-scout",
    "soviets-doomhammer",
  ],
};

export function armyUnitsFor(faction: FactionId): string[] {
  return ARMY_UNITS[faction];
}

/** Fast, cheap scouting unit for each faction (role vehicle, high vision). */
export function scoutUnitFor(faction: FactionId): string {
  return faction === "allies" ? "allies-scout-buggy" : "soviets-scout";
}

/** Harvester unit id for each faction. */
export function harvesterUnitFor(faction: FactionId): string {
  return faction === "allies" ? "allies-warp-harvester" : "soviets-ore-crawler";
}
