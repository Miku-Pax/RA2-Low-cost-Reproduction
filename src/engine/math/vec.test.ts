import { describe, it, expect } from "vitest";
import {
  add,
  dist,
  distSq,
  dot,
  equals,
  len,
  lerp,
  normalize,
  scale,
  sub,
  vec,
} from "./vec";

describe("vec", () => {
  it("adds and subtracts without mutating inputs", () => {
    const a = vec(1, 2);
    const b = vec(3, 4);
    expect(add(a, b)).toEqual({ x: 4, y: 6 });
    expect(sub(b, a)).toEqual({ x: 2, y: 2 });
    expect(a).toEqual({ x: 1, y: 2 });
    expect(b).toEqual({ x: 3, y: 4 });
  });

  it("scales and dots", () => {
    expect(scale(vec(2, 3), 2)).toEqual({ x: 4, y: 6 });
    expect(dot(vec(1, 0), vec(0, 1))).toBe(0);
    expect(dot(vec(2, 3), vec(4, 5))).toBe(23);
  });

  it("computes length and distance", () => {
    expect(len(vec(3, 4))).toBe(5);
    expect(dist(vec(0, 0), vec(3, 4))).toBe(5);
    expect(distSq(vec(0, 0), vec(3, 4))).toBe(25);
  });

  it("normalizes to unit length, zero stays zero", () => {
    const n = normalize(vec(0, 5));
    expect(n.x).toBeCloseTo(0);
    expect(n.y).toBeCloseTo(1);
    expect(len(n)).toBeCloseTo(1);
    expect(normalize(vec(0, 0))).toEqual({ x: 0, y: 0 });
  });

  it("lerps and compares", () => {
    expect(lerp(vec(0, 0), vec(10, 20), 0.5)).toEqual({ x: 5, y: 10 });
    expect(equals(vec(1, 1), vec(1, 1))).toBe(true);
    expect(equals(vec(1, 1), vec(1, 2))).toBe(false);
  });
});
