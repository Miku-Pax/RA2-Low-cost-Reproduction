import { describe, it, expect } from "vitest";
import { TILE_SIZE, type EntityId, type Vec2 } from "../../engine/types";
import { GameWorld } from "../../game/sim/world";
import { landMap, makePlayers, setTile } from "../../game/sim/testutil";
import {
  contextCommand,
  attackMoveCommand,
  stopCommand,
  rallyCommand,
  movableUnits,
  hasHarvester,
} from "./commands";

function world(): GameWorld {
  return new GameWorld({ seed: 1, map: landMap(40, 40), players: makePlayers() });
}

function spawnUnit(
  w: GameWorld,
  playerId: number,
  pos: Vec2,
  opts: { defId?: string; harvester?: boolean; weapon?: boolean } = {},
): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { ...pos }, facing: 0 });
  w.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "unitKind", { defId: opts.defId ?? "allies-rifleman" });
  w.ecs.add(id, "mobility", { speed: 2, domain: "land" });
  w.ecs.add(id, "health", { hp: 60, max: 60, armor: "infantry" });
  if (opts.harvester) w.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  if (opts.weapon) w.ecs.add(id, "weapon", { defId: opts.defId ?? "allies-rifleman", cooldownMs: 0 });
  return id;
}

function spawnBuilding(w: GameWorld, playerId: number, pos: Vec2): EntityId {
  const id = w.ecs.create();
  w.ecs.add(id, "transform", { pos: { ...pos }, facing: 0 });
  w.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.5 });
  w.ecs.add(id, "owner", { playerId });
  w.ecs.add(id, "buildingKind", { defId: "barracks" });
  w.ecs.add(id, "production", { queue: [], progressMs: 0 });
  return id;
}

describe("selection helpers", () => {
  it("movableUnits keeps only entities with mobility + transform", () => {
    const w = world();
    const u = spawnUnit(w, 0, { x: 10, y: 10 });
    const b = spawnBuilding(w, 0, { x: 50, y: 50 });
    expect(movableUnits(w, [u, b])).toEqual([u]);
  });

  it("hasHarvester detects a harvester in the selection", () => {
    const w = world();
    const h = spawnUnit(w, 0, { x: 10, y: 10 }, { harvester: true });
    const u = spawnUnit(w, 0, { x: 20, y: 20 });
    expect(hasHarvester(w, [u, h])).toBe(true);
    expect(hasHarvester(w, [u])).toBe(false);
  });
});

describe("contextCommand", () => {
  it("issues attack when right-clicking an enemy", () => {
    const w = world();
    const u = spawnUnit(w, 0, { x: 100, y: 100 }, { weapon: true });
    const enemy = spawnUnit(w, 1, { x: 200, y: 200 });
    const cmds = contextCommand(
      w,
      { entity: enemy, world: { x: 200, y: 200 } },
      { playerId: 0, selection: [u] },
    );
    expect(cmds).toEqual([{ t: "attack", units: [u], target: enemy }]);
  });

  it("issues move when right-clicking open ground", () => {
    const w = world();
    const u = spawnUnit(w, 0, { x: 100, y: 100 });
    const cmds = contextCommand(
      w,
      { entity: 0, world: { x: 300, y: 320 } },
      { playerId: 0, selection: [u] },
    );
    expect(cmds).toEqual([
      { t: "move", units: [u], to: { x: 300, y: 320 }, formation: false },
    ]);
  });

  it("uses formation=true for multiple movers", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 100, y: 100 });
    const b = spawnUnit(w, 0, { x: 120, y: 120 });
    const cmds = contextCommand(
      w,
      { entity: 0, world: { x: 300, y: 320 } },
      { playerId: 0, selection: [a, b] },
    );
    expect(cmds[0]).toMatchObject({ t: "move", formation: true });
    expect((cmds[0] as { units: EntityId[] }).units).toEqual([a, b]);
  });

  it("moves only harvesters onto an ore tile", () => {
    const w = world();
    // Mark a tile as ore and target its centre.
    setTile(w.map, 5, 6, "ore", 500);
    const harvester = spawnUnit(w, 0, { x: 100, y: 100 }, { harvester: true });
    const rifleman = spawnUnit(w, 0, { x: 110, y: 110 });
    const oreCentre = w.map.tileToWorld({ tx: 5, ty: 6 });
    const cmds = contextCommand(
      w,
      { entity: 0, world: oreCentre },
      { playerId: 0, selection: [harvester, rifleman] },
    );
    expect(cmds).toHaveLength(1);
    expect(cmds[0]).toMatchObject({ t: "move" });
    expect((cmds[0] as { units: EntityId[] }).units).toEqual([harvester]);
    expect((cmds[0] as { to: Vec2 }).to).toEqual(oreCentre);
  });

  it("returns nothing when no movable units are selected", () => {
    const w = world();
    const b = spawnBuilding(w, 0, { x: 50, y: 50 });
    const cmds = contextCommand(
      w,
      { entity: 0, world: { x: 300, y: 300 } },
      { playerId: 0, selection: [b] },
    );
    expect(cmds).toEqual([]);
  });
});

describe("attackMove / stop / rally", () => {
  it("attackMoveCommand targets all movers", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 10, y: 10 });
    const b = spawnUnit(w, 0, { x: 20, y: 20 });
    expect(attackMoveCommand(w, { x: 400, y: 400 }, [a, b])).toEqual([
      { t: "attackMove", units: [a, b], to: { x: 400, y: 400 } },
    ]);
  });

  it("stopCommand stops all movers", () => {
    const w = world();
    const a = spawnUnit(w, 0, { x: 10, y: 10 });
    expect(stopCommand(w, [a])).toEqual([{ t: "stop", units: [a] }]);
  });

  it("rallyCommand emits setRally only for a single owned building", () => {
    const w = world();
    const b = spawnBuilding(w, 0, { x: 50, y: 50 });
    expect(rallyCommand(w, 0, [b], { x: 300, y: 300 })).toEqual([
      { t: "setRally", building: b, to: { x: 300, y: 300 } },
    ]);
    // Not a single building -> no command.
    const u = spawnUnit(w, 0, { x: 10, y: 10 });
    expect(rallyCommand(w, 0, [b, u], { x: 300, y: 300 })).toEqual([]);
    // Enemy building -> no command.
    const enemyB = spawnBuilding(w, 1, { x: 80, y: 80 });
    expect(rallyCommand(w, 0, [enemyB], { x: 300, y: 300 })).toEqual([]);
  });
});
