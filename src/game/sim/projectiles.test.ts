import { describe, it, expect } from "vitest";
import { type EntityId } from "../../engine/types";
import { tileToWorld } from "../../engine/math/grid";
import { makeWorld } from "./testutil";
import { spawnProjectile, stepProjectiles, projectiles } from "./projectiles";
import type { GameWorld } from "./world";

function target(world: GameWorld, tx: number, ty: number, hp = 200, armor: "infantry" | "heavy" | "light" = "light"): EntityId {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId: 1 });
  world.ecs.add(id, "health", { hp, max: hp, armor });
  return id;
}

describe("projectiles", () => {
  it("hitscan resolves instantly and damages the target", () => {
    const world = makeWorld();
    const t = target(world, 10, 1, 200);
    spawnProjectile(world, {
      from: tileToWorld({ tx: 1, ty: 1 }),
      target: t,
      aim: tileToWorld({ tx: 10, ty: 1 }),
      kind: "hitscan",
      damage: 65,
      damageKind: "sniper",
      attacker: 0,
    });
    stepProjectiles(world);
    expect(projectiles(world)).toHaveLength(0); // consumed
    expect(world.ecs.get(t, "health")!.hp).toBeLessThan(200);
  });

  it("a travelling shell takes several ticks then impacts", () => {
    const world = makeWorld();
    const t = target(world, 12, 1, 500, "heavy");
    spawnProjectile(world, {
      from: tileToWorld({ tx: 1, ty: 1 }),
      target: t,
      aim: tileToWorld({ tx: 12, ty: 1 }),
      kind: "shell",
      damage: 100,
      damageKind: "ap",
      attacker: 0,
    });
    // One tick: not yet arrived, still in flight, no damage.
    stepProjectiles(world);
    expect(projectiles(world).length).toBe(1);
    expect(world.ecs.get(t, "health")!.hp).toBe(500);
    // Enough ticks to cross the distance.
    for (let i = 0; i < 60 && projectiles(world).length > 0; i++) stepProjectiles(world);
    expect(projectiles(world)).toHaveLength(0);
    expect(world.ecs.get(t, "health")!.hp).toBeLessThan(500);
  });

  it("splash damages all entities within the radius", () => {
    const world = makeWorld();
    const primary = target(world, 10, 10, 1000, "light");
    const near = target(world, 10, 11, 1000, "light"); // 1 tile away
    const far = target(world, 10, 15, 1000, "light"); // 5 tiles away
    spawnProjectile(world, {
      from: tileToWorld({ tx: 10, ty: 10 }),
      target: primary,
      aim: tileToWorld({ tx: 10, ty: 10 }),
      kind: "hitscan",
      damage: 100,
      damageKind: "he",
      splashTiles: 2,
      attacker: 0,
    });
    stepProjectiles(world);
    expect(world.ecs.get(primary, "health")!.hp).toBeLessThan(1000);
    expect(world.ecs.get(near, "health")!.hp).toBeLessThan(1000); // within 2 tiles
    expect(world.ecs.get(far, "health")!.hp).toBe(1000); // outside radius
  });

  it("falls back to the last aim point when the target dies mid-flight", () => {
    const world = makeWorld();
    const t = target(world, 12, 1, 500, "heavy");
    spawnProjectile(world, {
      from: tileToWorld({ tx: 1, ty: 1 }),
      target: t,
      aim: tileToWorld({ tx: 12, ty: 1 }),
      kind: "shell",
      damage: 100,
      damageKind: "ap",
      attacker: 0,
    });
    stepProjectiles(world); // in flight; aim captured
    world.ecs.destroy(t); // target gone
    for (let i = 0; i < 60 && projectiles(world).length > 0; i++) stepProjectiles(world);
    // Projectile still resolves (reaches its remembered aim) and is removed.
    expect(projectiles(world)).toHaveLength(0);
  });
});
