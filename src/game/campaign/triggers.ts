import {
  FIXED_STEP_MS,
  TILE_SIZE,
  type EntityId,
  type TileCoord,
} from "../../engine/types";
import type { World } from "../sim/world";
import { getBuilding, getUnit } from "../data";
import { grantCredits } from "../sim/economy";

/**
 * Event-bus-driven mission trigger system.
 *
 * A mission is scripted as a list of {@link Trigger}s. Each trigger pairs a
 * {@link Condition} with one or more {@link Action}s. The {@link TriggerSystem}
 * runs once per sim tick (after the sim step): it evaluates every armed
 * trigger's condition and, when satisfied, runs its actions and (by default)
 * disarms the trigger so it fires exactly once.
 *
 * Conditions come in two flavours, both resolved by polling the world each
 * tick so the system stays deterministic and order-independent:
 *   - sim-state polls: `timer` (elapsed sim time), `creditsReached`,
 *     `areaEntered`, `allObjectivesComplete`, `custom`;
 *   - destruction polls: `entityDestroyed` / `playerDefeated`, derived from the
 *     live ECS (an entity is "destroyed" once it is no longer alive). We poll
 *     rather than subscribe to `entityDied` so a mission author never has to
 *     worry about listener lifetimes, and replays stay deterministic.
 *
 * Actions mutate the world through the same command-free helpers the sim uses
 * (spawn, reveal via a fog callback, grant credits, flip objective/mission
 * state). They never touch the DOM; the briefing UI reads {@link MissionState}.
 *
 * Determinism: no `Math.random` / `Date.now`; triggers are evaluated in array
 * order; spawns use the ECS directly exactly like production.
 */

// ---------------------------------------------------------------------------
// Objectives + mission state
// ---------------------------------------------------------------------------

export type ObjectiveStatus = "active" | "complete" | "failed";

export interface Objective {
  id: string;
  /** Short player-facing text shown in the tracker. */
  text: string;
  /** Primary objectives drive win/lose; optional ones are bonus. */
  optional?: boolean;
  status: ObjectiveStatus;
}

export type MissionOutcome = "ongoing" | "won" | "lost";

/**
 * Live mission bookkeeping the trigger actions write and the briefing UI reads.
 * It is plain data (no behaviour) so it can be snapshotted or inspected freely.
 */
export class MissionState {
  outcome: MissionOutcome = "ongoing";
  readonly objectives: Objective[];
  /** Messages surfaced to the player this run, newest last. */
  readonly messages: MissionMessage[] = [];

  constructor(objectives: Array<Omit<Objective, "status">>) {
    this.objectives = objectives.map((o) => ({ ...o, status: "active" }));
  }

  objective(id: string): Objective | undefined {
    return this.objectives.find((o) => o.id === id);
  }

  /** Primary (non-optional) objectives only. */
  primary(): Objective[] {
    return this.objectives.filter((o) => !o.optional);
  }

  allPrimaryComplete(): boolean {
    const primary = this.primary();
    return primary.length > 0 && primary.every((o) => o.status === "complete");
  }
}

export interface MissionMessage {
  /** Sim time (ms) the message was posted. */
  atMs: number;
  text: string;
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

/**
 * A condition is a pure predicate over the world + mission state evaluated each
 * tick. The small declarative set below covers the scripted-campaign needs;
 * `custom` is the escape hatch for a one-off predicate.
 */
export type Condition =
  | { kind: "timer"; afterMs: number }
  | { kind: "creditsReached"; playerId: number; credits: number }
  | { kind: "entityDestroyed"; entity: () => EntityId }
  | { kind: "allEntitiesDestroyed"; entities: () => EntityId[] }
  | { kind: "playerDefeated"; playerId: number }
  | { kind: "playerHasNoUnits"; playerId: number }
  | {
      kind: "areaEntered";
      playerId: number;
      area: TileCoord;
      radiusTiles: number;
    }
  | { kind: "objectiveComplete"; objectiveId: string }
  | { kind: "allObjectivesComplete" }
  | { kind: "custom"; test: (world: World, state: MissionState) => boolean };

function unitCount(world: World, playerId: number): number {
  let n = 0;
  for (const e of world.ecs.query("unitKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) n++;
  }
  return n;
}

function buildingCount(world: World, playerId: number): number {
  let n = 0;
  for (const e of world.ecs.query("buildingKind", "owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) n++;
  }
  return n;
}

/** Evaluate a condition against the current world + mission state. */
export function evaluateCondition(
  world: World,
  state: MissionState,
  cond: Condition,
): boolean {
  switch (cond.kind) {
    case "timer":
      return world.tick * FIXED_STEP_MS >= cond.afterMs;
    case "creditsReached": {
      const p = world.players[cond.playerId];
      return !!p && p.credits >= cond.credits;
    }
    case "entityDestroyed":
      return !world.ecs.alive(cond.entity());
    case "allEntitiesDestroyed": {
      const ids = cond.entities();
      return ids.length > 0 && ids.every((id) => !world.ecs.alive(id));
    }
    case "playerDefeated": {
      const p = world.players[cond.playerId];
      return !!p && p.defeated;
    }
    case "playerHasNoUnits":
      return unitCount(world, cond.playerId) === 0 && buildingCount(world, cond.playerId) === 0;
    case "areaEntered": {
      const cx = (cond.area.tx + 0.5) * TILE_SIZE;
      const cy = (cond.area.ty + 0.5) * TILE_SIZE;
      const r = cond.radiusTiles * TILE_SIZE;
      for (const e of world.ecs.query("transform", "owner")) {
        if (world.ecs.get(e, "owner")!.playerId !== cond.playerId) continue;
        const tf = world.ecs.get(e, "transform")!;
        const dx = tf.pos.x - cx;
        const dy = tf.pos.y - cy;
        if (dx * dx + dy * dy <= r * r) return true;
      }
      return false;
    }
    case "objectiveComplete": {
      const o = state.objective(cond.objectiveId);
      return !!o && o.status === "complete";
    }
    case "allObjectivesComplete":
      return state.allPrimaryComplete();
    case "custom":
      return cond.test(world, state);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Callback the runtime supplies so `reveal` can lift fog for the viewer. */
export type RevealFn = (area: TileCoord, radiusTiles: number) => void;

export interface ActionContext {
  world: World;
  state: MissionState;
  /** Reveal map area for the local player (fog is a view concern). */
  reveal: RevealFn;
}

export type Action =
  | { kind: "message"; text: string }
  | { kind: "completeObjective"; objectiveId: string }
  | { kind: "failObjective"; objectiveId: string }
  | { kind: "win" }
  | { kind: "lose" }
  | { kind: "grantCredits"; playerId: number; amount: number }
  | { kind: "reveal"; area: TileCoord; radiusTiles: number }
  | {
      kind: "spawnUnit";
      playerId: number;
      defId: string;
      at: TileCoord;
      /** Optional callback so a mission can capture the spawned id. */
      capture?: (id: EntityId) => void;
    }
  | {
      kind: "spawnBuilding";
      playerId: number;
      defId: string;
      at: TileCoord;
      capture?: (id: EntityId) => void;
    }
  | {
      kind: "reinforce";
      playerId: number;
      units: Array<{ defId: string; at: TileCoord }>;
      message?: string;
    }
  | { kind: "custom"; run: (ctx: ActionContext) => void };

/** Run a single action against the world + mission state. */
export function runAction(ctx: ActionContext, action: Action): void {
  const { world, state } = ctx;
  switch (action.kind) {
    case "message":
      state.messages.push({ atMs: world.tick * FIXED_STEP_MS, text: action.text });
      break;
    case "completeObjective": {
      const o = state.objective(action.objectiveId);
      if (o && o.status === "active") o.status = "complete";
      break;
    }
    case "failObjective": {
      const o = state.objective(action.objectiveId);
      if (o && o.status === "active") o.status = "failed";
      break;
    }
    case "win":
      if (state.outcome === "ongoing") state.outcome = "won";
      break;
    case "lose":
      if (state.outcome === "ongoing") state.outcome = "lost";
      break;
    case "grantCredits":
      grantCredits(world, action.playerId, action.amount);
      break;
    case "reveal":
      ctx.reveal(action.area, action.radiusTiles);
      break;
    case "spawnUnit": {
      const id = spawnMissionUnit(world, action.playerId, action.defId, action.at);
      if (id && action.capture) action.capture(id);
      break;
    }
    case "spawnBuilding": {
      const id = spawnMissionBuilding(world, action.playerId, action.defId, action.at);
      if (id && action.capture) action.capture(id);
      break;
    }
    case "reinforce": {
      for (const u of action.units) {
        spawnMissionUnit(world, action.playerId, u.defId, u.at);
      }
      if (action.message) {
        state.messages.push({ atMs: world.tick * FIXED_STEP_MS, text: action.message });
      }
      break;
    }
    case "custom":
      action.run(ctx);
      break;
  }
}

// ---------------------------------------------------------------------------
// Triggers + system
// ---------------------------------------------------------------------------

export interface Trigger {
  /** Stable id for debugging / tests. */
  id: string;
  condition: Condition;
  actions: Action[];
  /** Fire once (default) or repeatedly while the condition holds. */
  repeat?: boolean;
  /** Internal: set once a one-shot trigger has fired. */
  fired?: boolean;
  /** Internal: how many times the trigger has fired (tests assert exactly 1). */
  fireCount?: number;
}

/**
 * Drives a mission's triggers. Construct with the trigger list + a reveal
 * callback, then call {@link evaluate} once per sim tick after the sim step.
 */
export class TriggerSystem {
  constructor(
    private readonly world: World,
    private readonly state: MissionState,
    private readonly triggers: Trigger[],
    private readonly reveal: RevealFn = () => {},
  ) {
    for (const t of this.triggers) {
      t.fired ??= false;
      t.fireCount ??= 0;
    }
  }

  /** Evaluate all armed triggers once; fire the ready ones. */
  evaluate(): void {
    const ctx: ActionContext = { world: this.world, state: this.state, reveal: this.reveal };
    for (const t of this.triggers) {
      if (t.fired && !t.repeat) continue;
      if (!evaluateCondition(this.world, this.state, t.condition)) continue;
      for (const action of t.actions) runAction(ctx, action);
      t.fired = true;
      t.fireCount = (t.fireCount ?? 0) + 1;
    }
  }

  /** Test helper: how many times a trigger has fired. */
  fireCountOf(id: string): number {
    return this.triggers.find((t) => t.id === id)?.fireCount ?? 0;
  }
}

// ---------------------------------------------------------------------------
// Spawn helpers (shared with mission runtime)
// ---------------------------------------------------------------------------

/**
 * Spawn a unit entity for a player at a tile, mirroring production's component
 * layout so missions, reinforcements and the sim all build identical units.
 */
export function spawnMissionUnit(
  world: World,
  playerId: number,
  defId: string,
  tile: TileCoord,
): EntityId {
  const def = getUnit(defId);
  if (!def) return 0;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: world.map.tileToWorld(tile), facing: 0 });
  world.ecs.add(id, "unitKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.4 });
  world.ecs.add(id, "mobility", {
    speed: def.speed,
    domain: def.domain === "water" ? "water" : "land",
  });
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  if (def.role === "harvester") {
    world.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  }
  world.events.emit("entitySpawned", { id });
  return id;
}

/**
 * Spawn a building entity for a player at a tile (footprint origin). Mirrors
 * `production.placeBuilding` but bypasses build-radius checks, since missions
 * place pre-existing structures (enemy bases, neutral tech) directly.
 */
export function spawnMissionBuilding(
  world: World,
  playerId: number,
  defId: string,
  at: TileCoord,
): EntityId {
  const def = getBuilding(defId);
  if (!def) return 0;
  const id = world.ecs.create();
  const center = {
    x: (at.tx + def.footprint.w / 2) * TILE_SIZE,
    y: (at.ty + def.footprint.h / 2) * TILE_SIZE,
  };
  world.ecs.add(id, "transform", { pos: center, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: TILE_SIZE * 0.5 });
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  // The Construction Yard hosts the player's serial building-construction queue
  // (RA flow), so it carries a production component just like a unit factory.
  if (defId === "yard" || (def.produces && def.produces.length > 0)) {
    world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  }
  world.events.emit("entitySpawned", { id });
  world.events.emit("buildingPlaced", { id, playerId, at });
  return id;
}
