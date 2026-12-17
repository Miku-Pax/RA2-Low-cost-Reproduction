import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId } from "../types";
import { GameWorld } from "../../game/sim/world";
import { landMap, makePlayers } from "../../game/sim/testutil";
import { ControlGroups, isGroupSlot, DOUBLE_TAP_MS } from "./controlgroups";

function world(): GameWorld {
  return new GameWorld({ seed: 1, map: landMap(20, 20), players: makePlayers() });
}

function spawn(w: GameWorld): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { x: 0, y: 0 }, facing: 0 });
  w.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  return id;
}

describe("isGroupSlot", () => {
  it("accepts 1..9 and rejects anything else", () => {
    expect(isGroupSlot(1)).toBe(true);
    expect(isGroupSlot(9)).toBe(true);
    expect(isGroupSlot(0)).toBe(false);
    expect(isGroupSlot(10)).toBe(false);
    expect(isGroupSlot(1.5)).toBe(false);
  });
});

describe("control group assign/recall round-trip", () => {
  it("recall returns the assigned live members ascending", () => {
    const w = world();
    const a = spawn(w);
    const b = spawn(w);
    const c = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(1, [c, a, b]);
    expect(groups.recall(1, 0)).toEqual([a, b, c]);
  });

  it("returns an empty array for an unassigned slot", () => {
    const groups = new ControlGroups(world());
    expect(groups.recall(5, 0)).toEqual([]);
  });

  it("append adds without clearing", () => {
    const w = world();
    const a = spawn(w);
    const b = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(2, [a]);
    groups.append(2, [b]);
    expect(groups.members(2)).toEqual([a, b]);
  });
});

describe("control group pruning", () => {
  it("drops dead units on recall", () => {
    const w = world();
    const a = spawn(w);
    const b = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(3, [a, b]);
    w.ecs.destroy(a);
    expect(groups.recall(3, 0)).toEqual([b]);
  });

  it("removeEntity clears the unit from every slot", () => {
    const w = world();
    const a = spawn(w);
    const b = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(1, [a, b]);
    groups.assign(2, [a]);
    groups.removeEntity(a);
    expect(groups.members(1)).toEqual([b]);
    expect(groups.members(2)).toEqual([]);
  });
});

describe("double-tap detection", () => {
  it("flags a second recall of the same slot within the window", () => {
    const w = world();
    const a = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(4, [a]);
    groups.recall(4, 1000);
    expect(groups.wasDoubleTap(4, 1000 + DOUBLE_TAP_MS - 1)).toBe(true);
  });

  it("does not flag a slow second tap or a different slot", () => {
    const w = world();
    const a = spawn(w);
    const groups = new ControlGroups(w);
    groups.assign(4, [a]);
    groups.recall(4, 1000);
    expect(groups.wasDoubleTap(4, 1000 + DOUBLE_TAP_MS + 50)).toBe(false);
    groups.recall(5, 2000);
    expect(groups.wasDoubleTap(4, 2000)).toBe(false);
  });
});
