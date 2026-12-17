import { describe, it, expect } from "vitest";
import {
  UNITS,
  BUILDINGS,
  FACTIONS,
  FACTION_IDS,
  validateData,
  reachableBuildings,
  reachableUnits,
  getDef,
  damageMultiplier,
  resolveDamage,
  type DamageKind,
  type ArmorKind,
} from "./index";

describe("content validation", () => {
  it("validateData() passes clean", () => {
    const result = validateData(false);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("does not throw when thrown mode is enabled", () => {
    expect(() => validateData(true)).not.toThrow();
  });

  it("every prereq resolves to a known building", () => {
    const defs = [...Object.values(BUILDINGS), ...Object.values(UNITS)];
    for (const def of defs) {
      for (const p of def.prereq) {
        expect(BUILDINGS[p], `${def.id} prereq ${p}`).toBeDefined();
      }
    }
  });

  it("every def has a unique, non-empty sprite key", () => {
    const seen = new Set<string>();
    const defs = [...Object.values(BUILDINGS), ...Object.values(UNITS)];
    for (const def of defs) {
      expect(def.sprite, `${def.id} sprite`).toBeTruthy();
      expect(seen.has(def.sprite), `duplicate sprite ${def.sprite}`).toBe(false);
      seen.add(def.sprite);
    }
  });

  it("map keys match def ids", () => {
    for (const [k, v] of Object.entries(UNITS)) expect(v.id).toBe(k);
    for (const [k, v] of Object.entries(BUILDINGS)) expect(v.id).toBe(k);
  });
});

describe("tech tree reachability", () => {
  it("each faction reaches a superweapon from the Construction Yard", () => {
    for (const faction of FACTION_IDS) {
      const reachable = reachableBuildings(faction);
      expect(reachable.has("yard"), `${faction} yard`).toBe(true);
      const sw = FACTIONS[faction].superweapons;
      expect(sw.length).toBeGreaterThan(0);
      for (const id of sw) {
        expect(reachable.has(id), `${faction} superweapon ${id}`).toBe(true);
        expect(BUILDINGS[id].category).toBe("super");
      }
    }
  });

  it("no orphan buildings: every faction building is reachable", () => {
    for (const faction of FACTION_IDS) {
      const reachable = reachableBuildings(faction);
      const owned = Object.values(BUILDINGS).filter(
        (b) => b.faction === faction || b.faction === "neutral",
      );
      for (const b of owned) {
        expect(reachable.has(b.id), `${faction} building ${b.id}`).toBe(true);
      }
    }
  });

  it("no orphan units: every faction unit is buildable", () => {
    for (const faction of FACTION_IDS) {
      const reachable = reachableUnits(faction);
      const owned = Object.values(UNITS).filter(
        (u) => u.faction === faction || u.faction === "neutral",
      );
      for (const u of owned) {
        expect(reachable.has(u.id), `${faction} unit ${u.id}`).toBe(true);
      }
    }
  });

  it("each faction fields roughly 8-10 units and buildings for v1", () => {
    for (const faction of FACTION_IDS) {
      const units = Object.values(UNITS).filter(
        (u) => u.faction === faction || u.faction === "neutral",
      );
      const buildings = Object.values(BUILDINGS).filter(
        (b) => b.faction === faction || b.faction === "neutral",
      );
      expect(units.length).toBeGreaterThanOrEqual(8);
      expect(buildings.length).toBeGreaterThanOrEqual(8);
    }
  });
});

describe("damage multiplier table", () => {
  const kinds: DamageKind[] = ["small", "ap", "he", "sniper", "fire", "radiation"];
  const armors: ArmorKind[] = ["none", "infantry", "light", "heavy", "building"];

  it("is fully populated with numbers", () => {
    for (const dk of kinds) {
      for (const ak of armors) {
        expect(typeof damageMultiplier[dk][ak]).toBe("number");
      }
    }
  });

  it("encodes legible counters", () => {
    // Small arms shred infantry, barely scratch heavy armor.
    expect(damageMultiplier.small.infantry).toBeGreaterThan(
      damageMultiplier.small.heavy,
    );
    // AP beats heavy armor better than HE does.
    expect(damageMultiplier.ap.heavy).toBeGreaterThan(damageMultiplier.he.heavy);
    // HE beats light armor better than AP does.
    expect(damageMultiplier.he.light).toBeGreaterThan(damageMultiplier.ap.light);
    // Sniper is devastating vs infantry, useless vs buildings.
    expect(damageMultiplier.sniper.infantry).toBeGreaterThan(1);
    expect(damageMultiplier.sniper.building).toBeLessThan(0.5);
  });

  it("resolveDamage applies the matching multiplier", () => {
    const weapon = getDef("allies-hunter-tank");
    expect(weapon).toBeDefined();
    const w = (weapon as { weapon?: unknown }).weapon;
    expect(w).toBeDefined();
    const dmg = resolveDamage(
      { damage: 100, damageKind: "ap", rangeTiles: 4, cooldownMs: 1000, projectile: "shell" },
      "heavy",
    );
    expect(dmg).toBeCloseTo(100 * damageMultiplier.ap.heavy);
  });
});

/**
 * Denylist guard: fails if any trademarked / EA Red Alert term sneaks into a
 * display name or id. All content in Red Tide must be original.
 */
describe("trademark denylist", () => {
  const DENYLIST = [
    "tesla",
    "kirov",
    "apocalypse",
    "chronosphere",
    "chrono",
    "mammoth",
    "rhino",
    "desolator",
    "prism",
    "iron curtain",
    "weather control",
    "command & conquer",
    "command and conquer",
    "red alert",
    "westwood",
    "electronic arts",
    "conscript",
    "dreadnought",
    "mig",
    "allied", // only used in flavour "banner"; names/ids must stay clear
  ];

  function scanText(label: string, text: string): string[] {
    const hits: string[] = [];
    const lower = text.toLowerCase();
    for (const term of DENYLIST) {
      // Word-ish boundary so "chrono" does not match inside unrelated words is
      // handled by exact token containment with surrounding non-letters.
      const re = new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}([^a-z]|$)`);
      if (re.test(lower)) hits.push(`${label}: "${term}"`);
    }
    return hits;
  }

  it("no trademarked terms in unit ids or names", () => {
    const hits: string[] = [];
    for (const u of Object.values(UNITS)) {
      hits.push(...scanText(`unit id ${u.id}`, u.id));
      hits.push(...scanText(`unit name ${u.id}`, u.name));
    }
    expect(hits).toEqual([]);
  });

  it("no trademarked terms in building ids or names", () => {
    const hits: string[] = [];
    for (const b of Object.values(BUILDINGS)) {
      hits.push(...scanText(`building id ${b.id}`, b.id));
      hits.push(...scanText(`building name ${b.id}`, b.name));
    }
    expect(hits).toEqual([]);
  });

  it("no trademarked terms in faction names", () => {
    const hits: string[] = [];
    for (const f of Object.values(FACTIONS)) {
      hits.push(...scanText(`faction name ${f.id}`, f.name));
    }
    expect(hits).toEqual([]);
  });
});
