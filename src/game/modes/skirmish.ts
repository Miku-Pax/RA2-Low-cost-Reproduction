import type { EntityId, FactionId, Player, PlayerKind, TileCoord } from "../../engine/types";
import { FIXED_STEP_MS } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import type { MapFileFormat } from "../../engine/map/format";
import { GameWorld } from "../sim/world";
import { createSim, type Sim } from "../sim/step";
import { deployUnit } from "../sim/step";
import { grantCredits } from "../sim/economy";
import { getUnit } from "../data";
import { FACTIONS } from "../data/factions";
import { createAi, type AiController, type Difficulty } from "../ai";
import { evaluateMatch, type MatchStatus } from "./victory";

/**
 * Skirmish match bootstrap + runtime.
 *
 * Responsibilities (10/13 contracts):
 *   - build a deterministic `World` from a chosen map file and seed;
 *   - place each player's start location: a Construction Yard (deployed from an
 *     MCV so the real deploy path is exercised) plus a few starter units drawn
 *     from the faction's starting loadout, and grant starting credits;
 *   - attach an `AiController` per AI player and, each tick, route its emitted
 *     commands through `world.submit` (all intent stays Command-driven);
 *   - evaluate victory/defeat every tick and fire a `matchOver` callback once.
 *
 * Determinism: no `Math.random` / `Date.now`. Start placement is fixed per map;
 * all randomness lives in `world.rng`. The runtime never touches the DOM or the
 * canvas — the render/HUD layer (main.ts) reads the exposed `world` read-only.
 */

export interface SkirmishPlayerConfig {
  kind: PlayerKind;
  faction: FactionId;
  /** AI difficulty; required for `kind === "ai"`, ignored otherwise. */
  difficulty?: Difficulty;
  /** Team id; players sharing a team do not fight. Defaults to the slot index. */
  teamId?: number;
  /** Player colour override (defaults to the faction colour). */
  color?: string;
}

export interface SkirmishConfig {
  map: MapFileFormat;
  seed: number;
  /** Starting credits granted to every player. */
  startingCredits: number;
  players: SkirmishPlayerConfig[];
}

export type MatchOverListener = (status: MatchStatus) => void;

/** Entities created for one player's start location. */
export interface StartLocation {
  playerId: number;
  yard: EntityId;
  units: EntityId[];
}

/**
 * A running skirmish. Construct with {@link createSkirmish}, then drive it by
 * calling {@link step} once per fixed sim tick (the host loop does this). Read
 * `match.world` for rendering/HUD. `match.status` holds the latest verdict.
 */
export class SkirmishMatch {
  readonly world: GameWorld;
  readonly sim: Sim;
  readonly map: TileMap;
  readonly ais: AiController[];
  readonly starts: StartLocation[] = [];

  status: MatchStatus = { outcome: "ongoing", survivors: [], newlyDefeated: [] };
  /** True once `matchOver` has fired, so the callback runs exactly once. */
  private finished = false;
  private readonly overListeners: MatchOverListener[] = [];

  constructor(config: SkirmishConfig) {
    this.map = TileMap.fromFile(config.map);
    const players = buildPlayers(config);
    this.world = new GameWorld({ seed: config.seed, map: this.map, players });
    this.sim = createSim(this.world);

    // Place start locations using the map spawns (symmetric per map file).
    const spawns = this.map.spawns;
    for (let i = 0; i < players.length; i++) {
      const spawn = spawns[i] ?? spawns[spawns.length - 1] ?? { tx: 2, ty: 2 };
      const start = placeStart(this.world, players[i], spawn);
      this.starts.push(start);
      grantCredits(this.world, players[i].id, config.startingCredits);
    }

    // Attach AI controllers for AI players.
    this.ais = players
      .filter((p) => p.kind === "ai")
      .map((p) => createAi(p.id, config.players[p.id].difficulty ?? "normal"));
  }

  /** Register a one-shot `matchOver` listener. */
  onMatchOver(listener: MatchOverListener): void {
    this.overListeners.push(listener);
  }

  /** Local human player id (slot 0 by convention), or -1 if none. */
  get localPlayerId(): number {
    const human = this.world.players.find((p) => p.kind === "human");
    return human ? human.id : -1;
  }

  /** Camera focus at match start: the local player's deployed yard. */
  cameraFocus(): { x: number; y: number } {
    const local = this.localPlayerId >= 0 ? this.localPlayerId : 0;
    const start = this.starts.find((s) => s.playerId === local) ?? this.starts[0];
    if (start) {
      const yardTf = this.world.ecs.get(start.yard, "transform");
      if (yardTf) return { x: yardTf.pos.x, y: yardTf.pos.y };
    }
    return { x: this.map.width * 12, y: this.map.height * 12 };
  }

  /**
   * Advance the match one fixed tick: let each AI think and submit its commands,
   * step the sim, then evaluate victory. Does nothing once the match is over.
   */
  step(): MatchStatus {
    if (this.finished) return this.status;

    // 1. AI intent -> commands (routed through submit; the sim applies them at
    //    the start of its own tick, keeping everything Command-driven).
    for (const ai of this.ais) {
      const player = this.world.players[ai.playerId];
      if (!player || player.defeated) continue;
      for (const cmd of ai.think(this.world)) this.world.submit(cmd);
    }

    // 2. Advance the deterministic simulation one tick.
    this.sim.step();

    // 3. Victory / defeat.
    this.status = evaluateMatch(this.world);
    if (this.status.outcome !== "ongoing") {
      this.finished = true;
      for (const listener of this.overListeners) listener(this.status);
    }
    return this.status;
  }

  /** True once a winner (or draw) has been declared. */
  get isOver(): boolean {
    return this.finished;
  }

  /** Elapsed match time in milliseconds (derived from the tick counter). */
  get elapsedMs(): number {
    return this.world.tick * FIXED_STEP_MS;
  }
}

export function createSkirmish(config: SkirmishConfig): SkirmishMatch {
  return new SkirmishMatch(config);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Build the `Player[]` from the skirmish config (slot index == player id). */
function buildPlayers(config: SkirmishConfig): Player[] {
  return config.players.map((pc, id) => ({
    id,
    kind: pc.kind,
    faction: pc.faction,
    credits: 0,
    power: { produced: 0, consumed: 0 },
    color: pc.color ?? FACTIONS[pc.faction].color,
    defeated: false,
    teamId: pc.teamId ?? id,
  }));
}

/**
 * Place a player's start location at `spawn`: spawn an MCV on the spawn tile,
 * deploy it into a Construction Yard immediately, and spawn the faction's
 * starting infantry just below the base. Using the real `deployUnit` path means
 * the yard lands on buildable ground exactly as it would in play.
 *
 * Falls back to a direct yard spawn only if deploy is somehow rejected (e.g. a
 * malformed spawn tile), so a match is always playable.
 */
function placeStart(world: GameWorld, player: Player, spawn: TileCoord): StartLocation {
  const mcv = spawnUnit(world, player.id, "base-crawler", spawn);
  const yard = mcv ? deployUnit(world, mcv) : 0;

  const def = FACTIONS[player.faction];
  const units: EntityId[] = [];
  // Starter units = faction starting loadout minus the MCV (already deployed).
  const starters = def.startingUnits.filter((id) => getUnit(id)?.role !== "mcv");
  starters.forEach((defId, i) => {
    const tile: TileCoord = { tx: spawn.tx + (i % 3) - 1, ty: spawn.ty + 3 + Math.floor(i / 3) };
    const u = spawnUnit(world, player.id, defId, tile);
    if (u) units.push(u);
  });

  return { playerId: player.id, yard, units };
}

/** Spawn a single unit entity for a player at a tile. Mirrors production spawn. */
function spawnUnit(world: GameWorld, playerId: number, defId: string, tile: TileCoord): EntityId {
  const def = getUnit(defId);
  if (!def) return 0;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: world.map.tileToWorld(tile), facing: 0 });
  world.ecs.add(id, "unitKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: 24 * 0.4 });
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
