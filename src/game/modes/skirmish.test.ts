import { describe, it, expect } from "vitest";
import { createSkirmish, type SkirmishConfig } from "./skirmish";
import { MAPS } from "../data/maps";
import { myBuildings } from "../ai/knowledge";
import { buildability, findPlacementTile } from "../sim/production";
import type { MatchStatus } from "./victory";

/**
 * Headless skirmish-runtime tests. They exercise the real match bootstrap
 * (start placement, AI attach, deterministic stepping, victory wiring) without
 * any renderer or DOM.
 */

function config(overrides: Partial<SkirmishConfig> = {}): SkirmishConfig {
  return {
    map: MAPS[0].file,
    seed: 2024,
    startingCredits: 5000,
    players: [
      { kind: "human", faction: "allies", teamId: 0 },
      { kind: "ai", faction: "soviets", difficulty: "normal", teamId: 1 },
    ],
    ...overrides,
  };
}

describe("skirmish bootstrap", () => {
  it("places a Construction Yard + starter units per player and grants credits", () => {
    const match = createSkirmish(config());
    expect(match.starts).toHaveLength(2);
    for (const start of match.starts) {
      // Yard deployed from the MCV.
      expect(start.yard).toBeGreaterThan(0);
      expect(match.world.ecs.get(start.yard, "buildingKind")?.defId).toBe("yard");
      // At least one starter unit (faction loadout minus the MCV).
      expect(start.units.length).toBeGreaterThanOrEqual(1);
      // Credits granted.
      expect(match.world.players[start.playerId].credits).toBeGreaterThanOrEqual(5000);
    }
  });

  it("identifies the local human player as slot 0", () => {
    const match = createSkirmish(config());
    expect(match.localPlayerId).toBe(0);
  });

  it("is deterministic: same config + seed yields identical tick state", () => {
    const run = (): number => {
      const m = createSkirmish(config());
      for (let i = 0; i < 600; i++) m.step();
      return myBuildings(m.world, 1).length;
    };
    expect(run()).toBe(run());
  });

  it("supports a 4-player map with four start locations", () => {
    const quartet = MAPS.find((m) => m.id === "quartet-basin")!;
    const match = createSkirmish(
      config({
        map: quartet.file,
        players: [
          { kind: "human", faction: "allies", teamId: 0 },
          { kind: "ai", faction: "soviets", difficulty: "easy", teamId: 1 },
          { kind: "ai", faction: "allies", difficulty: "easy", teamId: 2 },
          { kind: "ai", faction: "soviets", difficulty: "easy", teamId: 3 },
        ],
      }),
    );
    expect(match.starts).toHaveLength(4);
    expect(match.ais).toHaveLength(3);
  });
});

describe("skirmish building placement", () => {
  it("the human can place a Power Plant near its yard and is charged", () => {
    const match = createSkirmish(config());
    const pid = match.localPlayerId;
    const verdict = buildability(match.world, pid, "power-plant");
    expect(verdict.ok).toBe(true);
    const at = findPlacementTile(match.world, pid, "power-plant")!;
    const before = match.world.players[pid].credits;
    match.world.submit({ t: "placeBuilding", playerId: pid, defId: "power-plant", at });
    match.step();
    expect(myBuildings(match.world, pid).some((e) => match.world.ecs.get(e, "buildingKind")?.defId === "power-plant")).toBe(true);
    expect(match.world.players[pid].credits).toBe(before - 800);
  });
});

describe("skirmish match resolution", () => {
  it("fires matchOver exactly once and declares the survivor the winner", () => {
    const match = createSkirmish(config());
    const fired: MatchStatus[] = [];
    match.onMatchOver((s) => fired.push(s));

    // Advance a few ticks of normal play (nobody wins yet).
    for (let i = 0; i < 120; i++) match.step();
    expect(match.isOver).toBe(false);
    expect(fired).toHaveLength(0);

    // Wipe out the AI player's base + MCV to force a decision.
    destroyPlayer(match.world, 1);
    const status = match.step();

    expect(status.outcome).toBe("win");
    expect(status.winnerTeamId).toBe(0);
    expect(match.isOver).toBe(true);
    expect(fired).toHaveLength(1);
    expect(fired[0].outcome).toBe("win");

    // Stepping again after the match is over is a no-op (callback not re-fired).
    match.step();
    expect(fired).toHaveLength(1);
  });

  it("the human loses when its own base is destroyed", () => {
    const match = createSkirmish(config());
    let result: MatchStatus | undefined;
    match.onMatchOver((s) => (result = s));
    destroyPlayer(match.world, 0);
    match.step();
    expect(result?.outcome).toBe("win");
    expect(result?.winnerTeamId).toBe(1); // the AI team wins
    expect(match.world.players[0].defeated).toBe(true);
  });
});

/** Destroy every building and MCV a player owns (defeat condition). */
function destroyPlayer(world: ReturnType<typeof createSkirmish>["world"], playerId: number): void {
  const doomed: number[] = [];
  for (const e of world.ecs.query("owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.has(e, "buildingKind") || world.ecs.has(e, "unitKind")) doomed.push(e);
  }
  for (const e of doomed) world.ecs.destroy(e);
}
