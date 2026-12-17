import { describe, it, expect } from "vitest";
import { makeWorld } from "./testutil";
import { applyDamage, multiplierFor, pendingDeaths, heal } from "./damage";
import { damageMultiplier } from "../data/schema";
import type { ArmorKind } from "../../engine/ecs";
import type { GameWorld } from "./world";

function spawnTarget(world: GameWorld, armor: ArmorKind, hp = 100): number {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 10, y: 10 }, facing: 0 });
  world.ecs.add(id, "owner", { playerId: 1 });
  world.ecs.add(id, "health", { hp, max: hp, armor });
  return id;
}

describe("damage multiplier model", () => {
  it("AP out-damages HE against heavy armor", () => {
    const world = makeWorld();
    const heavyA = spawnTarget(world, "heavy", 1000);
    const heavyB = spawnTarget(world, "heavy", 1000);
    const ap = applyDamage(world, heavyA, 100, "ap");
    const he = applyDamage(world, heavyB, 100, "he");
    expect(ap.applied).toBeGreaterThan(he.applied);
    expect(ap.applied).toBeCloseTo(100 * damageMultiplier.ap.heavy, 5);
  });

  it("small arms shred infantry but barely dent heavy armor", () => {
    expect(multiplierFor("small", "infantry")).toBeGreaterThan(multiplierFor("small", "heavy"));
  });

  it("clamps hp at zero and records the kill exactly once", () => {
    const world = makeWorld();
    const t = spawnTarget(world, "infantry", 10);
    const r1 = applyDamage(world, t, 1000, "small", 7);
    expect(r1.killed).toBe(true);
    const health = world.ecs.get(t, "health")!;
    expect(health.hp).toBe(0);
    // A second lethal hit same tick does not re-kill or change the killer.
    const r2 = applyDamage(world, t, 1000, "small", 9);
    expect(r2.killed).toBe(false);
    expect(pendingDeaths(world).get(t)).toBe(7);
  });

  it("heal restores hp but never above max", () => {
    const world = makeWorld();
    const t = spawnTarget(world, "light", 100);
    applyDamage(world, t, 40, "small"); // light armor: small * 0.35 = 14
    const after = world.ecs.get(t, "health")!.hp;
    heal(world, t, 1000);
    expect(world.ecs.get(t, "health")!.hp).toBe(100);
    expect(after).toBeLessThan(100);
  });
});
