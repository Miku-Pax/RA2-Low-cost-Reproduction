import type { EntityId, TileCoord, Vec2 } from "../../engine/types";

/**
 * All player and AI intent enters the simulation as a `Command`. The sim
 * applies queued commands at the start of each tick, which keeps the simulation
 * deterministic (same seed + same command stream => same result) and lets the
 * renderer/HUD and AI stay strictly producers of commands.
 *
 * Shape frozen in `10-interface-contracts.md`.
 */
export type Command =
  | { t: "move"; units: EntityId[]; to: Vec2; formation: boolean }
  | { t: "attack"; units: EntityId[]; target: EntityId }
  | { t: "attackMove"; units: EntityId[]; to: Vec2 }
  | { t: "stop"; units: EntityId[] }
  | { t: "setRally"; building: EntityId; to: Vec2 }
  | { t: "queueProduction"; building: EntityId; defId: string }
  | { t: "cancelProduction"; building: EntityId; index: number }
  | { t: "placeBuilding"; playerId: number; defId: string; at: TileCoord }
  | { t: "placeReadyBuilding"; playerId: number; building: EntityId; defId: string; at: TileCoord }
  | { t: "deploy"; unit: EntityId }
  | { t: "pause"; paused: boolean }
  // --- UX optimization intents (additive; see 10-interface-contracts.md) ---
  | { t: "setStance"; units: EntityId[]; stance: "aggressive" | "guard" | "holdFire" }
  | { t: "sellBuilding"; building: EntityId }
  | { t: "toggleRepair"; entities: EntityId[] };

/**
 * FIFO command queue. `submit` enqueues; `drain` returns and clears the pending
 * commands so the sim can process exactly the batch present at tick start.
 */
export class CommandQueue {
  private pending: Command[] = [];

  submit(cmd: Command): void {
    this.pending.push(cmd);
  }

  /** Return all pending commands in submission order and clear the queue. */
  drain(): Command[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  get size(): number {
    return this.pending.length;
  }

  /** Current pending commands (for serialization), as a defensive copy. */
  snapshot(): Command[] {
    return this.pending.map((c) => structuredClone(c));
  }

  restore(cmds: Command[]): void {
    this.pending = cmds.map((c) => structuredClone(c));
  }
}

export function createCommandQueue(): CommandQueue {
  return new CommandQueue();
}
