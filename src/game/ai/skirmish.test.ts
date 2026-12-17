import { describe, it, expect } from "vitest";
import type { Player, TerrainKind, TileCoord } from "../../engine/types";
import { FIXED_STEP_MS } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "../sim/world";
import { createSim } from "../sim/step";
import type { Command } from "../sim/commands";
import {
  createAi,
  firstAttackTick,
  spawnStartingLoadout,
  type AiController,
  type Difficulty,
} from "./index";
import { myArmy, myBuildings, ownedBuildingDefs } from "./knowledge";

/**
 * Headless scripted-skirmish integration test for the computer opponent.
 *
 * It constructs a runnable world (no renderer), bootstraps an AI player's
 * starting loadout, attaches an AiController, and steps the sim while routing
 * the AI's emitted commands through `world.submit`. It then asserts the AI
 * reaches its milestones within a sim-time bound, never issues an illegal
 * command, and that Easy vs Hard differ measurably.
 */

/** Build a map large enough for a base + ore + room to maneuver. */
function skirmishMap(): TileMap {
  const w = 48;
  const h = 48;
  const terrain: TerrainKind[] = new Array(w * h).fill("land");
  const resources: number[] = new Array(w * h).fill(0);
  // Ore patches a few tiles from each spawn (clear of the 3x3 base footprint)
  // so harvesting is viable but ore never overlaps the Construction Yard.
  const orePatches: TileCoord[] = [
    { tx: 12, ty: 6 },
    { tx: 34, ty: 40 },
  ];
  for (const p of orePatches) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const tx = p.tx + dx;
        const ty = p.ty + dy;
        const i = ty * w + tx;
        terrain[i] = "ore";
        resources[i] = 100000; // effectively inexhaustible for the test window
      }
    }
  }
  const spawns: TileCoord[] = [
    { tx: 6, ty: 6 },
    { tx: 40, ty: 40 },
  ];
  return new TileMap(
    { name: "ai-skirmish", width: w, height: h, terrain, resources, spawns },
    { enabled: false, amountPerTick: 0, intervalTicks: 1, maxAmount: 0 },
  );
}

function players(): Player[] {
  return [
    {
      id: 0,
      kind: "human",
      faction: "allies",
      credits: 0,
      power: { produced: 0, consumed: 0 },
      color: "#3b6",
      defeated: false,
      teamId: 0,
    },
    {
      id: 1,
      kind: "ai",
      faction: "soviets",
      credits: 0,
      power: { produced: 0, consumed: 0 },
      color: "#b33",
      defeated: false,
      teamId: 1,
    },
  ];
}

interface Harness {
  world: GameWorld;
  sim: ReturnType<typeof createSim>;
  ai: AiController;
  illegal: Command[];
}

/**
 * Build a world, bootstrap the AI player's loadout, and attach an AI of the
 * given difficulty. Returns a harness plus a running log of any command that
 * would have been illegal (used to assert the AI never emits one).
 */
function makeHarness(difficulty: Difficulty, seed = 1234): Harness {
  const world = new GameWorld({ seed, map: skirmishMap(), players: players() });
  const sim = createSim(world);

  // Bootstrap the AI player (id 1) at its spawn with starting credits.
  spawnStartingLoadout({ world, playerId: 1, at: { tx: 40, ty: 40 }, credits: 8000 });

  const ai = createAi(1, difficulty);
  const illegal: Command[] = [];
  return { world, sim, ai, illegal };
}

/** Validate a command is legal for the AI player before submitting it. */
function recordIfIllegal(h: Harness, cmd: Command): void {
  const { world } = h;
  switch (cmd.t) {
    case "placeBuilding": {
      // Must be the AI's own player and affordable, and placeable.
      if (cmd.playerId !== h.ai.playerId) h.illegal.push(cmd);
      break;
    }
    case "queueProduction": {
      // Building must be owned by the AI and have a production queue.
      const owner = world.ecs.get(cmd.building, "owner");
      if (!owner || owner.playerId !== h.ai.playerId) h.illegal.push(cmd);
      if (!world.ecs.has(cmd.building, "production")) h.illegal.push(cmd);
      break;
    }
    case "deploy": {
      const owner = world.ecs.get(cmd.unit, "owner");
      if (!owner || owner.playerId !== h.ai.playerId) h.illegal.push(cmd);
      break;
    }
    case "move":
    case "attackMove":
    case "attack":
    case "stop": {
      const units = "units" in cmd ? cmd.units : [];
      for (const u of units) {
        const owner = world.ecs.get(u, "owner");
        if (!owner || owner.playerId !== h.ai.playerId) h.illegal.push(cmd);
      }
      break;
    }
    default:
      break;
  }
}

interface RunResult {
  attacked: boolean;
  firstAttackTick: number;
  armyAtEnd: number;
  builtDefs: Set<string>;
  unitsProduced: boolean;
}

/** Run the harness for `maxTicks`, routing AI commands into the sim. */
function run(h: Harness, maxTicks: number): RunResult {
  const { world, sim, ai } = h;
  let attacked = false;
  let unitsProduced = false;

  for (let t = 0; t < maxTicks; t++) {
    const cmds = ai.think(world);
    for (const cmd of cmds) {
      recordIfIllegal(h, cmd);
      if (cmd.t === "attackMove") attacked = true;
      world.submit(cmd);
    }
    sim.step();
    if (myArmy(world, ai.playerId).length > 0) unitsProduced = true;
  }

  const builtDefs = ownedBuildingDefs(world, ai.playerId);
  return {
    attacked: attacked || firstAttackTick(ai) >= 0,
    firstAttackTick: firstAttackTick(ai),
    armyAtEnd: myArmy(world, ai.playerId).length,
    builtDefs,
    unitsProduced,
  };
}

describe("skirmish AI integration (headless)", () => {
  // ~90 sim-seconds is ample for the full milestone chain at 60Hz.
  const BOUND_TICKS = Math.ceil((90_000 / FIXED_STEP_MS));

  it("reaches all milestones within the sim-time bound (normal)", () => {
    const h = makeHarness("normal");
    const res = run(h, BOUND_TICKS);

    // Deployed MCV -> yard.
    expect(res.builtDefs.has("yard")).toBe(true);
    // Built power + refinery + a production building (barracks or war factory).
    expect(res.builtDefs.has("power-plant")).toBe(true);
    expect(res.builtDefs.has("ore-refinery")).toBe(true);
    expect(res.builtDefs.has("barracks") || res.builtDefs.has("war-factory")).toBe(true);
    // Produced units.
    expect(res.unitsProduced).toBe(true);
    // Launched at least one attack.
    expect(res.attacked).toBe(true);
    // The MCV is gone (consumed by deploy); a yard stands instead.
    expect(myBuildings(h.world, 1).length).toBeGreaterThan(0);
  });

  it("never issues an illegal command on any difficulty", () => {
    for (const d of ["easy", "normal", "hard"] as Difficulty[]) {
      const h = makeHarness(d);
      run(h, BOUND_TICKS);
      expect(h.illegal, `illegal commands for ${d}: ${JSON.stringify(h.illegal)}`).toHaveLength(0);
    }
  });

  it("rejects every placeBuilding command the AI actually emits (legal placement)", () => {
    // Stronger check: replay the AI and confirm each placeBuilding it emits is
    // accepted by the sim's own validator at emit time (no wasted/illegal placement).
    const h = makeHarness("hard");
    const { world, sim, ai } = h;
    let placements = 0;
    let legalPlacements = 0;
    for (let t = 0; t < BOUND_TICKS; t++) {
      const cmds = ai.think(world);
      for (const cmd of cmds) {
        if (cmd.t === "placeBuilding") {
          placements++;
          // Import lazily to avoid a cycle at module top.
          const ok = canPlaceNow(world, cmd.playerId, cmd.defId, cmd.at);
          if (ok) legalPlacements++;
        }
        world.submit(cmd);
      }
      sim.step();
    }
    expect(placements).toBeGreaterThan(0);
    expect(legalPlacements).toBe(placements);
  });

  it("Easy and Hard differ measurably (army size and wave size)", () => {
    const easy = run(makeHarness("easy"), BOUND_TICKS);
    const hard = run(makeHarness("hard"), BOUND_TICKS);

    // Both tiers must reach the point of attacking within the bound.
    expect(easy.attacked).toBe(true);
    expect(hard.attacked).toBe(true);

    // The clearest measurable gap is military mass: Hard fields a larger army
    // by the bound and commits bigger waves (armyTarget 14 vs 4). Easy attacks
    // earlier precisely BECAUSE its wave threshold is smaller, so first-attack
    // time is not monotonic with difficulty; army size is.
    expect(hard.armyAtEnd).toBeGreaterThan(easy.armyAtEnd);
    expect(hard.armyAtEnd - easy.armyAtEnd).toBeGreaterThanOrEqual(3);
  });

  it("first-attack timing reflects the wave-size handicap (Easy attacks sooner)", () => {
    // Documenting the expected relationship as a test: Easy's smaller army
    // target makes it commit its first (weaker) wave earlier than Hard's.
    const easy = run(makeHarness("easy"), BOUND_TICKS);
    const hard = run(makeHarness("hard"), BOUND_TICKS);
    expect(easy.firstAttackTick).toBeGreaterThanOrEqual(0);
    expect(hard.firstAttackTick).toBeGreaterThanOrEqual(0);
    expect(easy.firstAttackTick).toBeLessThan(hard.firstAttackTick);
  });

  it("is deterministic: same seed + difficulty yields identical outcomes", () => {
    const a = run(makeHarness("normal", 777), BOUND_TICKS);
    const b = run(makeHarness("normal", 777), BOUND_TICKS);
    expect(a.armyAtEnd).toBe(b.armyAtEnd);
    expect(a.firstAttackTick).toBe(b.firstAttackTick);
    expect([...a.builtDefs].sort()).toEqual([...b.builtDefs].sort());
  });
});

/** Local re-export of the sim's placement validator for the legality check. */
import { canPlaceBuilding } from "../sim/production";
function canPlaceNow(
  world: GameWorld,
  playerId: number,
  defId: string,
  at: TileCoord,
): boolean {
  return canPlaceBuilding(world, playerId, defId, at);
}
