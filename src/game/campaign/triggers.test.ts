import { describe, it, expect } from "vitest";
import { makeWorld } from "../sim/testutil";
import { TILE_SIZE, type TileCoord } from "../../engine/types";
import {
  MissionState,
  TriggerSystem,
  evaluateCondition,
  spawnMissionUnit,
  spawnMissionBuilding,
  type Trigger,
} from "./triggers";

function stateWith(ids: string[] = ["a", "b"]): MissionState {
  return new MissionState(ids.map((id) => ({ id, text: id })));
}

describe("mission conditions", () => {
  it("timer fires once sim time passes the threshold", () => {
    const world = makeWorld();
    const state = stateWith();
    const cond = { kind: "timer", afterMs: 100 } as const;
    expect(evaluateCondition(world, state, cond)).toBe(false);
    for (let i = 0; i < 10; i++) world.tick++;
    // 10 ticks ~= 166ms > 100ms.
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });

  it("creditsReached tracks a player's treasury", () => {
    const world = makeWorld(16, 16, 500);
    const state = stateWith();
    const cond = { kind: "creditsReached", playerId: 0, credits: 1000 } as const;
    expect(evaluateCondition(world, state, cond)).toBe(false);
    world.players[0].credits = 1200;
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });

  it("entityDestroyed becomes true once the entity is gone", () => {
    const world = makeWorld();
    const id = spawnMissionUnit(world, 0, "allies-rifleman", { tx: 3, ty: 3 });
    const state = stateWith();
    const cond = { kind: "entityDestroyed", entity: () => id } as const;
    expect(evaluateCondition(world, state, cond)).toBe(false);
    world.ecs.destroy(id);
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });

  it("areaEntered detects a player's unit inside the radius", () => {
    const world = makeWorld(40, 40);
    const area: TileCoord = { tx: 20, ty: 20 };
    const state = stateWith();
    const cond = { kind: "areaEntered", playerId: 0, area, radiusTiles: 2 } as const;
    expect(evaluateCondition(world, state, cond)).toBe(false);
    spawnMissionUnit(world, 0, "allies-rifleman", { tx: 20, ty: 20 });
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });

  it("areaEntered ignores the wrong player", () => {
    const world = makeWorld(40, 40);
    const state = stateWith();
    const cond = { kind: "areaEntered", playerId: 0, area: { tx: 10, ty: 10 }, radiusTiles: 2 } as const;
    spawnMissionUnit(world, 1, "soviets-trooper", { tx: 10, ty: 10 });
    expect(evaluateCondition(world, state, cond)).toBe(false);
  });

  it("allObjectivesComplete requires every primary objective done", () => {
    const world = makeWorld();
    const state = new MissionState([
      { id: "x", text: "x" },
      { id: "y", text: "y" },
      { id: "bonus", text: "bonus", optional: true },
    ]);
    const cond = { kind: "allObjectivesComplete" } as const;
    expect(evaluateCondition(world, state, cond)).toBe(false);
    state.objective("x")!.status = "complete";
    expect(evaluateCondition(world, state, cond)).toBe(false);
    state.objective("y")!.status = "complete";
    // Optional objective still incomplete, but primaries are done.
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });

  it("playerHasNoUnits is true only when both units and buildings are gone", () => {
    const world = makeWorld();
    const state = stateWith();
    const cond = { kind: "playerHasNoUnits", playerId: 1 } as const;
    expect(evaluateCondition(world, state, cond)).toBe(true);
    const u = spawnMissionUnit(world, 1, "soviets-trooper", { tx: 2, ty: 2 });
    expect(evaluateCondition(world, state, cond)).toBe(false);
    world.ecs.destroy(u);
    expect(evaluateCondition(world, state, cond)).toBe(true);
  });
});

describe("trigger system", () => {
  it("fires a one-shot trigger exactly once", () => {
    const world = makeWorld();
    const state = stateWith();
    const triggers: Trigger[] = [
      {
        id: "t1",
        condition: { kind: "timer", afterMs: 0 },
        actions: [{ kind: "completeObjective", objectiveId: "a" }],
      },
    ];
    const sys = new TriggerSystem(world, state, triggers);
    sys.evaluate();
    sys.evaluate();
    sys.evaluate();
    expect(sys.fireCountOf("t1")).toBe(1);
    expect(state.objective("a")!.status).toBe("complete");
  });

  it("repeating triggers fire every tick the condition holds", () => {
    const world = makeWorld();
    const state = stateWith();
    const triggers: Trigger[] = [
      {
        id: "rep",
        repeat: true,
        condition: { kind: "timer", afterMs: 0 },
        actions: [{ kind: "grantCredits", playerId: 0, amount: 1 }],
      },
    ];
    const sys = new TriggerSystem(world, state, triggers);
    const before = world.players[0].credits;
    sys.evaluate();
    sys.evaluate();
    expect(sys.fireCountOf("rep")).toBe(2);
    expect(world.players[0].credits).toBe(before + 2);
  });

  it("win/lose actions set the outcome once and never flip it", () => {
    const world = makeWorld();
    const state = stateWith();
    const triggers: Trigger[] = [
      { id: "w", condition: { kind: "timer", afterMs: 0 }, actions: [{ kind: "win" }] },
      { id: "l", condition: { kind: "timer", afterMs: 0 }, actions: [{ kind: "lose" }] },
    ];
    const sys = new TriggerSystem(world, state, triggers);
    sys.evaluate();
    // First-in-array win wins; the later lose cannot override a resolved state.
    expect(state.outcome).toBe("won");
  });

  it("reinforce spawns units and posts a message", () => {
    const world = makeWorld(20, 20);
    const state = stateWith();
    const triggers: Trigger[] = [
      {
        id: "reinf",
        condition: { kind: "timer", afterMs: 0 },
        actions: [
          {
            kind: "reinforce",
            playerId: 0,
            message: "Here they come",
            units: [
              { defId: "allies-rifleman", at: { tx: 2, ty: 2 } },
              { defId: "allies-rifleman", at: { tx: 3, ty: 2 } },
            ],
          },
        ],
      },
    ];
    const sys = new TriggerSystem(world, state, triggers);
    sys.evaluate();
    const owned = world.ecs.query("unitKind", "owner").filter((e) => world.ecs.get(e, "owner")!.playerId === 0);
    expect(owned.length).toBe(2);
    expect(state.messages.at(-1)?.text).toBe("Here they come");
  });

  it("reveal actions route through the supplied callback", () => {
    const world = makeWorld();
    const state = stateWith();
    const revealed: Array<{ area: TileCoord; r: number }> = [];
    const triggers: Trigger[] = [
      {
        id: "rev",
        condition: { kind: "timer", afterMs: 0 },
        actions: [{ kind: "reveal", area: { tx: 5, ty: 5 }, radiusTiles: 3 }],
      },
    ];
    const sys = new TriggerSystem(world, state, triggers, (area, r) => revealed.push({ area, r }));
    sys.evaluate();
    expect(revealed).toEqual([{ area: { tx: 5, ty: 5 }, r: 3 }]);
  });
});

describe("mission spawn helpers", () => {
  it("spawnMissionUnit builds a complete unit entity", () => {
    const world = makeWorld();
    const id = spawnMissionUnit(world, 0, "allies-hunter-tank", { tx: 4, ty: 4 });
    expect(id).toBeGreaterThan(0);
    expect(world.ecs.get(id, "unitKind")?.defId).toBe("allies-hunter-tank");
    expect(world.ecs.has(id, "weapon")).toBe(true);
    expect(world.ecs.get(id, "owner")?.playerId).toBe(0);
    const tf = world.ecs.get(id, "transform")!;
    expect(tf.pos.x).toBeCloseTo((4 + 0.5) * TILE_SIZE);
  });

  it("spawnMissionBuilding gives producers a production queue", () => {
    const world = makeWorld();
    const id = spawnMissionBuilding(world, 1, "war-factory", { tx: 6, ty: 6 });
    expect(world.ecs.get(id, "buildingKind")?.defId).toBe("war-factory");
    expect(world.ecs.has(id, "production")).toBe(true);
    expect(world.ecs.has(id, "footprint")).toBe(true);
  });
});
