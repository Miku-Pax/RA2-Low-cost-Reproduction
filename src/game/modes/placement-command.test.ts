import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../../engine/types";
import { createFog } from "../../engine/map/fog";
import { makeWorld } from "../sim/testutil";
import { getBuilding } from "../data";
import type { GameWorld } from "../sim/world";
import { createSim } from "../sim/step";
import {
  buildStatus,
  playerYard,
  queueBuilding,
  stepProduction,
} from "../sim/production";
import { canPlaceForView, placementOrigin } from "./placement";

/**
 * FEAT-004: the placement COMMAND path. These assert the exact command the view
 * submits on a legal left-click (`placeReadyBuilding` with the yard id, defId
 * and footprint-origin tile), that it lands the building and frees the queue
 * through the real sim step, and that an illegal tile submits nothing. They
 * exercise the same pure pieces (`placementOrigin` + `canPlaceForView` +
 * `playerYard`) the view's `tryPlaceAt` composes, without a canvas.
 */

function spawnYard(world: GameWorld, playerId: number, tx: number, ty: number): EntityId {
  const def = getBuilding("yard")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", {
    pos: { x: (tx + def.footprint.w / 2) * TILE_SIZE, y: (ty + def.footprint.h / 2) * TILE_SIZE },
    facing: 0,
  });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  world.players[playerId].power = { produced: 1000, consumed: 0 };
  return id;
}

function fullyRevealed(w: number, h: number, playerId: number): ReturnType<typeof createFog> {
  const fog = createFog(w, h);
  for (let ty = 0; ty < h; ty++) for (let tx = 0; tx < w; tx++) fog.reveal(playerId, tx, ty, 0);
  return fog;
}

function countBuildings(world: GameWorld, pid: number, defId: string): number {
  let n = 0;
  for (const id of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(id, "owner")!.playerId !== pid) continue;
    if (world.ecs.get(id, "buildingKind")!.defId === defId) n++;
  }
  return n;
}

/**
 * Reproduce the view's `tryPlaceAt` decision purely: resolve the origin tile
 * under a world point, gate on the view-legality predicate, and (when legal)
 * return the exact `placeReadyBuilding` command the view submits.
 */
function placeCommandFor(
  world: GameWorld,
  fog: ReturnType<typeof createFog>,
  pid: number,
  defId: string,
  worldPt: { x: number; y: number },
) {
  const origin = placementOrigin(defId, worldPt);
  if (!origin) return undefined;
  if (!canPlaceForView(world, fog, pid, defId, origin)) return undefined;
  const yard = playerYard(world, pid);
  if (yard === 0) return undefined;
  return { t: "placeReadyBuilding", playerId: pid, building: yard, defId, at: origin } as const;
}

describe("manual placement command path (FEAT-004)", () => {
  const pid = 0;
  const defId = "power-plant";

  function readyWorld(): { world: GameWorld; fog: ReturnType<typeof createFog> } {
    const world = makeWorld(32, 32, 5000);
    spawnYard(world, pid, 10, 10);
    const fog = fullyRevealed(32, 32, pid);
    queueBuilding(world, pid, defId);
    for (let i = 0; i < 2000 && !buildStatus(world, pid).ready; i++) stepProduction(world);
    expect(buildStatus(world, pid).ready).toBe(true);
    return { world, fog };
  }

  it("a legal left-click produces a placeReadyBuilding command with yard/defId/origin", () => {
    const { world, fog } = readyWorld();
    const worldPt = { x: 14.5 * TILE_SIZE, y: 10.5 * TILE_SIZE };
    const cmd = placeCommandFor(world, fog, pid, defId, worldPt);
    expect(cmd).toBeDefined();
    expect(cmd!.t).toBe("placeReadyBuilding");
    expect(cmd!.playerId).toBe(pid);
    expect(cmd!.building).toBe(playerYard(world, pid));
    expect(cmd!.defId).toBe(defId);
    expect(cmd!.at).toEqual(placementOrigin(defId, worldPt));
  });

  it("submitting that command lands the building and frees the serial queue", () => {
    const { world, fog } = readyWorld();
    const worldPt = { x: 14.5 * TILE_SIZE, y: 10.5 * TILE_SIZE };
    const cmd = placeCommandFor(world, fog, pid, defId, worldPt)!;

    const creditsBefore = world.players[pid].credits;
    world.submit(cmd);
    createSim(world).step();

    expect(countBuildings(world, pid, defId)).toBe(1);
    // READY placement does not re-charge (cost was drip-paid during the build).
    expect(world.players[pid].credits).toBe(creditsBefore);
    // Queue is now free for the next building.
    expect(buildStatus(world, pid).defId).toBeUndefined();
  });

  it("an illegal tile (outside build radius) submits no command and leaves the queue parked", () => {
    const { world, fog } = readyWorld();
    const farPt = { x: 30.5 * TILE_SIZE, y: 30.5 * TILE_SIZE };
    const cmd = placeCommandFor(world, fog, pid, defId, farPt);
    expect(cmd).toBeUndefined();
    // Still READY and nothing placed.
    expect(buildStatus(world, pid).ready).toBe(true);
    expect(countBuildings(world, pid, defId)).toBe(0);
  });

  it("an illegal tile (fogged) submits no command", () => {
    const { world } = readyWorld();
    const unrevealed = createFog(32, 32); // nothing revealed
    const worldPt = { x: 14.5 * TILE_SIZE, y: 10.5 * TILE_SIZE };
    expect(placeCommandFor(world, unrevealed, pid, defId, worldPt)).toBeUndefined();
  });
});
