import { describe, it, expect } from "vitest";
import { createMission } from "../campaign/mission";
import { sovietsM2 } from "../campaign/soviets/m2";
import {
  buildability,
  findPlacementTile,
  canPlaceBuilding,
} from "../sim/production";
import type { GameWorld } from "../sim/world";
import { BUILDINGS } from "../data/buildings";

/**
 * Regression coverage for the post-launch "Build buttons do nothing" bug.
 *
 * On soviets-m2 the player starts with a Construction Yard and $4000. Clicking
 * a no-prereq building (Power Plant) must place it and charge the cost. These
 * tests exercise the exact code path the HUD uses: `buildability` to gate the
 * click, `findPlacementTile` to choose a tile, then the `placeBuilding`
 * command through the real sim step. They also lock in the feedback contract:
 * blocked builds report a precise reason instead of failing silently.
 */

function countBuildings(world: GameWorld, pid: number, defId: string): number {
  let n = 0;
  for (const id of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(id, "owner")!.playerId !== pid) continue;
    if (world.ecs.get(id, "buildingKind")!.defId === defId) n++;
  }
  return n;
}

describe("soviets-m2 building placement (post-launch bug fix)", () => {
  it("places a Power Plant and charges its cost when the player has a yard and funds", () => {
    const mission = createMission(sovietsM2);
    const world = mission.world;
    const pid = mission.localPlayerId;

    expect(countBuildings(world, pid, "yard")).toBe(1);
    expect(world.players[pid].credits).toBe(4000);

    // The HUD gate must say this build is allowed...
    const verdict = buildability(world, pid, "power-plant");
    expect(verdict.ok).toBe(true);

    // ...and a legal tile near the base must exist.
    const at = findPlacementTile(world, pid, "power-plant");
    expect(at).toBeDefined();
    expect(canPlaceBuilding(world, pid, "power-plant", at!)).toBe(true);

    const before = world.players[pid].credits;
    world.submit({ t: "placeBuilding", playerId: pid, defId: "power-plant", at: at! });
    mission.step();

    expect(countBuildings(world, pid, "power-plant")).toBe(1);
    expect(world.players[pid].credits).toBe(before - 800);
  });

  it("can place every build tier once its prerequisites are owned (walk the tech chain)", () => {
    const mission = createMission(sovietsM2);
    const world = mission.world;
    const pid = mission.localPlayerId;
    // Give the human ample funds so only prereq/space gate the chain.
    world.players[pid].credits = 50_000;

    // power-plant (yard) -> ore-refinery (power-plant) -> radar-post (refinery).
    const chain = ["power-plant", "ore-refinery", "radar-post"] as const;
    for (const defId of chain) {
      const verdict = buildability(world, pid, defId);
      expect(verdict.ok, `${defId}: ${verdict.message ?? ""}`).toBe(true);
      const at = findPlacementTile(world, pid, defId)!;
      world.submit({ t: "placeBuilding", playerId: pid, defId, at });
      mission.step();
      expect(countBuildings(world, pid, defId)).toBe(1);
    }
  });

  it("reports precise reasons instead of failing silently", () => {
    const mission = createMission(sovietsM2);
    const world = mission.world;
    const pid = mission.localPlayerId;

    // Prereq not met: ore-refinery needs a power plant first.
    const noPrereq = buildability(world, pid, "ore-refinery");
    expect(noPrereq.ok).toBe(false);
    expect(noPrereq.reason).toBe("prereq");
    expect(noPrereq.message).toMatch(/Power Plant/i);

    // Funds not met: a no-prereq building the player cannot afford.
    world.players[pid].credits = 10;
    const broke = buildability(world, pid, "power-plant");
    expect(broke.ok).toBe(false);
    expect(broke.reason).toBe("funds");

    // No yard: without a Construction Yard nothing can be placed.
    for (const id of world.ecs.query("buildingKind", "owner")) {
      if (world.ecs.get(id, "owner")!.playerId === pid) world.ecs.destroy(id);
    }
    const noYard = buildability(world, pid, "power-plant");
    expect(noYard.ok).toBe(false);
    expect(noYard.reason).toBe("noYard");
  });

  it("at mission start only yard/power-plant/wall are buildable (the rest explain why)", () => {
    const mission = createMission(sovietsM2);
    const world = mission.world;
    const pid = mission.localPlayerId;
    world.players[pid].credits = 50_000; // remove funds from the equation

    const buildable: string[] = [];
    for (const defId of Object.keys(BUILDINGS)) {
      const v = buildability(world, pid, defId);
      if (v.ok) buildable.push(defId);
      // Every blocked building still carries a player-facing reason.
      else expect(v.message, defId).toBeTruthy();
    }
    expect(buildable.sort()).toEqual(["power-plant", "wall", "yard"]);
  });

  it("enforces prerequisites in the sim: a prereq-less placeBuilding is rejected", () => {
    const mission = createMission(sovietsM2);
    const world = mission.world;
    const pid = mission.localPlayerId;
    world.players[pid].credits = 50_000;

    // ore-refinery requires a power plant the player does not have yet; the sim
    // must reject the command (no building spawned, no credits spent).
    const at = findPlacementTile(world, pid, "ore-refinery")!;
    const before = world.players[pid].credits;
    world.submit({ t: "placeBuilding", playerId: pid, defId: "ore-refinery", at });
    mission.step();

    expect(countBuildings(world, pid, "ore-refinery")).toBe(0);
    expect(world.players[pid].credits).toBe(before);
  });
});
