import { describe, it, expect } from "vitest";
import { makeWorld } from "./testutil";
import { applyDamage } from "./damage";
import { processDeaths } from "./death";

describe("death phase", () => {
  it("removes dead entities from all queries and fires entityDied once", () => {
    const world = makeWorld();
    const id = world.ecs.create();
    world.ecs.add(id, "transform", { pos: { x: 0, y: 0 }, facing: 0 });
    world.ecs.add(id, "owner", { playerId: 1 });
    world.ecs.add(id, "health", { hp: 5, max: 5, armor: "infantry" });

    let deaths = 0;
    let seenKiller: number | undefined;
    world.events.on("entityDied", (p) => {
      deaths++;
      seenKiller = p.killer;
    });

    applyDamage(world, id, 100, "small", 42);
    const removed = processDeaths(world);

    expect(removed).toEqual([id]);
    expect(deaths).toBe(1);
    expect(seenKiller).toBe(42);
    expect(world.ecs.alive(id)).toBe(false);
    expect(world.ecs.query("health")).not.toContain(id);
  });

  it("clears weapon targets that point at the newly dead", () => {
    const world = makeWorld();
    const victim = world.ecs.create();
    world.ecs.add(victim, "transform", { pos: { x: 0, y: 0 }, facing: 0 });
    world.ecs.add(victim, "owner", { playerId: 1 });
    world.ecs.add(victim, "health", { hp: 1, max: 1, armor: "infantry" });

    const shooter = world.ecs.create();
    world.ecs.add(shooter, "weapon", { defId: "allies-rifleman", cooldownMs: 0, targetId: victim });

    applyDamage(world, victim, 100, "small");
    processDeaths(world);

    expect(world.ecs.get(shooter, "weapon")!.targetId).toBeUndefined();
  });

  it("is a no-op when nothing died", () => {
    const world = makeWorld();
    expect(processDeaths(world)).toEqual([]);
  });
});
