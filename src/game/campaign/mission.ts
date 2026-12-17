import type { FactionId, Player, PlayerKind, TileCoord, Vec2 } from "../../engine/types";
import { FIXED_STEP_MS } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import type { MapFileFormat } from "../../engine/map/format";
import { GameWorld } from "../sim/world";
import { createSim, type Sim } from "../sim/step";
import { grantCredits } from "../sim/economy";
import { FACTIONS } from "../data/factions";
import { createAi, type AiController, type Difficulty } from "../ai";
import { isDefeated } from "../modes/victory";
import {
  MissionState,
  TriggerSystem,
  spawnMissionBuilding,
  spawnMissionUnit,
  type Objective,
  type RevealFn,
  type Trigger,
} from "./triggers";

/**
 * Mission descriptor + runtime for the scripted campaign.
 *
 * A {@link MissionDef} is pure data: the map, the players and their starting
 * forces, the objective list, the briefing text, an intro-camera focus, and a
 * factory that builds the trigger list (triggers often need to capture entity
 * ids spawned at setup, so they are produced after placement via a builder that
 * receives the live {@link MissionContext}).
 *
 * {@link MissionRuntime} turns a descriptor into a running world: it builds the
 * deterministic `World`, places each player's forces, grants credits, attaches
 * AI controllers to AI players, wires the {@link TriggerSystem}, and advances
 * everything one fixed tick at a time via {@link step}. It layers the trigger
 * system on top of the same `Sim` the skirmish mode uses, so combat/economy/
 * movement all behave identically; the mission logic lives entirely in triggers
 * and {@link MissionState}.
 *
 * Determinism: placement is fixed, all randomness is `world.rng`, AI intent is
 * routed through `world.submit` as commands. No DOM, no `Date.now`.
 */

export interface StartingUnit {
  defId: string;
  at: TileCoord;
}

export interface StartingBuilding {
  defId: string;
  /** Footprint origin tile. */
  at: TileCoord;
}

export interface MissionPlayer {
  kind: PlayerKind;
  faction: FactionId;
  /** Team id; players sharing a team are allied. Slot 0 is the human. */
  teamId: number;
  /** AI difficulty for `kind === "ai"`. */
  difficulty?: Difficulty;
  startingCredits: number;
  buildings?: StartingBuilding[];
  units?: StartingUnit[];
  color?: string;
}

/** Intro camera: where the view should open, in tile coordinates. */
export interface IntroCamera {
  focus: TileCoord;
}

/**
 * Captured entity ids and helpers a trigger-builder can use. Populated during
 * {@link MissionRuntime} setup, before triggers are built.
 */
export interface MissionContext {
  world: GameWorld;
  /** Player id of the human (always slot 0 in a mission). */
  localPlayerId: number;
  /** Entity ids captured per player during placement, keyed defId -> ids. */
  spawned: Map<number, Map<string, number[]>>;
}

export interface MissionDef {
  id: string;
  faction: FactionId;
  /** Ordinal within the faction campaign (1..3). */
  order: number;
  name: string;
  /** Multi-paragraph briefing text (original lore). */
  briefing: string[];
  seed: number;
  map: MapFileFormat;
  players: MissionPlayer[];
  objectives: Array<Omit<Objective, "status">>;
  intro: IntroCamera;
  /**
   * Build the trigger list after the world + starting forces exist, so triggers
   * can reference captured entity ids. Pure: returns data only.
   */
  buildTriggers(ctx: MissionContext): Trigger[];
}

export interface MissionResult {
  outcome: "won" | "lost";
  durationSec: number;
}

/** Listener fired exactly once when a mission ends. */
export type MissionOverListener = (result: MissionResult) => void;

export class MissionRuntime {
  readonly world: GameWorld;
  readonly sim: Sim;
  readonly map: TileMap;
  readonly state: MissionState;
  readonly ais: AiController[];
  readonly ctx: MissionContext;

  private readonly triggers: TriggerSystem;
  /** Players that began with a base (yard/MCV); only these can be "defeated". */
  private readonly basePlayers = new Set<number>();
  private finished = false;
  private revealFn: RevealFn = () => {};
  private readonly overListeners: MissionOverListener[] = [];

  constructor(private readonly def: MissionDef) {
    this.map = TileMap.fromFile(def.map);
    const players = buildPlayers(def);
    this.world = new GameWorld({ seed: def.seed, map: this.map, players });
    this.sim = createSim(this.world);
    this.state = new MissionState(def.objectives);

    this.ctx = {
      world: this.world,
      localPlayerId: 0,
      spawned: new Map(),
    };

    // Place each player's starting forces, capturing spawned ids by defId.
    for (let pid = 0; pid < def.players.length; pid++) {
      const mp = def.players[pid];
      const byDef = new Map<string, number[]>();
      this.ctx.spawned.set(pid, byDef);
      for (const b of mp.buildings ?? []) {
        const id = spawnMissionBuilding(this.world, pid, b.defId, b.at);
        if (id) push(byDef, b.defId, id);
      }
      for (const u of mp.units ?? []) {
        const id = spawnMissionUnit(this.world, pid, u.defId, u.at);
        if (id) push(byDef, u.defId, id);
      }
      // A player with a starting building or MCV has a base that can be lost.
      const hasBase =
        (mp.buildings?.length ?? 0) > 0 ||
        (mp.units ?? []).some((u) => u.defId === "base-crawler");
      if (hasBase) this.basePlayers.add(pid);
      grantCredits(this.world, pid, mp.startingCredits);
    }

    // AI controllers for AI players.
    this.ais = players
      .filter((p) => p.kind === "ai")
      .map((p) => createAi(p.id, def.players[p.id].difficulty ?? "normal"));

    // Triggers are built last so they can reference captured ids.
    this.triggers = new TriggerSystem(
      this.world,
      this.state,
      def.buildTriggers(this.ctx),
      (area, radius) => this.revealFn(area, radius),
    );
  }

  /** Supply a fog-reveal callback (the view layer wires this; tests may skip). */
  setRevealFn(fn: RevealFn): void {
    this.revealFn = fn;
  }

  onMissionOver(listener: MissionOverListener): void {
    this.overListeners.push(listener);
  }

  get localPlayerId(): number {
    return this.ctx.localPlayerId;
  }

  get outcome(): MissionState["outcome"] {
    return this.state.outcome;
  }

  get isOver(): boolean {
    return this.finished;
  }

  get elapsedMs(): number {
    return this.world.tick * FIXED_STEP_MS;
  }

  /** Intro camera focus in world (pixel) coordinates (MatchLike contract). */
  cameraFocus(): Vec2 {
    return this.map.tileToWorld(this.def.intro.focus);
  }

  /**
   * Advance one fixed tick: AI intent -> sim step -> trigger evaluation ->
   * outcome check. Fires `missionOver` exactly once when the state resolves.
   */
  step(): MissionState["outcome"] {
    if (this.finished) return this.state.outcome;

    for (const ai of this.ais) {
      const player = this.world.players[ai.playerId];
      if (!player || player.defeated) continue;
      for (const cmd of ai.think(this.world)) this.world.submit(cmd);
    }

    this.sim.step();
    this.markDefeats();
    this.triggers.evaluate();

    if (this.state.outcome !== "ongoing") {
      this.finished = true;
      const result: MissionResult = {
        outcome: this.state.outcome === "won" ? "won" : "lost",
        durationSec: this.elapsedMs / 1000,
      };
      for (const l of this.overListeners) l(result);
    }
    return this.state.outcome;
  }

  /** Test helper: how many times a named trigger has fired. */
  fireCountOf(triggerId: string): number {
    return this.triggers.fireCountOf(triggerId);
  }

  /**
   * Mark players who can no longer continue as `defeated` (no buildings and no
   * MCV), so `playerDefeated` conditions resolve. Unlike skirmish victory this
   * never declares a winner; the mission's own triggers decide win/lose.
   */
  private markDefeats(): void {
    for (const p of this.world.players) {
      if (p.kind === "neutral" || p.defeated) continue;
      if (!this.basePlayers.has(p.id)) continue;
      if (isDefeated(this.world, p.id)) p.defeated = true;
    }
  }
}

export function createMission(def: MissionDef): MissionRuntime {
  return new MissionRuntime(def);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildPlayers(def: MissionDef): Player[] {
  return def.players.map((mp, id) => ({
    id,
    kind: mp.kind,
    faction: mp.faction,
    credits: 0,
    power: { produced: 0, consumed: 0 },
    color: mp.color ?? FACTIONS[mp.faction].color,
    defeated: false,
    teamId: mp.teamId,
  }));
}

function push(map: Map<string, number[]>, key: string, value: number): void {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

/** Look up captured entity ids for a player + defId from a context. */
export function captured(ctx: MissionContext, playerId: number, defId: string): number[] {
  return ctx.spawned.get(playerId)?.get(defId) ?? [];
}

/** Convenience: first captured id for a player + defId, or 0. */
export function capturedOne(ctx: MissionContext, playerId: number, defId: string): number {
  return captured(ctx, playerId, defId)[0] ?? 0;
}
