import { describe, it, expect } from "vitest";
import { FIXED_STEP_MS, TILE_SIZE } from "./types";

describe("engine constants", () => {
  it("runs logic at 60 Hz", () => {
    expect(FIXED_STEP_MS).toBeCloseTo(16.6667, 3);
  });

  it("uses a positive integer tile size", () => {
    expect(TILE_SIZE).toBeGreaterThan(0);
    expect(Number.isInteger(TILE_SIZE)).toBe(true);
  });
});
