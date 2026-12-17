import type { EntityId, Player } from "../../engine/types";
import type { World } from "../sim/world";
import { getBuilding, getUnit } from "../data";

/**
 * Victory / defeat tracking for a skirmish.
 *
 * A player is DEFEATED when they can no longer rebuild or continue the game:
 * they own no buildings AND have no undeployed MCV. In other words, as long as
 * a player keeps a single structure OR a base-crawler that can redeploy into a
 * Construction Yard, they are still in the fight. This mirrors the classic RTS
 * "lose all structures (and MCV)" rule.
 *
 * The match is OVER when at most one team still has an undefeated player:
 *   - exactly one surviving team  -> that team wins;
 *   - zero surviving teams (mutual destruction on the same tick) -> a draw.
 *
 * This module is pure logic over `World`: it reads the ECS exactly like a sim
 * system, never mutates entities, uses no RNG and never touches the DOM. It
 * writes only the `Player.defeated` flag (bookkeeping the HUD and AI already
 * read) and reports its verdict through the returned {@link MatchStatus}; the
 * runtime (skirmish.ts) turns that into a `matchOver` event.
 */

/** Does this entity have a production queue capable of making units? */
function isProducer(world: World, id: EntityId): boolean {
  const bk = world.ecs.get(id, "buildingKind");
  if (!bk) return false;
  const def = getBuilding(bk.defId);
  return !!def && !!def.produces && def.produces.length > 0;
}

/** Count of buildings a player currently owns. */
export function buildingCount(world: World, playerId: number): number {
  let n = 0;
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) n++;
  }
  return n;
}

/** True if the player owns at least one building that can produce units. */
export function hasProduction(world: World, playerId: number): boolean {
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (isProducer(world, e)) return true;
  }
  return false;
}

/** True if the player still has an undeployed MCV (base-crawler). */
export function hasMcv(world: World, playerId: number): boolean {
  for (const e of world.ecs.query("unitKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    const def = getUnit(world.ecs.get(e, "unitKind")!.defId);
    if (def && def.role === "mcv") return true;
  }
  return false;
}

/**
 * Has the player lost? Defeat = no buildings at all AND no MCV to redeploy.
 * A player that still owns walls/power but no production is NOT defeated (they
 * can still be finished off), matching the "destroy all structures" goal.
 */
export function isDefeated(world: World, playerId: number): boolean {
  return buildingCount(world, playerId) === 0 && !hasMcv(world, playerId);
}

export type MatchOutcome = "ongoing" | "win" | "draw";

export interface MatchStatus {
  outcome: MatchOutcome;
  /** Winning team id when `outcome === "win"`, else undefined. */
  winnerTeamId?: number;
  /** Player ids still alive (undefeated) at evaluation time. */
  survivors: number[];
  /** Player ids newly marked defeated by this evaluation pass. */
  newlyDefeated: number[];
}

/**
 * Evaluate the match: mark freshly defeated players, then decide whether the
 * match is over. Neutral players never count toward win conditions and are
 * never marked defeated. Returns the current {@link MatchStatus}.
 */
export function evaluateMatch(world: World): MatchStatus {
  const newlyDefeated: number[] = [];
  const contenders: Player[] = world.players.filter((p) => p.kind !== "neutral");

  for (const p of contenders) {
    if (p.defeated) continue;
    if (isDefeated(world, p.id)) {
      p.defeated = true;
      newlyDefeated.push(p.id);
    }
  }

  const survivors = contenders.filter((p) => !p.defeated);
  const survivingTeams = new Set(survivors.map((p) => p.teamId));

  let outcome: MatchOutcome = "ongoing";
  let winnerTeamId: number | undefined;
  if (survivingTeams.size === 1) {
    outcome = "win";
    winnerTeamId = [...survivingTeams][0];
  } else if (survivingTeams.size === 0) {
    outcome = "draw";
  }

  return {
    outcome,
    winnerTeamId,
    survivors: survivors.map((p) => p.id),
    newlyDefeated,
  };
}

/**
 * Convenience: is a specific player on the winning team of a finished match?
 * Returns false for ongoing matches and draws.
 */
export function didPlayerWin(status: MatchStatus, playerId: number, world: World): boolean {
  if (status.outcome !== "win") return false;
  const p = world.players[playerId];
  return !!p && p.teamId === status.winnerTeamId;
}
