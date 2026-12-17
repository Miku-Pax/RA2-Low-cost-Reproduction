import { describe, it, expect } from "vitest";
import { FogOfWar } from "./fog";

describe("FogOfWar", () => {
  it("a freshly revealed tile is visible and explored", () => {
    const fog = new FogOfWar(10, 10);
    fog.reveal(0, 5, 5, 2);
    expect(fog.visible(0, 5, 5)).toBe(true);
    expect(fog.explored(0, 5, 5)).toBe(true);
    // A tile just inside the radius.
    expect(fog.visible(0, 6, 5)).toBe(true);
    // Outside the radius: neither.
    expect(fog.visible(0, 9, 9)).toBe(false);
    expect(fog.explored(0, 9, 9)).toBe(false);
  });

  it("reveals a disc, not a square", () => {
    const fog = new FogOfWar(10, 10);
    fog.reveal(0, 5, 5, 2);
    // Corner of the bounding box is outside the euclidean radius 2.
    expect(fog.visible(0, 7, 7)).toBe(false);
  });

  it("clearFrame drops visibility but keeps exploration (fog vs shroud)", () => {
    const fog = new FogOfWar(10, 10);
    fog.reveal(0, 3, 3, 1);
    expect(fog.visible(0, 3, 3)).toBe(true);
    fog.clearFrame();
    expect(fog.visible(0, 3, 3)).toBe(false); // now fogged
    expect(fog.explored(0, 3, 3)).toBe(true); // still explored
    // Re-revealing makes it visible again.
    fog.reveal(0, 3, 3, 1);
    expect(fog.visible(0, 3, 3)).toBe(true);
  });

  it("keeps players independent", () => {
    const fog = new FogOfWar(10, 10);
    fog.reveal(0, 1, 1, 1);
    expect(fog.visible(0, 1, 1)).toBe(true);
    expect(fog.visible(1, 1, 1)).toBe(false);
    expect(fog.explored(1, 1, 1)).toBe(false);
  });

  it("ignores out-of-bounds queries and clamps reveals to the grid", () => {
    const fog = new FogOfWar(5, 5);
    expect(fog.visible(0, -1, 0)).toBe(false);
    expect(fog.visible(0, 10, 0)).toBe(false);
    // Reveal near a corner should not throw and should mark in-bounds tiles.
    fog.reveal(0, 0, 0, 3);
    expect(fog.visible(0, 0, 0)).toBe(true);
    expect(fog.visible(0, 2, 0)).toBe(true);
  });
});
