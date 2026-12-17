import { describe, it, expect } from "vitest";
import { type EntityId } from "../../engine/types";
import { tileToWorld } from "../../engine/math/grid";
import { makeWorld, setTile } from "./testutil";
import { getUnit } from "../data";
import {
  stepCombat,
  acquireTarget,
  areEnemies,
  hasLineOfSight,
  setStance,
} from "./combat";
import { stepProjectiles } from "./projectiles";
import { processDeaths } from "./death";
import type { GameWorld } from "./world";

function makeArmedUnit(world: GameWorld, defId: string, playerId: number, tx: number, ty: number): EntityId {
  const def = getUnit(defId)!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "unitKind", { defId });
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  return id;
}

function makeTarget(world: GameWorld, playerId: number, tx: number, ty: number, hp = 60): EntityId {
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: tileToWorld({ tx, ty }), facing: 0 });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp, max: hp, armor: "infantry" });
  world.ecs.add(id, "unitKind", { defId: "soviets-trooper" });
  return id;
}

describe("combat targeting", () => {
  it("recognizes enemies across teams but not allies/self", () => {
    const world = makeWorld();
    const a = makeArmedUnit(world, "allies-rifleman", 0, 1, 1);
    const b = makeTarget(world, 1, 2, 1);
    const ally = makeTarget(world, 0, 3, 1);
    expect(areEnemies(world, a, b)).toBe(true);
    expect(areEnemies(world, a, ally)).toBe(false);
    expect(areEnemies(world, a, a)).toBe(false);
  });

  it("auto-acquires the nearest enemy within range", () => {
    const world = makeWorld();
    const shooter = makeArmedUnit(world, "allies-rifleman", 0, 5, 5); // range 4
    makeTarget(world, 1, 20, 20); // far, out of range
    const near = makeTarget(world, 1, 7, 5); // 2 tiles away
    const acquired = acquireTarget(world, shooter, tileToWorld({ tx: 5, ty: 5 }), 4);
    expect(acquired).toBe(near);
  });

  it("line-of-sight is blocked by rock between attacker and target", () => {
    const world = makeWorld();
    setTile(world.map, 5, 1, "rock");
    expect(hasLineOfSight(world, tileToWorld({ tx: 1, ty: 1 }), tileToWorld({ tx: 9, ty: 1 }))).toBe(false);
    expect(hasLineOfSight(world, tileToWorld({ tx: 1, ty: 2 }), tileToWorld({ tx: 9, ty: 2 }))).toBe(true);
  });

  it("fires at and eventually kills an enemy, then stops when it dies", () => {
    const world = makeWorld();
    const shooter = makeArmedUnit(world, "allies-rifleman", 0, 5, 5);
    const target = makeTarget(world, 1, 7, 5, 60);

    let fired = 0;
    for (let i = 0; i < 2000; i++) {
      const engaged = stepCombat(world);
      if (engaged.has(shooter)) fired++;
      stepProjectiles(world);
      processDeaths(world);
      if (!world.ecs.alive(target)) break;
    }
    expect(world.ecs.alive(target)).toBe(false);
    expect(fired).toBeGreaterThan(0);
    // After the target dies, the weapon's target is cleared.
    expect(world.ecs.get(shooter, "weapon")!.targetId).toBeUndefined();
  });

  it("holdFire stance suppresses auto-acquire", () => {
    const world = makeWorld();
    const shooter = makeArmedUnit(world, "allies-rifleman", 0, 5, 5);
    makeTarget(world, 1, 7, 5);
    setStance(world, shooter, "holdFire");
    const engaged = stepCombat(world);
    expect(engaged.has(shooter)).toBe(false);
  });

  it("brownout slows a defense building's cooldown recovery", () => {
    const world = makeWorld();
    // Bunker is a building with a weapon; give it to player 0 with a target.
    const bunker = world.ecs.create();
    world.ecs.add(bunker, "transform", { pos: tileToWorld({ tx: 5, ty: 5 }), facing: 0 });
    world.ecs.add(bunker, "owner", { playerId: 0 });
    world.ecs.add(bunker, "buildingKind", { defId: "allies-bunker" });
    world.ecs.add(bunker, "weapon", { defId: "allies-bunker", cooldownMs: 1000 });
    makeTarget(world, 1, 7, 5);

    // Full power: cooldown drops by FIXED_STEP each tick.
    stepCombat(world, () => 1);
    const full = world.ecs.get(bunker, "weapon")!.cooldownMs;
    world.ecs.get(bunker, "weapon")!.cooldownMs = 1000;
    stepCombat(world, () => 0.5);
    const browned = world.ecs.get(bunker, "weapon")!.cooldownMs;
    expect(browned).toBeGreaterThan(full); // less recovery under brownout
  });
});
