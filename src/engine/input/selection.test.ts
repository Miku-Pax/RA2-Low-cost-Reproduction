import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId, type Vec2 } from "../types";
import { GameWorld } from "../../game/sim/world";
import { landMap, makePlayers } from "../../game/sim/testutil";
import {
  Selection,
  pickInRect,
  pickAt,
  pickSameKindOnScreen,
  rectFromCorners,
  rectContains,
} from "./selection";

function world(): GameWorld {
  return new GameWorld({ seed: 1, map: landMap(40, 40), players: makePlayers() });
}

/** Spawn a selectable entity owned by `playerId` at a world point. */
function spawnUnit(
  w: GameWorld,
  playerId: number,
  pos: Vec2,
  defId = "allies-rifleman",
): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { ...pos }, facing: 0 });
  w.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "unitKind", { defId });
  w.ecs.add(id, "mobility", { speed: 2, domain: "land" });
  w.ecs.add(id, "health", { hp: 60, max: 60, armor: "infantry" });
  return id;
}

function spawnBuilding(w: GameWorld, playerId: number, pos: Vec2): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { ...pos }, facing: 0 });
  w.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.5 });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "buildingKind", { defId: "yard" });
  return id;
}

describe("rect helpers", () => {
  it("normalises corners regardless of drag direction", () => {
    const r = rectFromCorners({ x: 30, y: 40 }, { x: 10, y: 20 });
    expect(r).toEqual({ x0: 10, y0: 20, x1: 30, y1: 40 });
  });

  it("rectContains is inclusive on the border", () => {
    const r = rectFromCorners({ x: 0, y: 0 }, { x: 10, y: 10 });
    expect(rectContains(r, { x: 0, y: 10 })).toBe(true);
    expect(rectContains(r, { x: 11, y: 5 })).toBe(false);
  });
});

describe("pickInRect", () => {
  it("picks exactly the owned, selectable units inside the rect", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 100, y: 100 });
    const b = spawnUnit(w, 0, { x: 150, y: 120 });
    spawnUnit(w, 0, { x: 400, y: 400 }); // outside the rect
    spawnUnit(w, 1, { x: 110, y: 110 }); // enemy inside the rect
    const rect = rectFromCorners({ x: 50, y: 50 }, { x: 200, y: 200 });
    expect(pickInRect(w, 0, rect)).toEqual([a, b]);
  });

  it("prefers units over buildings when both fall in the box", () => {
    const w = world();
    spawnBuilding(w, 0, { x: 120, y: 120 });
    const unit = spawnUnit(w, 0, { x: 130, y: 130 });
    const rect = rectFromCorners({ x: 50, y: 50 }, { x: 200, y: 200 });
    expect(pickInRect(w, 0, rect)).toEqual([unit]);
  });

  it("returns buildings when no units are in the box", () => {
    const w = world();
    const b = spawnBuilding(w, 0, { x: 120, y: 120 });
    const rect = rectFromCorners({ x: 50, y: 50 }, { x: 200, y: 200 });
    expect(pickInRect(w, 0, rect)).toEqual([b]);
  });
});

describe("pickAt", () => {
  it("picks a unit within its selection radius", () => {
    const w = world();
    const u = spawnUnit(w, 0, { x: 200, y: 200 });
    expect(pickAt(w, { x: 202, y: 203 })).toBe(u);
    expect(pickAt(w, { x: 260, y: 260 })).toBe(0);
  });
});

describe("pickSameKindOnScreen", () => {
  it("selects all owned units of the same defId within the viewport", () => {
    const w = world();
    const r1 = spawnUnit(w, 0, { x: 100, y: 100 }, "allies-rifleman");
    const r2 = spawnUnit(w, 0, { x: 140, y: 140 }, "allies-rifleman");
    spawnUnit(w, 0, { x: 160, y: 160 }, "allies-scout-buggy"); // different kind
    spawnUnit(w, 0, { x: 5000, y: 5000 }, "allies-rifleman"); // off screen
    spawnUnit(w, 1, { x: 120, y: 120 }, "allies-rifleman"); // enemy
    const viewport = rectFromCorners({ x: 0, y: 0 }, { x: 800, y: 600 });
    expect(pickSameKindOnScreen(w, 0, r1, viewport)).toEqual([r1, r2]);
  });
});

describe("Selection set", () => {
  it("replaces, adds and subtracts while syncing render flags", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 10, y: 10 });
    const b = spawnUnit(w, 0, { x: 20, y: 20 });
    const c = spawnUnit(w, 0, { x: 30, y: 30 });
    const sel = new Selection(w);

    sel.apply([a, b], "replace");
    expect(sel.toArray()).toEqual([a, b]);
    expect(w.ecs.get(a, "selectable")!.selected).toBe(true);

    sel.apply([c], "add");
    expect(sel.toArray()).toEqual([a, b, c]);

    sel.apply([b], "subtract");
    expect(sel.toArray()).toEqual([a, c]);
    expect(w.ecs.get(b, "selectable")!.selected).toBe(false);

    sel.apply([a], "replace");
    expect(sel.toArray()).toEqual([a]);
    expect(w.ecs.get(c, "selectable")!.selected).toBe(false);
  });

  it("prunes dead entities", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 10, y: 10 });
    const b = spawnUnit(w, 0, { x: 20, y: 20 });
    const sel = new Selection(w);
    sel.apply([a, b], "replace");
    w.ecs.destroy(a);
    sel.prune();
    expect(sel.toArray()).toEqual([b]);
  });
});
