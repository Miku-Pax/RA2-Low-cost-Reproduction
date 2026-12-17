import { describe, it, expect } from "vitest";
import { Rng, createRng } from "./rng";

describe("Rng", () => {
  it("is reproducible for the same seed", () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it("produces different sequences for different seeds", () => {
    const a = new Rng(1);
    const b = new Rng(2);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it("returns floats in [0,1)", () => {
    const r = new Rng(99);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("int(n) stays within [0, n)", () => {
    const r = new Rng(7);
    for (let i = 0; i < 1000; i++) {
      const v = r.int(6);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(6);
      expect(Number.isInteger(v)).toBe(true);
    }
    expect(r.int(0)).toBe(0);
    expect(r.int(-5)).toBe(0);
  });

  it("range(a,b) stays within [a, b)", () => {
    const r = new Rng(42);
    for (let i = 0; i < 1000; i++) {
      const v = r.range(10, 20);
      expect(v).toBeGreaterThanOrEqual(10);
      expect(v).toBeLessThan(20);
    }
  });

  it("pick returns an element or undefined for empty", () => {
    const r = new Rng(3);
    const arr = ["a", "b", "c"];
    for (let i = 0; i < 50; i++) {
      expect(arr).toContain(r.pick(arr));
    }
    expect(r.pick([])).toBeUndefined();
  });

  it("round-trips through getState/setState", () => {
    const r = new Rng(555);
    r.next();
    r.next();
    const state = r.getState();
    const expected = [r.next(), r.next(), r.next()];
    const restored = new Rng(0);
    restored.setState(state);
    expect([restored.next(), restored.next(), restored.next()]).toEqual(expected);
  });

  it("fork continues from the current state", () => {
    const r = new Rng(888);
    r.next();
    const forked = r.fork();
    expect(forked.next()).toBe(r.next());
  });

  it("createRng matches the constructor", () => {
    expect(createRng(1).next()).toBe(new Rng(1).next());
  });
});
