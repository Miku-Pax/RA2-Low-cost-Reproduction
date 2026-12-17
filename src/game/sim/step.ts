import type { EntityId, Vec2 } from "../../engine/types";
import { createPathfinder, type Pathfinder } from "../../engine/pathfinding";
import type { Domain } from "../../engine/map/terrain";
import type { Command } from "./commands";
import type { World, GameWorld } from "./world";
import { stepEconomy, brownoutFactor } from "./economy";
import { stepHarvesters } from "./harvester";
import {
  stepProduction,
  queueProduction,
  cancelProduction,
  placeBuilding,
} from "./production";
import { stepMovement, assignFormation, setMoveGoal } from "./movement";
import { stepCombat, setStance, setAttackMove, attackMoveDest } from "./combat";
import { stepProjectiles } from "./projectiles";
import { processDeaths } from "./death";

/**
 * Deterministic simulation tick.
 *
 * The phase order is fixed and documented here because later features (AI, game
 * modes) step the sim through this single entry point:
 *
 *   commands -> production -> movement -> combat -> projectiles -> economy -> death
 *
 * Rationale:
 *   1. commands:    apply all queued intent first, so this tick acts on the
 *                   latest orders (determinism: same stream => same result).
 *   2. production:  advance build queues / spawn units before anyone moves.
 *   3. movement:    move units (including freshly spawned ones) along paths.
 *   4. combat:      acquire targets and fire from post-move positions.
 *   5. projectiles: advance shots and resolve impacts (damage is recorded).
 *   6. economy:     harvest cycle + recompute power/brownout from live state.
 *   7. death:       remove everything that reached zero hp this tick, once.
 *
 * Ore regrowth (map.tickRegrowth) and the tick counter advance last, matching
 * the base `GameWorld.step` contract.
 */
export class Sim {
  readonly pathfinder: Pathfinder;

  constructor(private readonly world: GameWorld) {
    this.pathfinder = createPathfinder(world.map);
  }

  /** Advance the simulation by one fixed step through the documented phases. */
  step(): void {
    const world = this.world;

    // 1. commands
    for (const cmd of world.drainCommands()) applyCommand(world, this.pathfinder, cmd);

    // 2. production
    stepProduction(world);

    // 3. movement
    stepMovement(world, this.pathfinder);

    // 4. combat
    stepCombat(world, (pid) => {
      const p = world.players[pid];
      return p ? brownoutFactor(p) : 1;
    });

    // 5. projectiles
    stepProjectiles(world);

    // 6. economy (harvest cycle + power grid)
    stepHarvesters(world, this.pathfinder);
    stepEconomy(world);

    // 7. death
    processDeaths(world);

    // Base bookkeeping: ore regrowth + tick counter.
    world.map.tickRegrowth();
    world.tick++;
  }

  /** Run `n` full sim ticks. */
  run(n: number): void {
    for (let i = 0; i < n; i++) this.step();
  }
}

export function createSim(world: GameWorld): Sim {
  return new Sim(world);
}

/** Apply one command to the world. Pure routing; no RNG. */
export function applyCommand(world: World, pathfinder: Pathfinder, cmd: Command): void {
  switch (cmd.t) {
    case "move":
      moveUnits(world, pathfinder, cmd.units, cmd.to, cmd.formation);
      break;
    case "attackMove":
      for (const id of cmd.units) {
        setAttackMove(world, id, cmd.to);
        setStance(world, id, "aggressive");
      }
      moveUnits(world, pathfinder, cmd.units, cmd.to, true);
      break;
    case "attack":
      for (const id of cmd.units) {
        const w = world.ecs.get(id, "weapon");
        if (w) w.targetId = cmd.target;
      }
      break;
    case "stop":
      for (const id of cmd.units) {
        const mob = world.ecs.get(id, "mobility");
        if (mob) mob.path = undefined;
        const w = world.ecs.get(id, "weapon");
        if (w) w.targetId = undefined;
        setAttackMove(world, id, undefined);
      }
      break;
    case "queueProduction":
      queueProduction(world, cmd.building, cmd.defId);
      break;
    case "cancelProduction":
      cancelProduction(world, cmd.building, cmd.index);
      break;
    case "placeBuilding":
      placeBuilding(world, cmd.playerId, cmd.defId, cmd.at);
      break;
    case "setRally":
    case "deploy":
    case "pause":
      // Rally points, MCV deploy and pause are handled by input/mode layers in
      // later features; the sim accepts and ignores them here.
      break;
  }
}

function moveUnits(
  world: World,
  pathfinder: Pathfinder,
  units: EntityId[],
  to: Vec2,
  formation: boolean,
): void {
  const movers = units.filter((id) => world.ecs.has(id, "mobility") && world.ecs.has(id, "transform"));
  if (movers.length === 0) return;
  if (formation && movers.length > 1) {
    assignFormation(world, pathfinder, movers, to);
    return;
  }
  for (const id of movers) {
    const mob = world.ecs.get(id, "mobility")!;
    const tf = world.ecs.get(id, "transform")!;
    const domain = mob.domain as Domain;
    const goal = world.map.worldToTile(to);
    setMoveGoal(world, id, goal);
    const path = pathfinder.find(world.map.worldToTile(tf.pos), goal, domain);
    mob.path = path ?? undefined;
  }
}

export { attackMoveDest };
