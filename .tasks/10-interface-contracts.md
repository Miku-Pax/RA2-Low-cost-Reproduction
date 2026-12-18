# Interface Contracts (FROZEN)

These are the shared seams between subsystems. Every subagent codes **to** these
signatures. Changing a signature requires updating this file and every consumer.
The canonical TypeScript source of truth is `src/engine/types.ts`; this document
explains intent and lists the additional contracts each Batch-1 task must create.

## 1. World state (owner: 01-engine-core)

```ts
// src/game/sim/world.ts
interface World {
  tick: number;
  rng: Rng;                         // seeded, deterministic
  map: GameMap;                     // from map task
  players: Player[];                // index 0 = local human in skirmish
  ecs: Ecs;                         // entity store
  // queues for cross-system events (commands in, deaths out, etc.)
  readonly events: EventBus;
}
```

- The simulation MUST be deterministic given the same seed + same command
  stream. No `Math.random()` anywhere in `src/engine` or `src/game/sim`; use
  `world.rng`.

## 2. ECS (owner: 01-engine-core)

```ts
// src/engine/ecs/index.ts
type EntityId = number; // 0 = none
interface Ecs {
  create(): EntityId;
  destroy(id: EntityId): void;
  alive(id: EntityId): boolean;
  add<T extends keyof Components>(id: EntityId, comp: T, data: Components[T]): void;
  get<T extends keyof Components>(id: EntityId, comp: T): Components[T] | undefined;
  has(id: EntityId, comp: keyof Components): boolean;
  remove(id: EntityId, comp: keyof Components): void;
  // iterate entities having all listed components
  query<T extends (keyof Components)[]>(...comps: T): EntityId[];
}
```

Component map (extend additively; name components here before using them):

```ts
interface Components {
  transform: { pos: Vec2; facing: number };        // facing in 0..7 (8 dirs)
  mobility:  { speed: number; domain: "land" | "water"; path?: Vec2[] };
  owner:     { playerId: number };
  health:    { hp: number; max: number; armor: ArmorKind };
  unitKind:  { defId: string };                     // key into data tables
  buildingKind: { defId: string };
  weapon:    { defId: string; cooldownMs: number; targetId?: EntityId };
  harvester: { carrying: number; capacity: number; state: HarvState };
  production:{ queue: ProductionItem[]; progressMs: number };
  selectable:{ selected: boolean; radius: number };
  vision:    { range: number };
  footprint: { w: number; h: number };              // in tiles, for buildings
}
```

## 3. Map (owner: 03-map-and-fog)

```ts
// src/engine/map/index.ts
interface GameMap {
  width: number;  height: number;   // in tiles
  terrainAt(tx: number, ty: number): TerrainKind;
  passable(tx: number, ty: number, domain: "land" | "water"): boolean;
  // ore/gem resource amount remaining in a tile; 0 if none
  resourceAt(tx: number, ty: number): number;
  harvest(tx: number, ty: number, amount: number): number; // returns taken
  worldToTile(p: Vec2): TileCoord;
  tileToWorld(c: TileCoord): Vec2; // center of tile
}
interface Fog {
  reveal(playerId: number, tx: number, ty: number, radiusTiles: number): void;
  visible(playerId: number, tx: number, ty: number): boolean;
  explored(playerId: number, tx: number, ty: number): boolean;
  clearFrame(): void; // called each tick before re-revealing
}
```

## 4. Pathfinding (owner: 04-pathfinding)

```ts
// src/engine/pathfinding/index.ts
interface Pathfinder {
  // single-unit A* in tile space; returns world-space waypoints or null
  find(from: TileCoord, to: TileCoord, domain: "land" | "water"): Vec2[] | null;
  // flow field toward a goal for group movement (optimization for selections)
  flowField(goal: TileCoord, domain: "land" | "water"): FlowField;
}
interface FlowField { dirAt(tx: number, ty: number): Vec2; }
// Local avoidance is applied in the movement system each tick (boids-lite):
//   steer = pathDir + separation(neighbors) + obstacleAvoid
```

## 5. Data tables (owner: 02-content-design; schema FROZEN here)

```ts
// src/game/data/schema.ts
type ArmorKind = "none" | "infantry" | "light" | "heavy" | "building";
type DamageKind = "small" | "ap" | "he" | "sniper" | "fire" | "radiation";

interface UnitDef {
  id: string; faction: FactionId | "neutral"; name: string; // original name
  role: "harvester" | "infantry" | "vehicle" | "aircraft" | "ship" | "mcv";
  domain: "land" | "water" | "air";
  cost: number; buildTimeMs: number; hp: number; armor: ArmorKind;
  speed: number; vision: number; sprite: string;        // atlas key
  weapon?: WeaponDef; prereq: string[];                 // building defIds
  power?: number;  // negative = consumes; used only for buildings normally
  special?: string[]; // ability tags (e.g. "self-defense", "amphibious")
}
interface BuildingDef {
  id: string; faction: FactionId | "neutral"; name: string;
  category: "power" | "refinery" | "barracks" | "factory" | "tech"
          | "defense" | "wall" | "yard" | "radar" | "super";
  cost: number; buildTimeMs: number; hp: number; armor: ArmorKind;
  power: number;             // +produce / -consume
  footprint: { w: number; h: number };
  prereq: string[]; produces?: ("infantry" | "vehicle" | "aircraft" | "ship")[];
  weapon?: WeaponDef; vision: number; sprite: string;
}
interface WeaponDef {
  damage: number; damageKind: DamageKind; rangeTiles: number;
  cooldownMs: number; projectile: "hitscan" | "bullet" | "shell" | "missile" | "beam";
  splashTiles?: number;
}
// Damage multiplier table: damageMultiplier[DamageKind][ArmorKind] -> number
```

## 6. Commands (owner: 07-input-selection; consumed by sim)

All player/AI intent enters the sim as commands (keeps sim deterministic):

```ts
// src/game/sim/commands.ts
type Command =
  | { t: "move"; units: EntityId[]; to: Vec2; formation: boolean }
  | { t: "attack"; units: EntityId[]; target: EntityId }
  | { t: "attackMove"; units: EntityId[]; to: Vec2 }
  | { t: "stop"; units: EntityId[] }
  | { t: "setRally"; building: EntityId; to: Vec2 }
  | { t: "queueProduction"; building: EntityId; defId: string }
  | { t: "cancelProduction"; building: EntityId; index: number }
  | { t: "placeBuilding"; playerId: number; defId: string; at: TileCoord }
  | { t: "placeReadyBuilding"; playerId: number; building: EntityId; defId: string; at: TileCoord }
  | { t: "deploy"; unit: EntityId }      // MCV -> yard, etc.
  | { t: "pause"; paused: boolean }
  // UX-optimization intents (added additively in Batch 4 / FEAT-008):
  | { t: "setStance"; units: EntityId[]; stance: "aggressive" | "guard" | "holdFire" }
  | { t: "sellBuilding"; building: EntityId }
  | { t: "toggleRepair"; entities: EntityId[] };
```

The sim exposes `world.submit(cmd: Command)`; it applies commands at the start
of the next tick. The renderer/HUD and AI both produce `Command`s only.

> Extension note (FEAT-008): the `setStance`, `sellBuilding` and `toggleRepair`
> variants were added additively for the UX-optimization set (stances, sell for
> partial refund, one-click repair toggle). Existing variants are unchanged, so
> prior consumers are unaffected. Any new consumer must handle the full union.
>
> Extension note (building-construction rework): `placeReadyBuilding` was added
> additively to complete the RA-style flow. The human HUD queues a building as
> `queueProduction` on the Construction Yard (the sim routes a building `defId`
> to the serial yard build queue, drip-charging over `buildTimeMs`); when the
> item reaches the Ready state the player places it with `placeReadyBuilding`,
> which lands the structure WITHOUT charging again (the cost was paid during the
> drip) and frees the queue slot. `placeBuilding` is unchanged and still used by
> the AI (and MCV-deploy founds a yard directly): it charges the full cost and
> places instantly. Existing variants are unaffected.

## 7. Rendering (owner: 08-render-camera-hud)

```ts
// src/engine/render/index.ts
interface Camera { pos: Vec2; zoom: number; screenToWorld(p: Vec2): Vec2;
                   worldToScreen(p: Vec2): Vec2; }
interface Renderer {
  draw(world: World, cam: Camera, alpha: number): void; // alpha = interpolation
}
// HUD/minimap draw read-only from world; never mutate sim in render.
```

## 8. AI (owner: 09-ai-opponent)

```ts
// src/game/ai/index.ts
interface AiController {
  playerId: number; difficulty: "easy" | "normal" | "hard";
  // called at a throttled cadence (e.g. every 500ms sim time); emits commands
  think(world: World): Command[];
}
```

## 9. Save/load (owner: 01-engine-core)

```ts
interface SaveGame { version: number; seed: number; tick: number; blob: string; }
// serialize ECS + players + map resource deltas; deterministic replay-friendly.
```

## Golden rules

1. Render never mutates sim state. Sim never touches the DOM/canvas.
2. All randomness via `world.rng`. All intent via `Command`.
3. Data (balance values) lives in `src/game/data`, never hard-coded in systems.
4. Art/audio keys are strings resolved via the asset registry; systems never
   import image files directly.
