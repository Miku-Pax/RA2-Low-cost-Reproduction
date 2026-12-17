/**
 * Content data registry, lookup helpers, and validation.
 *
 * This module is the single entry point systems use to resolve a `defId` into
 * balance values. `validateData()` guarantees the tables are internally
 * consistent before the game trusts them:
 *   1. every `prereq` id resolves to a known building;
 *   2. every `sprite` key is present and unique enough for the art pipeline;
 *   3. every `weapon` is structurally valid;
 *   4. each faction's tech tree is reachable from the Construction Yard to a
 *      superweapon, with no orphaned definitions.
 *
 * It is pure data + checks; no DOM, no randomness, no sim mutation.
 */

import type { FactionId } from "../../engine/types";
import type {
  BuildingDef,
  UnitDef,
  WeaponDef,
  DamageKind,
  ArmorKind,
} from "./schema";
import { damageMultiplier, resolveDamage } from "./schema";
import { UNITS } from "./units";
import { BUILDINGS } from "./buildings";
import { FACTIONS, FACTION_IDS, type FactionDef } from "./factions";

export * from "./schema";
export { UNITS } from "./units";
export { BUILDINGS } from "./buildings";
export { FACTIONS, FACTION_IDS, type FactionDef } from "./factions";
export { damageMultiplier, resolveDamage };

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function getUnit(id: string): UnitDef | undefined {
  return UNITS[id];
}

export function getBuilding(id: string): BuildingDef | undefined {
  return BUILDINGS[id];
}

/** A def may be a unit or a building; return whichever matches. */
export function getDef(id: string): UnitDef | BuildingDef | undefined {
  return UNITS[id] ?? BUILDINGS[id];
}

export function unitsForFaction(faction: FactionId): UnitDef[] {
  return Object.values(UNITS).filter(
    (u) => u.faction === faction || u.faction === "neutral",
  );
}

export function buildingsForFaction(faction: FactionId): BuildingDef[] {
  return Object.values(BUILDINGS).filter(
    (b) => b.faction === faction || b.faction === "neutral",
  );
}

/** True if `faction` is allowed to own/build `def` (neutral is shared). */
function belongsTo(def: UnitDef | BuildingDef, faction: FactionId): boolean {
  return def.faction === faction || def.faction === "neutral";
}

/**
 * Set of building ids a faction can eventually construct, computed as a
 * fixpoint over prerequisites starting from zero-prereq roots (the yard).
 */
export function reachableBuildings(faction: FactionId): Set<string> {
  const candidates = buildingsForFaction(faction);
  const reachable = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const b of candidates) {
      if (reachable.has(b.id)) continue;
      const prereqsMet = b.prereq.every((p) => reachable.has(p));
      if (prereqsMet) {
        reachable.add(b.id);
        changed = true;
      }
    }
  }
  return reachable;
}

/**
 * Set of unit ids a faction can build: it belongs to the faction and all its
 * building prerequisites are reachable.
 */
export function reachableUnits(faction: FactionId): Set<string> {
  const reachableB = reachableBuildings(faction);
  const result = new Set<string>();
  for (const u of unitsForFaction(faction)) {
    if (u.prereq.every((p) => reachableB.has(p))) result.add(u.id);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const DAMAGE_KINDS: DamageKind[] = [
  "small",
  "ap",
  "he",
  "sniper",
  "fire",
  "radiation",
];
const ARMOR_KINDS: ArmorKind[] = [
  "none",
  "infantry",
  "light",
  "heavy",
  "building",
];

function validateWeapon(owner: string, w: WeaponDef, errors: string[]): void {
  if (!DAMAGE_KINDS.includes(w.damageKind)) {
    errors.push(`${owner}: unknown damageKind "${w.damageKind}"`);
  }
  if (w.damage <= 0) errors.push(`${owner}: weapon damage must be > 0`);
  if (w.rangeTiles <= 0) errors.push(`${owner}: weapon rangeTiles must be > 0`);
  if (w.cooldownMs <= 0) errors.push(`${owner}: weapon cooldownMs must be > 0`);
  if (w.splashTiles !== undefined && w.splashTiles < 0) {
    errors.push(`${owner}: splashTiles must be >= 0`);
  }
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validate the whole content set. Throws on failure unless `throwOnError` is
 * false, in which case it returns the collected errors (used by tests).
 */
export function validateData(throwOnError = true): ValidationResult {
  const errors: string[] = [];
  const sprites = new Set<string>();

  const allDefs: Array<UnitDef | BuildingDef> = [
    ...Object.values(BUILDINGS),
    ...Object.values(UNITS),
  ];

  // 1. Key integrity: id matches map key, sprites present + unique, prereqs and
  //    weapons resolve.
  for (const [key, b] of Object.entries(BUILDINGS)) {
    if (b.id !== key) errors.push(`building "${key}" has mismatched id "${b.id}"`);
  }
  for (const [key, u] of Object.entries(UNITS)) {
    if (u.id !== key) errors.push(`unit "${key}" has mismatched id "${u.id}"`);
  }

  for (const def of allDefs) {
    if (!def.sprite) {
      errors.push(`${def.id}: missing sprite key`);
    } else if (sprites.has(def.sprite)) {
      errors.push(`${def.id}: duplicate sprite key "${def.sprite}"`);
    } else {
      sprites.add(def.sprite);
    }

    for (const p of def.prereq) {
      if (!BUILDINGS[p]) {
        errors.push(`${def.id}: prereq "${p}" does not resolve to a building`);
      }
    }

    if (def.weapon) validateWeapon(def.id, def.weapon, errors);
  }

  // 2. Damage multiplier table is complete.
  for (const dk of DAMAGE_KINDS) {
    const row = damageMultiplier[dk];
    if (!row) {
      errors.push(`damageMultiplier missing row for "${dk}"`);
      continue;
    }
    for (const ak of ARMOR_KINDS) {
      if (typeof row[ak] !== "number") {
        errors.push(`damageMultiplier[${dk}][${ak}] is not a number`);
      }
    }
  }

  // 3. Per-faction tech tree reachability + orphan detection.
  for (const faction of FACTION_IDS) {
    const def: FactionDef = FACTIONS[faction];
    const reachableB = reachableBuildings(faction);

    // Yard must be a root (no prereqs) so the tree has a start.
    const yard = BUILDINGS[def.baseRoot];
    if (!yard) {
      errors.push(`faction ${faction}: baseRoot "${def.baseRoot}" missing`);
    } else if (yard.prereq.length !== 0) {
      errors.push(`faction ${faction}: baseRoot "${def.baseRoot}" must have no prereq`);
    }

    // Every building available to this faction must be reachable (no orphans).
    for (const b of buildingsForFaction(faction)) {
      if (!reachableB.has(b.id)) {
        errors.push(
          `faction ${faction}: building "${b.id}" is orphaned (prereqs unreachable)`,
        );
      }
    }

    // At least one superweapon, and it must be reachable.
    if (def.superweapons.length === 0) {
      errors.push(`faction ${faction}: no superweapon defined`);
    }
    for (const sw of def.superweapons) {
      const swDef = BUILDINGS[sw];
      if (!swDef) {
        errors.push(`faction ${faction}: superweapon "${sw}" missing`);
      } else {
        if (swDef.category !== "super") {
          errors.push(`faction ${faction}: "${sw}" is not category "super"`);
        }
        if (!reachableB.has(sw)) {
          errors.push(`faction ${faction}: superweapon "${sw}" is unreachable`);
        }
      }
    }

    // Starting units must exist and be ownable by the faction.
    for (const uid of def.startingUnits) {
      const u = UNITS[uid];
      if (!u) {
        errors.push(`faction ${faction}: starting unit "${uid}" missing`);
      } else if (!belongsTo(u, faction)) {
        errors.push(`faction ${faction}: starting unit "${uid}" not ownable`);
      }
    }

    // Every unit ownable by the faction must become buildable.
    const reachableU = reachableUnits(faction);
    for (const u of unitsForFaction(faction)) {
      if (!reachableU.has(u.id)) {
        errors.push(
          `faction ${faction}: unit "${u.id}" is orphaned (prereqs unreachable)`,
        );
      }
    }
  }

  const result: ValidationResult = { ok: errors.length === 0, errors };
  if (throwOnError && !result.ok) {
    throw new Error("Content validation failed:\n  " + errors.join("\n  "));
  }
  return result;
}
