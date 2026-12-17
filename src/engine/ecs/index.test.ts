import { describe, it, expect } from "vitest";
import { EntityStore, createEcs } from "./index";

describe("EntityStore", () => {
  it("creates distinct, non-zero ids", () => {
    const ecs = createEcs();
    const a = ecs.create();
    const b = ecs.create();
    expect(a).not.toBe(0);
    expect(a).not.toBe(b);
    expect(ecs.alive(a)).toBe(true);
    expect(ecs.alive(b)).toBe(true);
    expect(ecs.alive(999)).toBe(false);
  });

  it("adds/gets/has/removes components", () => {
    const ecs = createEcs();
    const id = ecs.create();
    expect(ecs.has(id, "owner")).toBe(false);
    ecs.add(id, "owner", { playerId: 3 });
    expect(ecs.has(id, "owner")).toBe(true);
    expect(ecs.get(id, "owner")).toEqual({ playerId: 3 });
    ecs.remove(id, "owner");
    expect(ecs.has(id, "owner")).toBe(false);
    expect(ecs.get(id, "owner")).toBeUndefined();
  });

  it("does not add components to dead/non-existent entities", () => {
    const ecs = createEcs();
    ecs.add(42, "owner", { playerId: 1 });
    expect(ecs.has(42, "owner")).toBe(false);
  });

  it("queries entities having all listed components, sorted ascending", () => {
    const ecs = createEcs();
    const a = ecs.create();
    const b = ecs.create();
    const c = ecs.create();
    ecs.add(a, "owner", { playerId: 1 });
    ecs.add(a, "vision", { range: 5 });
    ecs.add(b, "owner", { playerId: 1 });
    ecs.add(c, "vision", { range: 2 });

    expect(ecs.query("owner")).toEqual([a, b]);
    expect(ecs.query("vision")).toEqual([a, c]);
    expect(ecs.query("owner", "vision")).toEqual([a]);
    expect(ecs.query("health")).toEqual([]);
  });

  it("empty query returns all live entities ascending", () => {
    const ecs = createEcs();
    const a = ecs.create();
    const b = ecs.create();
    expect(ecs.query()).toEqual([a, b]);
  });

  it("destroy removes an entity from all queries", () => {
    const ecs = createEcs();
    const a = ecs.create();
    const b = ecs.create();
    ecs.add(a, "owner", { playerId: 1 });
    ecs.add(b, "owner", { playerId: 2 });
    ecs.destroy(a);
    expect(ecs.alive(a)).toBe(false);
    expect(ecs.query("owner")).toEqual([b]);
    expect(ecs.get(a, "owner")).toBeUndefined();
    // Destroying twice is a no-op.
    ecs.destroy(a);
    expect(ecs.query("owner")).toEqual([b]);
  });

  it("snapshots and restores deep-equal", () => {
    const ecs = createEcs();
    const a = ecs.create();
    const b = ecs.create();
    ecs.add(a, "transform", { pos: { x: 1, y: 2 }, facing: 3 });
    ecs.add(b, "health", { hp: 10, max: 10, armor: "light" });

    const snap = ecs.snapshot();
    const restored = EntityStore.fromSnapshot(snap);
    expect(restored.snapshot()).toEqual(snap);
    expect(restored.get(a, "transform")).toEqual({ pos: { x: 1, y: 2 }, facing: 3 });
    expect(restored.query("health")).toEqual([b]);

    // Deep clone: mutating the restored store must not affect the snapshot.
    restored.get(a, "transform")!.pos.x = 99;
    expect(snap.components.transform![0][1].pos.x).toBe(1);
  });

  it("preserves nextId across snapshot so new ids do not collide", () => {
    const ecs = createEcs();
    const a = ecs.create();
    ecs.create();
    const restored = EntityStore.fromSnapshot(ecs.snapshot());
    const next = restored.create();
    expect(next).toBeGreaterThan(a);
    expect(restored.alive(next)).toBe(true);
  });
});
