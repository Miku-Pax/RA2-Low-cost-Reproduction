import type { Player } from "../../engine/types";
import { Rng } from "../../engine/math/rng";
import { EntityStore, createEcs, type Ecs } from "../../engine/ecs";
import { TileMap } from "../../engine/map/tilemap";
import { CommandQueue, type Command } from "./commands";
import { TypedEventBus, type EventBus } from "./eventbus";

/**
 * Mutable simulation state, wiring together the ECS, seeded RNG, map, players
 * and event bus. Conforms to the `World` contract in
 * `10-interface-contracts.md`.
 *
 * Determinism rules enforced by construction:
 *  - All randomness comes from `world.rng` (seeded); no `Math.random`.
 *  - All intent arrives via `submit(cmd)` and is drained at tick start.
 *  - `tick` advances one fixed step per `step()`.
 */
export interface World {
  tick: number;
  rng: Rng;
  map: TileMap;
  players: Player[];
  ecs: Ecs;
  readonly events: EventBus;
  submit(cmd: Command): void;
}

export interface WorldOptions {
  seed: number;
  map: TileMap;
  players: Player[];
}

export class GameWorld implements World {
  tick = 0;
  rng: Rng;
  map: TileMap;
  players: Player[];
  ecs: EntityStore;
  readonly events: TypedEventBus;
  readonly commands: CommandQueue;

  constructor(opts: WorldOptions) {
    this.rng = new Rng(opts.seed);
    this.map = opts.map;
    this.players = opts.players;
    this.ecs = createEcs();
    this.events = new TypedEventBus();
    this.commands = new CommandQueue();
    this.seed = opts.seed;
  }

  /** The original seed, retained for save/replay. */
  readonly seed: number;

  submit(cmd: Command): void {
    this.commands.submit(cmd);
  }

  /** Drain the commands queued for this tick (sim systems process the result). */
  drainCommands(): Command[] {
    return this.commands.drain();
  }

  /**
   * Advance the simulation by one fixed step. This base implementation only
   * advances the tick counter and ore regrowth; game systems (economy, combat,
   * movement) are layered on in later features and run between these steps.
   */
  step(): void {
    this.map.tickRegrowth();
    this.tick++;
  }

  /** Run `n` empty ticks; used by tests to prove deterministic advancement. */
  run(n: number): void {
    for (let i = 0; i < n; i++) this.step();
  }
}

export function createWorld(opts: WorldOptions): GameWorld {
  return new GameWorld(opts);
}
