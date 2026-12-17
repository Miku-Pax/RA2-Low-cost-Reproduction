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
  setRallyPoint,
} from "./production";
import { stepRepair, sellBuilding, toggleRepair } from "./repair";
import { getBuilding, getUnit } from "../data";
import { TILE_SIZE } from "../../engine/types";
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

    // 6. economy (harvest cycle + power grid + repair drip)
    stepHarvesters(world, this.pathfinder);
    stepEconomy(world);
    stepRepair(world);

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
    case "deploy":
      deployUnit(world, cmd.unit);
      break;
    case "setRally":
      setRallyPoint(world, cmd.building, cmd.to);
      break;
    case "setStance":
      for (const id of cmd.units) setStance(world, id, cmd.stance);
      break;
    case "sellBuilding":
      sellBuilding(world, cmd.building);
      break;
    case "toggleRepair":
      for (const id of cmd.entities) toggleRepair(world, id);
      break;
    case "pause":
      // Pause is handled by the input/mode layer (loop gate); the sim accepts
      // and ignores it here.
      break;
  }
}

/**
 * Deploy a mobile unit into its structure. The only deployable unit today is
 * the MCV (`base-crawler`, role "mcv"), which unpacks into a Construction Yard
 * on the tile it occupies. The yard is placed directly (bypassing the normal
 * build-radius check, since deploying founds a fresh base), and the MCV entity
 * is consumed. Deploy is rejected if the footprint does not fit on buildable
 * ground, leaving the MCV intact.
 */
export function deployUnit(world: World, unit: EntityId): EntityId {
  const kind = world.ecs.get(unit, "unitKind");
  const owner = world.ecs.get(unit, "owner");
  const tf = world.ecs.get(unit, "transform");
  if (!kind || !owner || !tf) return 0;
  const udef = getUnit(kind.defId);
  if (!udef || udef.role !== "mcv") return 0;

  const yardDef = getBuilding("yard");
  if (!yardDef) return 0;
  const { w, h } = yardDef.footprint;
  // Anchor the yard footprint centered on the MCV's tile.
  const center = world.map.worldToTile(tf.pos);
  const originTx = center.tx - Math.floor(w / 2);
  const originTy = center.ty - Math.floor(h / 2);

  // The footprint must sit on buildable ground.
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const terrain = world.map.terrainAt(originTx + dx, originTy + dy);
      if (terrain !== "land" && terrain !== "road") return 0;
    }
  }

  const id = world.ecs.create();
  const worldCenter = {
    x: (originTx + w / 2) * TILE_SIZE,
    y: (originTy + h / 2) * TILE_SIZE,
  };
  world.ecs.add(id, "transform", { pos: worldCenter, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId: owner.playerId });
  world.ecs.add(id, "health", { hp: yardDef.hp, max: yardDef.hp, armor: yardDef.armor });
  world.ecs.add(id, "footprint", { w, h });
  world.ecs.add(id, "vision", { range: yardDef.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.5 });

  world.ecs.destroy(unit);
  world.events.emit("entitySpawned", { id });
  world.events.emit("buildingPlaced", { id, playerId: owner.playerId, at: { tx: originTx, ty: originTy } });
  return id;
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
