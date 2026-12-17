import { describe, it, expect } from "vitest";
import type { EntityId } from "../../engine/types";
import { makeWorld } from "./testutil";
import { getBuilding } from "../data";
import {
  REPAIR_HP_PER_TICK,
  SELL_REFUND_FRACTION,
  isRepairing,
  sellBuilding,
  sellRefund,
  setRepairing,
  stepRepair,
  toggleRepair,
} from "./repair";

function spawnBuilding(w: ReturnType<typeof makeWorld>, playerId: number, defId: string): EntityId {
  const def = getBuilding(defId)!;
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { x: 48, y: 48 }, facing: 0 });
  w.ecs.add(id, "buildingKind", { defId });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  w.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  return id;
}

describe("sell building for partial refund (UX item 10)", () => {
  it("refunds a fraction of the building cost", () => {
    const w = makeWorld();
    const b = spawnBuilding(w, 0, "barracks");
    const cost = getBuilding("barracks")!.cost;
    const expected = Math.floor(cost * SELL_REFUND_FRACTION);
    expect(sellRefund(w, b)).toBe(expected);
  });

  it("credits the owner and removes the building on sell", () => {
    const w = makeWorld(16, 16, 1000);
    const b = spawnBuilding(w, 0, "power-plant");
    const before = w.players[0].credits;
    const refund = sellBuilding(w, b);
    expect(refund).toBeGreaterThan(0);
    expect(w.players[0].credits).toBe(before + refund);
    expect(w.ecs.alive(b)).toBe(false);
  });

  it("rejects selling a non-building", () => {
    const w = makeWorld();
    const id = w.ecs.create();
    w.ecs.add(id, "unitKind", { defId: "allies-rifleman" });
    w.ecs.add(id, "owner", { playerId: 0 });
    expect(sellBuilding(w, id)).toBe(0);
    expect(w.ecs.alive(id)).toBe(true);
  });
});

describe("one-click repair toggle (UX item 10)", () => {
  it("toggles the repair flag on a damaged entity", () => {
    const w = makeWorld();
    const b = spawnBuilding(w, 0, "barracks");
    w.ecs.get(b, "health")!.hp = 100;
    expect(toggleRepair(w, b)).toBe(true);
    expect(isRepairing(w, b)).toBe(true);
    expect(toggleRepair(w, b)).toBe(false);
    expect(isRepairing(w, b)).toBe(false);
  });

  it("will not start repairing a full-health entity", () => {
    const w = makeWorld();
    const b = spawnBuilding(w, 0, "barracks");
    expect(toggleRepair(w, b)).toBe(false);
    expect(isRepairing(w, b)).toBe(false);
  });

  it("heals over time and charges the owner, clearing when full", () => {
    const w = makeWorld(16, 16, 5000);
    const b = spawnBuilding(w, 0, "barracks");
    const health = w.ecs.get(b, "health")!;
    health.hp = health.max - REPAIR_HP_PER_TICK * 3;
    setRepairing(w, b, true);
    const creditsBefore = w.players[0].credits;

    stepRepair(w);
    expect(health.hp).toBe(health.max - REPAIR_HP_PER_TICK * 2);
    // A positive cost was charged.
    expect(w.players[0].credits).toBeLessThan(creditsBefore);

    stepRepair(w);
    stepRepair(w);
    expect(health.hp).toBe(health.max);
    // Flag auto-clears once full.
    expect(isRepairing(w, b)).toBe(false);
  });

  it("pauses healing when the owner cannot pay", () => {
    const w = makeWorld(16, 16, 0);
    const b = spawnBuilding(w, 0, "tech-lab");
    const health = w.ecs.get(b, "health")!;
    health.hp = 100;
    setRepairing(w, b, true);
    stepRepair(w);
    // No credits -> no healing, still flagged for when funds return.
    expect(health.hp).toBe(100);
    expect(isRepairing(w, b)).toBe(true);
  });
});
