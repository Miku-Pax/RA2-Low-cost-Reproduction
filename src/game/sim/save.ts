import type { Player } from "../../engine/types";
import { EntityStore, type EcsSnapshot } from "../../engine/ecs";
import type { Command } from "./commands";
import { GameWorld } from "./world";
import {
  snapshotCombatState,
  restoreCombatState,
  type CombatStateEntry,
} from "./combat";
import {
  snapshotMoveState,
  restoreMoveState,
  type MoveStateEntry,
} from "./movement";
import {
  snapshotProjectiles,
  restoreProjectiles,
  type Projectile,
} from "./projectiles";
import {
  snapshotRallyPoints,
  restoreRallyPoints,
  type RallyEntry,
} from "./production";
import {
  snapshotHarvesterScratch,
  restoreHarvesterScratch,
  type HarvScratchEntry,
} from "./harvester";

/**
 * Deterministic save/load. A save captures everything needed to reconstruct an
 * identical `World`: seed, current RNG state, tick, players, ECS contents, map
 * resource deltas and any pending commands. Serializing is replay-friendly
 * because the RNG state is persisted exactly.
 *
 * `SaveGame` shape frozen in `10-interface-contracts.md`.
 */
export interface SaveGame {
  version: number;
  seed: number;
  tick: number;
  /** JSON-encoded {@link WorldBlob}. */
  blob: string;
}

// Bumped to 2 when in-flight order state (combat stance/attack-move, movement
// goals, live projectiles, rally points) was added to the blob so a mid-match
// save resumes to a byte-identical deterministic state.
export const SAVE_VERSION = 2;

interface WorldBlob {
  rngState: number;
  players: Player[];
  ecs: EcsSnapshot;
  resources: number[];
  commands: Command[];
  /** Per-entity firing stance + active attack-move goal. */
  combat: CombatStateEntry[];
  /** Per-entity movement bookkeeping (stuck tracking + goal tile). */
  movement: MoveStateEntry[];
  /** Projectiles currently in flight. */
  projectiles: Projectile[];
  /** Per-building rally points. */
  rally: RallyEntry[];
  /** Per-harvester scratch (current ore tile + evading flag). */
  harvesters: HarvScratchEntry[];
}

export function serialize(world: GameWorld): SaveGame {
  const blob: WorldBlob = {
    rngState: world.rng.getState(),
    players: structuredClone(world.players),
    ecs: world.ecs.snapshot(),
    resources: world.map.resourceSnapshot(),
    commands: world.commands.snapshot(),
    combat: snapshotCombatState(world),
    movement: snapshotMoveState(world),
    projectiles: snapshotProjectiles(world),
    rally: snapshotRallyPoints(world),
    harvesters: snapshotHarvesterScratch(world),
  };
  return {
    version: SAVE_VERSION,
    seed: world.seed,
    tick: world.tick,
    blob: JSON.stringify(blob),
  };
}

/**
 * Rebuild a `World` from a save. The caller supplies a fresh `TileMap` built
 * from the same map file (terrain is static and not stored in the save); the
 * map's resource grid is then overwritten with the saved deltas.
 */
export function deserialize(save: SaveGame, map: GameWorld["map"]): GameWorld {
  if (save.version !== SAVE_VERSION) {
    throw new Error(`Unsupported save version ${save.version}`);
  }
  const blob = JSON.parse(save.blob) as WorldBlob;
  const world = new GameWorld({
    seed: save.seed,
    map,
    players: structuredClone(blob.players),
  });
  world.tick = save.tick;
  world.rng.setState(blob.rngState);
  world.ecs = EntityStore.fromSnapshot(blob.ecs);
  world.map.restoreResources(blob.resources);
  world.commands.restore(blob.commands);
  // In-flight order state lives in per-world maps outside the ECS; restore it so
  // the resumed match continues identically (stances, attack-moves, projectiles
  // mid-air, movement re-path goals and factory rally points).
  restoreCombatState(world, blob.combat ?? []);
  restoreMoveState(world, blob.movement ?? []);
  restoreProjectiles(world, blob.projectiles ?? []);
  restoreRallyPoints(world, blob.rally ?? []);
  restoreHarvesterScratch(world, blob.harvesters ?? []);
  return world;
}
