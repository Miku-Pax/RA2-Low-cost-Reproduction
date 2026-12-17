import { describe, it, expect } from "vitest";
import { type EntityId, type Vec2 } from "../types";
import { makeWorld } from "../../game/sim/testutil";
import { idleUnits, isIdleUnit, nextIdleUnit } from "./idle";

function spawn(
  w: ReturnType<typeof makeWorld>,
  playerId: number,
  pos: Vec2,
  opts: { harvester?: boolean; path?: Vec2[]; target?: EntityId } = {},
): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos, facing: 0 });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "unitKind", { defId: opts.harvester ? "allies-warp-harvester" : "allies-rifleman" });
  w.ecs.add(id, "mobility", { speed: 2, domain: "land", path: opts.path });
  if (opts.target !== undefined) w.ecs.add(id, "weapon", { defId: "allies-rifleman", cooldownMs: 0, targetId: opts.target });
  if (opts.harvester) w.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  return id;
}

describe("idle-unit cycling (UX item 9)", () => {
  it("treats a unit with no path and no target as idle", () => {
    const w = makeWorld();
    const id = spawn(w, 0, { x: 24, y: 24 });
    expect(isIdleUnit(w, id)).toBe(true);
  });

  it("a moving unit or one with a combat target is not idle", () => {
    const w = makeWorld();
    const moving = spawn(w, 0, { x: 24, y: 24 }, { path: [{ x: 100, y: 100 }] });
    const fighting = spawn(w, 0, { x: 48, y: 48 }, { target: 999 });
    expect(isIdleUnit(w, moving)).toBe(false);
    expect(isIdleUnit(w, fighting)).toBe(false);
  });

  it("a harvester is idle only in the idle state", () => {
    const w = makeWorld();
    const h = spawn(w, 0, { x: 24, y: 24 }, { harvester: true });
    expect(isIdleUnit(w, h)).toBe(true);
    w.ecs.get(h, "harvester")!.state = "harvesting";
    expect(isIdleUnit(w, h)).toBe(false);
  });

  it("idleUnits returns only the owner's idle units, ascending", () => {
    const w = makeWorld();
    const a = spawn(w, 0, { x: 24, y: 24 });
    spawn(w, 1, { x: 48, y: 24 }); // enemy; excluded
    const b = spawn(w, 0, { x: 72, y: 24 });
    spawn(w, 0, { x: 96, y: 24 }, { path: [{ x: 200, y: 200 }] }); // busy; excluded
    expect(idleUnits(w, 0)).toEqual([a, b]);
  });

  it("harvestersOnly filters to idle harvesters", () => {
    const w = makeWorld();
    spawn(w, 0, { x: 24, y: 24 }); // rifleman
    const h = spawn(w, 0, { x: 48, y: 24 }, { harvester: true });
    expect(idleUnits(w, 0, true)).toEqual([h]);
  });

  it("nextIdleUnit cycles past the current id and wraps", () => {
    const w = makeWorld();
    const a = spawn(w, 0, { x: 24, y: 24 });
    const b = spawn(w, 0, { x: 48, y: 24 });
    expect(nextIdleUnit(w, 0, 0)).toBe(a); // start from nothing
    expect(nextIdleUnit(w, 0, a)).toBe(b); // advance
    expect(nextIdleUnit(w, 0, b)).toBe(a); // wrap
  });

  it("nextIdleUnit returns 0 when nothing is idle", () => {
    const w = makeWorld();
    spawn(w, 0, { x: 24, y: 24 }, { path: [{ x: 100, y: 100 }] });
    expect(nextIdleUnit(w, 0, 0)).toBe(0);
  });
});
