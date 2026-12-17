/**
 * Content data schema (FROZEN) for Red Tide.
 *
 * Mirrors section 5 of `.tasks/10-interface-contracts.md`. These types are the
 * shared contract between the data tables (units/buildings/factions) and every
 * system that resolves a `defId` into balance values. Changing a shape here
 * requires updating the contract document and all consumers.
 *
 * Design rules enforced across this layer:
 *  - Balance numbers live only in `src/game/data`; systems never hard-code them.
 *  - Art/audio keys (`sprite`) are plain strings resolved later by the asset
 *    registry; the data layer only guarantees they are internally consistent.
 *  - ALL names are original. No trademarked / EA Red Alert terms (see the
 *    denylist test in `index.test.ts`).
 */

import type { FactionId } from "../../engine/types";
// `ArmorKind` is owned by the ECS layer (health.armor) so there is a single
// source of truth; re-export it here as part of the data schema surface.
import type { ArmorKind } from "../../engine/ecs";

export type { FactionId };
export type { ArmorKind };

/**
 * Damage classes. Each weapon deals exactly one kind; the multiplier table
 * below maps (DamageKind x ArmorKind) to a scalar so counters are legible.
 */
export type DamageKind = "small" | "ap" | "he" | "sniper" | "fire" | "radiation";

/** The role a unit fills; used by AI and HUD grouping. */
export type UnitRole =
  | "harvester"
  | "infantry"
  | "vehicle"
  | "aircraft"
  | "ship"
  | "mcv";

/** Movement domain of a unit or projectile target surface. */
export type Domain = "land" | "water" | "air";

/** Building categories, used for prerequisite logic and HUD build tabs. */
export type BuildingCategory =
  | "power"
  | "refinery"
  | "barracks"
  | "factory"
  | "tech"
  | "defense"
  | "wall"
  | "yard"
  | "radar"
  | "super";

/** What a production building can turn out. */
export type ProducibleKind = "infantry" | "vehicle" | "aircraft" | "ship";

/** How a weapon delivers its damage (drives the render/combat projectile). */
export type ProjectileKind = "hitscan" | "bullet" | "shell" | "missile" | "beam";

export interface WeaponDef {
  damage: number;
  damageKind: DamageKind;
  rangeTiles: number;
  cooldownMs: number;
  projectile: ProjectileKind;
  /** Radius of splash damage in tiles; omit for single-target weapons. */
  splashTiles?: number;
}

export interface UnitDef {
  id: string;
  faction: FactionId | "neutral";
  /** Original, non-trademarked display name. */
  name: string;
  role: UnitRole;
  domain: Domain;
  cost: number;
  buildTimeMs: number;
  hp: number;
  armor: ArmorKind;
  speed: number;
  vision: number;
  /** Atlas key; resolved by the asset registry in a later feature. */
  sprite: string;
  weapon?: WeaponDef;
  /** Building defIds that must exist before this unit can be produced. */
  prereq: string[];
  /** Mostly for buildings; present here for parity with the contract. */
  power?: number;
  /** Ability tags, e.g. "amphibious", "self-repair". */
  special?: string[];
}

export interface BuildingDef {
  id: string;
  faction: FactionId | "neutral";
  name: string;
  category: BuildingCategory;
  cost: number;
  buildTimeMs: number;
  hp: number;
  armor: ArmorKind;
  /** Positive = produces power; negative = consumes power. */
  power: number;
  footprint: { w: number; h: number };
  /** Building defIds required before this building may be placed. */
  prereq: string[];
  produces?: ProducibleKind[];
  weapon?: WeaponDef;
  vision: number;
  sprite: string;
}

/**
 * Damage multiplier table: `damageMultiplier[DamageKind][ArmorKind] -> number`.
 *
 * First-pass rock-paper-scissors per `.tasks/02-content-design.md`:
 *  - small arms shred infantry, do little to armor;
 *  - HE punishes light armor and infantry, weak vs heavy;
 *  - AP punches through heavy armor, less effective vs soft targets;
 *  - sniper one-shots infantry, near-useless vs vehicles/buildings;
 *  - fire is strong vs infantry and buildings;
 *  - radiation ignores infantry armor entirely, moderate vs vehicles.
 */
export const damageMultiplier: Record<DamageKind, Record<ArmorKind, number>> = {
  small: { none: 1.0, infantry: 1.0, light: 0.35, heavy: 0.1, building: 0.2 },
  ap: { none: 0.6, infantry: 0.4, light: 0.9, heavy: 1.1, building: 0.75 },
  he: { none: 0.9, infantry: 0.9, light: 1.1, heavy: 0.55, building: 1.0 },
  sniper: { none: 1.0, infantry: 1.5, light: 0.25, heavy: 0.1, building: 0.1 },
  fire: { none: 1.0, infantry: 1.25, light: 0.6, heavy: 0.35, building: 1.1 },
  radiation: { none: 1.0, infantry: 1.4, light: 0.8, heavy: 0.6, building: 0.4 },
};

/**
 * Resolve the effective damage of a hit before per-unit HP is applied.
 * Combat systems call this so the multiplier table stays the single source of
 * truth for counters.
 */
export function resolveDamage(
  weapon: WeaponDef,
  targetArmor: ArmorKind,
): number {
  return weapon.damage * damageMultiplier[weapon.damageKind][targetArmor];
}
