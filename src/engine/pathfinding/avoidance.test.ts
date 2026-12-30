import { describe, it, expect } from "vitest";
import { len } from "../math/vec";
import type { Vec2 } from "../types";
import {
  DEFAULT_AVOIDANCE,
  obstacleAvoid,
  separation,
  steer,
  type Neighbor,
} from "./avoidance";

describe("separation", () => {
  it("pushes away from a crowding neighbour", () => {
    const self = { x: 0, y: 0 };
    const neighbors: Neighbor[] = [{ pos: { x: 5, y: 0 }, radius: 8 }];
    const s = separation(self, 8, neighbors, 48);
    // Neighbour is to the right, so push should be to the left (negative x).
    expect(s.x).toBeLessThan(0);
    expect(s.y).toBeCloseTo(0);
  });

  it("ignores neighbours beyond range", () => {
    const s = separation({ x: 0, y: 0 }, 8, [{ pos: { x: 100, y: 0 }, radius: 8 }], 48);
    expect(s).toEqual({ x: 0, y: 0 });
  });

  it("ignores perfectly coincident neighbours (no NaN)", () => {
    const s = separation({ x: 0, y: 0 }, 8, [{ pos: { x: 0, y: 0 }, radius: 8 }], 48);
    expect(Number.isNaN(s.x)).toBe(false);
    expect(Number.isNaN(s.y)).toBe(false);
  });
});

describe("obstacleAvoid", () => {
  it("repels from a nearby obstacle", () => {
    const o = obstacleAvoid({ x: 0, y: 0 }, [{ x: 0, y: 10 }], 48);
    expect(o.y).toBeLessThan(0); // pushed up, away from obstacle below
  });

  it("ignores far obstacles", () => {
    expect(obstacleAvoid({ x: 0, y: 0 }, [{ x: 0, y: 100 }], 48)).toEqual({ x: 0, y: 0 });
  });
});

describe("steer", () => {
  it("follows the path when uncrowded", () => {
    const dir = steer({ x: 0, y: 0 }, 8, { x: 1, y: 0 }, [], []);
    expect(dir.x).toBeCloseTo(1);
    expect(dir.y).toBeCloseTo(0);
    expect(len(dir)).toBeCloseTo(1);
  });

  it("returns a unit vector", () => {
    const dir = steer(
      { x: 0, y: 0 },
      8,
      { x: 1, y: 0 },
      [{ pos: { x: 4, y: 0 }, radius: 8 }],
      [],
    );
    expect(len(dir)).toBeCloseTo(1);
  });

  it("produces non-degenerate steering when neighbours crowd the unit", () => {
    const self = { x: 0, y: 0 };
    const crowd: Neighbor[] = [
      { pos: { x: 6, y: 0 }, radius: 8 },
      { pos: { x: 5, y: 3 }, radius: 8 },
      { pos: { x: 5, y: -3 }, radius: 8 },
    ];
    // Desired path pushes right into the crowd; steering should deflect it
    // away from straight-right (x should be reduced from 1).
    const dir = steer(self, 8, { x: 1, y: 0 }, crowd, [], DEFAULT_AVOIDANCE);
    expect(len(dir)).toBeCloseTo(1);
    expect(dir.x).toBeLessThan(1);
  });

  it("falls back to desired direction when influences cancel", () => {
    const self = { x: 0, y: 0 };
    // Two symmetric neighbours cancel their separation; path should remain.
    const neighbors: Neighbor[] = [
      { pos: { x: 0, y: 6 }, radius: 8 },
      { pos: { x: 0, y: -6 }, radius: 8 },
    ];
    const dir = steer(self, 8, { x: 1, y: 0 }, neighbors, []);
    expect(dir.y).toBeCloseTo(0);
    expect(dir.x).toBeGreaterThan(0);
    expect(len(dir)).toBeCloseTo(1);
  });
});

// --- FEAT-002: firm (stationary) neighbours + caller-supplied bias ---

const RADIUS = 12;

describe("separation (firm/stationary neighbours)", () => {
  it("yields a net away vector from a dense cluster", () => {
    const self: Vec2 = { x: 100, y: 100 };
    // A tight cluster all to the right of self.
    const neighbors: Neighbor[] = [
      { pos: { x: 108, y: 100 }, radius: RADIUS },
      { pos: { x: 110, y: 104 }, radius: RADIUS },
      { pos: { x: 110, y: 96 }, radius: RADIUS },
    ];
    const away = separation(self, RADIUS, neighbors, DEFAULT_AVOIDANCE.neighborRange);
    // Net push should be away from the cluster (to the left, -x).
    expect(away.x).toBeLessThan(0);
    expect(len(away)).toBeGreaterThan(0);
  });

  it("pushes harder away from a firm (stationary) neighbour than a moving one", () => {
    const self: Vec2 = { x: 100, y: 100 };
    const soft: Neighbor[] = [{ pos: { x: 112, y: 100 }, radius: RADIUS }];
    const firm: Neighbor[] = [{ pos: { x: 112, y: 100 }, radius: RADIUS, firm: true }];
    const softPush = separation(self, RADIUS, soft, DEFAULT_AVOIDANCE.neighborRange);
    const firmPush = separation(self, RADIUS, firm, DEFAULT_AVOIDANCE.neighborRange);
    expect(len(firmPush)).toBeGreaterThan(len(softPush));
  });
});

describe("steer (bias tie-break + firm neighbours)", () => {
  it("path-following dominates when neighbours are far away", () => {
    const self: Vec2 = { x: 100, y: 100 };
    const desired: Vec2 = { x: 1, y: 0 }; // head east
    const far: Neighbor[] = [{ pos: { x: 400, y: 400 }, radius: RADIUS }];
    const dir = steer(self, RADIUS, desired, far);
    // Essentially pointing east.
    expect(dir.x).toBeGreaterThan(0.95);
    expect(Math.abs(dir.y)).toBeLessThan(0.1);
  });

  it("a coincident neighbour plus a bias moves along the bias", () => {
    const self: Vec2 = { x: 100, y: 100 };
    const desired: Vec2 = { x: 0, y: 0 }; // no path pull
    const coincident: Neighbor[] = [{ pos: { x: 100, y: 100 }, radius: RADIUS }];
    const bias: Vec2 = { x: 0, y: 1 }; // nudge south
    const dir = steer(self, RADIUS, desired, coincident, [], DEFAULT_AVOIDANCE, bias);
    expect(dir.y).toBeGreaterThan(0.9);
    expect(Math.abs(dir.x)).toBeLessThan(0.1);
  });

  it("deflects off the straight path to pass a firm neighbour, guided by bias", () => {
    const self: Vec2 = { x: 100, y: 100 };
    const desired: Vec2 = { x: 1, y: 0 }; // want to go east
    // A parked unit directly ahead on the path.
    const blocker: Neighbor[] = [{ pos: { x: 118, y: 100 }, radius: RADIUS, firm: true }];
    // A tiny perpendicular bias decides which side to pass on.
    const bias: Vec2 = { x: 0, y: 0.3 };
    const dir = steer(self, RADIUS, desired, blocker, [], DEFAULT_AVOIDANCE, bias);
    // Should deflect off the straight-east line (gain a y component).
    expect(Math.abs(dir.y)).toBeGreaterThan(0.05);
    expect(len(dir)).toBeCloseTo(1);
  });
});
