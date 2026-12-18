import { describe, it, expect } from "vitest";
import {
  accentFactionColor,
  factionColor,
  labelText,
  badgeGlyph,
  shouldAccentBuilding,
  shouldDrawPersistentBar,
  shouldShowLabel,
} from "./overlays";

describe("factionColor", () => {
  it("gives a distinct fixed colour per faction", () => {
    const a = factionColor("allies");
    const s = factionColor("soviets");
    const n = factionColor("neutral");
    expect(a).not.toBe(s);
    expect(a).not.toBe(n);
    expect(s).not.toBe(n);
  });

  it("falls back to the neutral colour for an undefined faction", () => {
    expect(factionColor(undefined)).toBe(factionColor("neutral"));
  });

  it("returns valid hex colour strings", () => {
    for (const f of ["allies", "soviets", "neutral"] as const) {
      expect(factionColor(f)).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});

describe("accentFactionColor", () => {
  it("gives a distinct accent per owner faction", () => {
    const a = accentFactionColor("allies");
    const s = accentFactionColor("soviets");
    expect(a).toBeDefined();
    expect(s).toBeDefined();
    expect(a).not.toBe(s);
  });

  it("returns valid hex colour strings for both factions", () => {
    for (const f of ["allies", "soviets"] as const) {
      expect(accentFactionColor(f)).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("returns undefined when there is no owner faction", () => {
    expect(accentFactionColor(undefined)).toBeUndefined();
  });

  it("is distinct from the subdued faction strip colour so the accent reads", () => {
    expect(accentFactionColor("allies")).not.toBe(factionColor("allies"));
    expect(accentFactionColor("soviets")).not.toBe(factionColor("soviets"));
  });
});

describe("shouldAccentBuilding", () => {
  it("accents only shared (neutral) buildings", () => {
    expect(shouldAccentBuilding({ faction: "neutral" })).toBe(true);
  });

  it("skips faction-specific buildings (palette already baked in the atlas)", () => {
    expect(shouldAccentBuilding({ faction: "allies" })).toBe(false);
    expect(shouldAccentBuilding({ faction: "soviets" })).toBe(false);
  });
});

describe("labelText", () => {
  it("returns the def's original display name verbatim", () => {
    expect(labelText({ name: "Hunter Tank" })).toBe("Hunter Tank");
  });
});

describe("badgeGlyph", () => {
  it("maps building categories to a glyph", () => {
    expect(badgeGlyph({ category: "yard" })).toBe("Y");
    expect(badgeGlyph({ category: "power" })).toBe("P");
    expect(badgeGlyph({ category: "defense" })).toBe("D");
  });

  it("maps unit roles to a glyph", () => {
    expect(badgeGlyph({ role: "infantry" })).toBe("I");
    expect(badgeGlyph({ role: "vehicle" })).toBe("V");
    expect(badgeGlyph({ role: "harvester" })).toBe("H");
  });

  it("prefers the building category when both are present", () => {
    expect(badgeGlyph({ category: "factory", role: "vehicle" })).toBe("F");
  });

  it("falls back for unknown or empty inputs", () => {
    expect(badgeGlyph({ category: "mystery" })).toBe("B");
    expect(badgeGlyph({ role: "mystery" })).toBe("U");
    expect(badgeGlyph({})).toBe("?");
  });
});

describe("shouldDrawPersistentBar", () => {
  it("draws when the on-screen radius meets the minimum", () => {
    expect(shouldDrawPersistentBar(8, 6)).toBe(true);
    expect(shouldDrawPersistentBar(6, 6)).toBe(true);
  });

  it("skips when the entity is too small on screen", () => {
    expect(shouldDrawPersistentBar(3, 6)).toBe(false);
  });

  it("uses a sensible default minimum", () => {
    expect(shouldDrawPersistentBar(2)).toBe(false);
    expect(shouldDrawPersistentBar(10)).toBe(true);
  });
});

describe("shouldShowLabel", () => {
  it("shows the label when selected", () => {
    expect(shouldShowLabel({ selected: true, hovered: false, zoom: 1 })).toBe(true);
  });

  it("shows the label when hovered", () => {
    expect(shouldShowLabel({ selected: false, hovered: true, zoom: 1 })).toBe(true);
  });

  it("shows the label at high zoom even without selection/hover", () => {
    expect(shouldShowLabel({ selected: false, hovered: false, zoom: 3 })).toBe(true);
  });

  it("hides the label when idle at normal zoom", () => {
    expect(shouldShowLabel({ selected: false, hovered: false, zoom: 1 })).toBe(false);
  });

  it("respects a disabled high-zoom-labels flag", () => {
    expect(
      shouldShowLabel({ selected: false, hovered: false, zoom: 5, highZoomLabels: false }),
    ).toBe(false);
  });

  it("honours a custom high-zoom threshold", () => {
    expect(
      shouldShowLabel({ selected: false, hovered: false, zoom: 1.5, highZoomThreshold: 1.4 }),
    ).toBe(true);
  });
});
