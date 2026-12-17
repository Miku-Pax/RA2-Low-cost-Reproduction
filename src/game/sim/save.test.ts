import { describe, it, expect } from "vitest";
import type { Player } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "./world";
import { deserialize, serialize, SAVE_VERSION } from "./save";
import { createSkirmish } from "../modes/skirmish";
import { createSim } from "./step";
import { MAPS } from "../data/maps";
import { snapshotProjectiles } from "./projectiles";
import { snapshotCombatState } from "./combat";

function makePlayers(): Player[] {
  return [
    {
      id: 0,
      kind: "human",
      faction: "allies",
      credits: 5000,
      power: { produced: 10, consumed: 4 },
      color: "#3b6",
      defeated: false,
      teamId: 0,
    },
  ];
}

function makeMap(): TileMap {
  return new TileMap(
    {
      name: "save",
      width: 3,
      height: 1,
      terrain: ["ore", "land", "ore"],
      resources: [100, 0, 200],
      spawns: [],
    },
    { enabled: false, amountPerTick: 0, intervalTicks: 1, maxAmount: 0 },
  );
}

/** Capture a comparable plain-object view of world state for deep-equal. */
function snapshotOf(world: GameWorld) {
  return {
    tick: world.tick,
    seed: world.seed,
    rngState: world.rng.getState(),
    players: world.players,
    ecs: world.ecs.snapshot(),
    resources: world.map.resourceSnapshot(),
    pending: world.commands.snapshot(),
  };
}

describe("save/load round-trip", () => {
  it("round-trips a world deep-equal", () => {
    const world = new GameWorld({ seed: 123, map: makeMap(), players: makePlayers() });
    // Mutate some state: spawn entities, advance rng + ticks, harvest, queue cmd.
    const u = world.ecs.create();
    world.ecs.add(u, "transform", { pos: { x: 12, y: 34 }, facing: 2 });
    world.ecs.add(u, "owner", { playerId: 0 });
    const b = world.ecs.create();
    world.ecs.add(b, "health", { hp: 80, max: 100, armor: "building" });
    world.rng.next();
    world.rng.next();
    world.run(10);
    world.map.harvest(0, 0, 40);
    world.submit({ t: "move", units: [u], to: { x: 1, y: 2 }, formation: true });

    const save = serialize(world);
    expect(save.version).toBe(SAVE_VERSION);
    expect(save.seed).toBe(123);
    expect(save.tick).toBe(10);

    const restored = deserialize(save, makeMap());
    expect(snapshotOf(restored)).toEqual(snapshotOf(world));
  });

  it("restored world continues the rng identically", () => {
    const world = new GameWorld({ seed: 55, map: makeMap(), players: makePlayers() });
    world.rng.next();
    world.rng.next();
    const save = serialize(world);
    const restored = deserialize(save, makeMap());
    const expected = [world.rng.next(), world.rng.next(), world.rng.next()];
    expect([restored.rng.next(), restored.rng.next(), restored.rng.next()]).toEqual(
      expected,
    );
  });

  it("rejects an unknown save version", () => {
    const world = new GameWorld({ seed: 1, map: makeMap(), players: makePlayers() });
    const save = serialize(world);
    expect(() => deserialize({ ...save, version: 999 }, makeMap())).toThrow();
  });
});

/**
 * End-to-end mid-match save/load: run a real skirmish partway (so combat,
 * movement, projectiles, stances and rally points are all live), save it,
 * deserialize into a fresh world, then step BOTH the original and the restored
 * world forward the same number of ticks. If the restore captured all in-flight
 * order state, the two worlds stay byte-for-byte identical, proving the resume
 * is deterministic (not just the ECS snapshot but the whole simulation).
 */
describe("save/load resumes a skirmish identically", () => {
  /** A comparable, order-independent view of the whole sim state. */
  function worldState(world: GameWorld) {
    return {
      tick: world.tick,
      rng: world.rng.getState(),
      players: world.players.map((p) => ({ ...p, power: { ...p.power } })),
      ecs: world.ecs.snapshot(),
      resources: world.map.resourceSnapshot(),
      combat: snapshotCombatState(world),
      projectiles: snapshotProjectiles(world),
    };
  }

  it("a mid-match save resumes to an identical deterministic state", () => {
    const config = {
      map: MAPS[0].file,
      seed: 90125,
      startingCredits: 5000,
      players: [
        { kind: "ai" as const, faction: "allies" as const, difficulty: "hard" as const, teamId: 0 },
        { kind: "ai" as const, faction: "soviets" as const, difficulty: "normal" as const, teamId: 1 },
      ],
    };

    // Run far enough that units are moving, firing, and projectiles are mid-air.
    const original = createSkirmish(config);
    for (let i = 0; i < 2400; i++) original.step();

    // There should be real in-flight state to round-trip at this point.
    expect(original.world.ecs.query("transform").length).toBeGreaterThan(5);

    const save = serialize(original.world);
    expect(save.version).toBe(SAVE_VERSION);

    // Rebuild a fresh map from the same file (terrain is not stored in the save)
    // and deserialize the world into it.
    const restoredWorld = deserialize(save, TileMap.fromFile(config.map));
    const restoredSim = createSim(restoredWorld);

    // Immediately after restore the two worlds must be identical.
    expect(worldState(restoredWorld)).toEqual(worldState(original.world));

    // Step both forward WITHOUT any new commands (pure sim). They must stay in
    // lockstep, which is only possible if every piece of in-flight order state
    // (stances, attack-move goals, projectiles, move goals) was restored.
    for (let i = 0; i < 300; i++) {
      original.sim.step();
      restoredSim.step();
    }
    expect(worldState(restoredWorld)).toEqual(worldState(original.world));
  });
});
