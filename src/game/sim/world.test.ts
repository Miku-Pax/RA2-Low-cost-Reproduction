import { describe, it, expect } from "vitest";
import type { Player } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "./world";

function makePlayers(): Player[] {
  return [
    {
      id: 0,
      kind: "human",
      faction: "allies",
      credits: 5000,
      power: { produced: 0, consumed: 0 },
      color: "#3b6",
      defeated: false,
      teamId: 0,
    },
    {
      id: 1,
      kind: "ai",
      faction: "soviets",
      credits: 5000,
      power: { produced: 0, consumed: 0 },
      color: "#b33",
      defeated: false,
      teamId: 1,
    },
  ];
}

function makeMap(): TileMap {
  return new TileMap({
    name: "w",
    width: 3,
    height: 3,
    terrain: [
      "land", "land", "land",
      "land", "ore", "land",
      "land", "land", "land",
    ],
    resources: [0, 0, 0, 0, 100, 0, 0, 0, 0],
    spawns: [],
  });
}

describe("GameWorld", () => {
  it("wires ecs, rng, map, players, events", () => {
    const world = new GameWorld({ seed: 1, map: makeMap(), players: makePlayers() });
    expect(world.tick).toBe(0);
    expect(world.players).toHaveLength(2);
    expect(world.ecs.create()).toBeGreaterThan(0);
    expect(typeof world.rng.next()).toBe("number");
    expect(world.events).toBeDefined();
  });

  it("advances ticks deterministically for empty runs", () => {
    const a = new GameWorld({ seed: 7, map: makeMap(), players: makePlayers() });
    const b = new GameWorld({ seed: 7, map: makeMap(), players: makePlayers() });
    a.run(100);
    b.run(100);
    expect(a.tick).toBe(100);
    expect(b.tick).toBe(100);
    expect(a.rng.getState()).toBe(b.rng.getState());
  });

  it("queues commands via submit and drains them in order", () => {
    const world = new GameWorld({ seed: 1, map: makeMap(), players: makePlayers() });
    world.submit({ t: "pause", paused: true });
    world.submit({ t: "stop", units: [1, 2] });
    const drained = world.drainCommands();
    expect(drained).toHaveLength(2);
    expect(drained[0]).toEqual({ t: "pause", paused: true });
    expect(world.drainCommands()).toHaveLength(0);
  });

  it("the event bus delivers typed payloads", () => {
    const world = new GameWorld({ seed: 1, map: makeMap(), players: makePlayers() });
    const seen: number[] = [];
    const unsub = world.events.on("entityDied", (p) => seen.push(p.id));
    world.events.emit("entityDied", { id: 42 });
    unsub();
    world.events.emit("entityDied", { id: 43 });
    expect(seen).toEqual([42]);
  });
});
