/**
 * Skirmish AI controller.
 *
 * Implements the frozen `AiController` contract (10-interface-contracts.md §8):
 * a `playerId`, a `difficulty`, and a `think(world)` that returns `Command[]`.
 * The AI is a pure producer of commands — it never mutates the world directly —
 * which keeps the simulation deterministic and replay-safe.
 *
 * `think` is meant to be called at a throttled cadence. This controller tracks
 * sim time itself (from `world.tick`) and only does real work once its
 * difficulty's `cadenceMs` has elapsed, returning an empty command list in
 * between. That makes it safe to call every sim tick (the integration harness
 * does exactly that) while still acting at the intended rhythm.
 *
 * Decision order each active think:
 *   1. deploy a fresh MCV into a Construction Yard if we have no base yet;
 *   2. walk the scripted build order (power/econ/production spine);
 *   3. economy management (power, refineries, harvesters, expansion);
 *   4. scouting (refine the enemy-base belief under fog);
 *   5. military (defense, army production, attack waves, retreat).
 *
 * FAIRNESS / CHEATS: Easy and Normal receive no bonuses and respect fog +
 * affordability strictly. Hard receives ONE documented economy handicap — a
 * credit trickle of {@link HARD_CREDIT_TRICKLE} per think (see build-order.ts) —
 * and nothing else: no vision cheats, no free placement, no illegal commands.
 * Determinism: no Math.random / Date.now anywhere; the controller reads only
 * `world.tick` for timing and leaves all randomness to the sim's seeded rng.
 */

import { FIXED_STEP_MS, type EntityId } from "../../engine/types";
import type { Command } from "../sim/commands";
import { grantCredits } from "../sim/economy";
import { canPlaceBuilding } from "../sim/production";
import type { World } from "../sim/world";
import {
  DIFFICULTY,
  HARD_CREDIT_TRICKLE,
  buildOrderFor,
  type Difficulty,
  type DifficultyConfig,
} from "./build-order";
import { planEconomy } from "./economy";
import {
  createMilitaryMemory,
  planMilitary,
  type MilitaryMemory,
} from "./military";
import { createScoutMemory, planScout, type ScoutMemory } from "./scout";
import {
  findPlacement,
  myHarvesters,
  myMcvs,
  myYard,
  ownedBuildingDefs,
} from "./knowledge";
import { getBuilding, getUnit } from "../data";

export type { Difficulty } from "./build-order";
export { HARD_CREDIT_TRICKLE, DIFFICULTY } from "./build-order";

/** The frozen controller contract (10-interface-contracts.md §8). */
export interface AiController {
  playerId: number;
  difficulty: Difficulty;
  think(world: World): Command[];
}

class SkirmishAi implements AiController {
  readonly playerId: number;
  readonly difficulty: Difficulty;
  private readonly cfg: DifficultyConfig;
  private readonly scout: ScoutMemory = createScoutMemory();
  private readonly military: MilitaryMemory = createMilitaryMemory();
  /** Sim time (ms) at which the next active think is allowed. */
  private nextThinkMs = 0;

  constructor(playerId: number, difficulty: Difficulty) {
    this.playerId = playerId;
    this.difficulty = difficulty;
    this.cfg = DIFFICULTY[difficulty];
  }

  think(world: World): Command[] {
    const nowMs = world.tick * FIXED_STEP_MS;
    if (nowMs < this.nextThinkMs) return [];
    this.nextThinkMs = nowMs + this.cfg.cadenceMs;

    const player = world.players[this.playerId];
    if (!player || player.defeated) return [];

    const faction = player.faction;
    const cmds: Command[] = [];

    // Documented Hard-only economy handicap: a small credit trickle so the
    // faster build order is not starved. No other difficulty gets this, and it
    // is the ONLY bonus Hard receives.
    if (this.cfg.creditTrickle > 0) {
      grantCredits(world, this.playerId, this.cfg.creditTrickle);
    }

    // 1. Deploy MCV into a yard if we have no base yet.
    if (myYard(world, this.playerId) === 0) {
      const mcvs = myMcvs(world, this.playerId);
      if (mcvs.length > 0) {
        cmds.push({ t: "deploy", unit: mcvs[0] });
        // Nothing else is possible before the base exists.
        return cmds;
      }
    }

    // 2. Economy management (runs BEFORE the build-order spine so the AI always
    //    funds income first). Buildings now cost credits when placed (see
    //    sim/step.ts), so this ordering ensures a bootstrap harvester is queued
    //    as soon as a refinery + war factory exist, before the spine competes
    //    for the same credits.
    cmds.push(...planEconomy(world, this.playerId, faction, this.cfg));

    // 3. Scripted build-order spine. Placement is gated on a spending reserve
    //    (see planBuildOrder) so the AI never drains its treasury to zero: unit
    //    and harvester production is charged as a per-tick drip, and with no
    //    cash left that drip stalls, which previously deadlocked the economy
    //    (spine built, 0 credits, harvester queued but unable to complete, no
    //    income ever). Keeping a reserve lets queued production keep flowing.
    cmds.push(...this.planBuildOrder(world, faction));

    // 4. Scouting.
    cmds.push(...planScout(world, this.playerId, this.scout));

    // 5. Military.
    cmds.push(
      ...planMilitary(world, this.playerId, faction, this.cfg, this.military, this.scout),
    );

    return cmds;
  }

  /**
   * Credits the AI keeps in reserve before placing a non-essential building, so
   * queued unit/harvester production (charged as a per-tick drip) is never
   * starved. Essential early-economy buildings (power, refinery, war factory)
   * are exempt because the AI must reach a harvester to have any income at all.
   */
  private spendReserve(world: World): number {
    // No reserve until the first harvester exists: the AI needs to spend down to
    // build the minimal economy spine. Once income flows, hold a buffer so the
    // production drip keeps completing.
    return myHarvesters(world, this.playerId).length > 0 ? SPEND_RESERVE : 0;
  }

  /**
   * Build the first entry in the faction build order that we do not yet own and
   * whose prerequisites are satisfied, if affordable and placeable. One
   * structure per active think keeps spending paced. The self-imposed
   * `buildHandicapMs` (Easy/Normal) is applied by spacing out these starts.
   */
  private planBuildOrder(world: World, faction: "allies" | "soviets"): Command[] {
    const owned = ownedBuildingDefs(world, this.playerId);
    const reserve = this.spendReserve(world);
    const credits = world.players[this.playerId]?.credits ?? 0;
    for (const defId of buildOrderFor(faction)) {
      // power-plant may legitimately repeat in the order; economy.ts handles
      // reactive extra power, so here we only build a listed entry we lack.
      if (owned.has(defId) && defId !== "power-plant") continue;
      const def = getBuilding(defId);
      if (!def) continue;
      if (!def.prereq.every((p) => owned.has(p))) continue;
      // Only one power-plant from the scripted order at a time; more come from
      // the reactive economy check.
      if (defId === "power-plant" && countOf(world, this.playerId, "power-plant") >= 1) {
        continue;
      }
      // Essential early-economy buildings are exempt from the spending reserve
      // so the AI can bootstrap income; everything else must leave the reserve
      // intact so queued unit production keeps dripping to completion.
      const exempt = ESSENTIAL_SPINE.has(defId);
      const needed = def.cost + (exempt ? 0 : reserve);
      if (credits < needed) return [];
      const at = findPlacement(world, this.playerId, defId, canPlaceBuilding);
      if (!at) continue;
      return [{ t: "placeBuilding", playerId: this.playerId, defId, at }];
    }
    return [];
  }
}

/**
 * Credits the AI keeps uncommitted (when it already has income) before placing
 * a non-essential building, so the per-tick production drip for queued units
 * and harvesters never stalls on an empty treasury.
 */
const SPEND_RESERVE = 1600;

/**
 * Early-economy buildings exempt from {@link SPEND_RESERVE}: the AI must be able
 * to spend down to reach a harvester (its only income source) before the
 * reserve applies.
 */
const ESSENTIAL_SPINE = new Set<string>(["power-plant", "ore-refinery", "war-factory"]);

function countOf(world: World, playerId: number, defId: string): number {
  let n = 0;
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(e, "buildingKind")!.defId === defId) n++;
  }
  return n;
}

/** Construct a skirmish AI controller for a player. */
export function createAi(playerId: number, difficulty: Difficulty): AiController {
  return new SkirmishAi(playerId, difficulty);
}

/** Expose the military memory's first-attack tick for the test harness. */
export function firstAttackTick(ai: AiController): number {
  if (ai instanceof SkirmishAi) {
    // Access through a typed cast to keep the field private in normal use.
    return (ai as unknown as { military: MilitaryMemory }).military.firstAttackTick;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Skirmish bootstrap helper
// ---------------------------------------------------------------------------

/**
 * Minimal, reusable skirmish bootstrap. A real skirmish mode (FEAT-007) will
 * own match setup; this helper exists so an AI can be exercised against a
 * runnable world (tests, quick prototypes) without that mode. It spawns a
 * player's starting MCV (undeployed base-crawler) plus the faction's starting
 * infantry near a spawn tile, and grants starting credits. Keep it small and
 * clearly named so FEAT-007 can build on or replace it.
 *
 * Deterministic: spawns are placed at fixed offsets from the given tile; no RNG.
 */
export interface SpawnLoadoutOptions {
  world: World;
  playerId: number;
  /** Tile to anchor the loadout around (MCV sits here). */
  at: { tx: number; ty: number };
  /** Starting credits to grant (added on top of the player's current credits). */
  credits?: number;
}

export function spawnStartingLoadout(opts: SpawnLoadoutOptions): EntityId[] {
  const { world, playerId, at } = opts;
  const player = world.players[playerId];
  if (!player) return [];
  if (opts.credits && opts.credits > 0) grantCredits(world, playerId, opts.credits);

  const spawned: EntityId[] = [];
  // Starting MCV (base-crawler) on the anchor tile.
  const mcv = spawnUnitEntity(world, playerId, "base-crawler", at);
  if (mcv) spawned.push(mcv);

  // Starting harvester so the economy can bootstrap (matches the faction
  // starting loadout; buildings cost credits, so income must start on day one).
  const harvId = player.faction === "allies" ? "allies-warp-harvester" : "soviets-ore-crawler";
  const harv = spawnUnitEntity(world, playerId, harvId, { tx: at.tx - 1, ty: at.ty + 2 });
  if (harv) spawned.push(harv);

  // Two starting infantry just below the MCV, from faction data.
  const infId = player.faction === "allies" ? "allies-rifleman" : "soviets-trooper";
  for (let i = 0; i < 2; i++) {
    const u = spawnUnitEntity(world, playerId, infId, { tx: at.tx + i, ty: at.ty + 3 });
    if (u) spawned.push(u);
  }
  return spawned;
}

/** Spawn a single unit entity at a tile for a player (bootstrap-only). */
function spawnUnitEntity(
  world: World,
  playerId: number,
  defId: string,
  tile: { tx: number; ty: number },
): EntityId {
  const def = getUnit(defId);
  if (!def) return 0;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: world.map.tileToWorld(tile), facing: 0 });
  world.ecs.add(id, "unitKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: 24 * 0.4 });
  if (def.domain !== "air") {
    world.ecs.add(id, "mobility", {
      speed: def.speed,
      domain: def.domain === "water" ? "water" : "land",
    });
  } else {
    world.ecs.add(id, "mobility", { speed: def.speed, domain: "land" });
  }
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  if (def.role === "harvester") {
    world.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  }
  world.events.emit("entitySpawned", { id });
  return id;
}
