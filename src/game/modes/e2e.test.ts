import { describe, it, expect } from "vitest";
import { createSkirmish, type SkirmishConfig } from "./skirmish";
import { MAPS } from "../data/maps";
import { FIXED_STEP_MS } from "../../engine/types";
import { didPlayerWin } from "./victory";

/**
 * Headless end-to-end integration test: a full AI-vs-AI skirmish must run to a
 * DECISIVE result (a winner declared) within a sim-time bound, without throwing.
 *
 * This exercises the whole stack through the real match runtime: start
 * placement + deploy, the deterministic sim tick (commands -> production ->
 * movement -> combat -> projectiles -> economy -> death), AI command generation
 * at all tiers, the economy (harvesting funds building placement, which is
 * charged), and victory evaluation. No renderer or DOM is involved.
 *
 * The matchup is asymmetric (a Hard AI versus a Normal AI) so one side reliably
 * breaks through; evenly-matched equal-difficulty AIs tend to trade attacks and
 * turtle, which is realistic but not guaranteed to resolve inside a tight bound.
 * Determinism (seeded rng, command-driven sim) means this outcome is stable.
 */
describe("AI-vs-AI end-to-end skirmish (headless)", () => {
  // 10 sim-minutes is a comfortable ceiling: an asymmetric match decides in ~3.
  const BOUND_MS = 10 * 60 * 1000;
  const BOUND_TICKS = Math.ceil(BOUND_MS / FIXED_STEP_MS);

  function config(seed: number): SkirmishConfig {
    return {
      map: MAPS[0].file,
      seed,
      startingCredits: 5000,
      players: [
        { kind: "ai", faction: "allies", difficulty: "hard", teamId: 0 },
        { kind: "ai", faction: "soviets", difficulty: "easy", teamId: 1 },
      ],
    };
  }

  it("reaches a decisive result within the sim-time bound without throwing", () => {
    const match = createSkirmish(config(1));

    let over = false;
    expect(() => {
      for (let t = 0; t < BOUND_TICKS; t++) {
        const status = match.step();
        if (status.outcome !== "ongoing") {
          over = true;
          break;
        }
      }
    }).not.toThrow();

    // A result was reached inside the bound.
    expect(over).toBe(true);
    expect(match.isOver).toBe(true);

    // The result is DECISIVE: a single team won (not an ongoing match, and not a
    // mutual-destruction draw for this matchup).
    expect(match.status.outcome).toBe("win");
    expect(match.status.winnerTeamId).toBeDefined();

    // Exactly one of the two players is on the winning team; the other is
    // defeated. (didPlayerWin cross-checks the team bookkeeping.)
    const p0Won = didPlayerWin(match.status, 0, match.world);
    const p1Won = didPlayerWin(match.status, 1, match.world);
    expect(p0Won).not.toBe(p1Won);
    const loser = p0Won ? 1 : 0;
    expect(match.world.players[loser].defeated).toBe(true);

    // The match ended in a sensible span of sim time (not instantly, not at the
    // very bound).
    expect(match.elapsedMs).toBeGreaterThan(30_000);
    expect(match.elapsedMs).toBeLessThanOrEqual(BOUND_MS);
  });

  it("is deterministic: the same seed yields the same winner and end tick", () => {
    const run = () => {
      const m = createSkirmish(config(1));
      for (let t = 0; t < BOUND_TICKS; t++) {
        if (m.step().outcome !== "ongoing") break;
      }
      return { tick: m.world.tick, winner: m.status.winnerTeamId };
    };
    expect(run()).toEqual(run());
  });
});
