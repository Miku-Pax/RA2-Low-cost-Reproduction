import type { EntityId, Vec2 } from "../types";

/**
 * Entity-Component-System store.
 *
 * Conforms to the `Ecs` contract in `10-interface-contracts.md`. Components are
 * held in per-component maps keyed by `EntityId`, which keeps `add/get/has/
 * remove` O(1) and `query` linear in the smallest component set. Entity ids are
 * monotonically increasing; 0 is reserved for "no entity".
 */

/** Armor classification; full damage table lives in the data layer. */
export type ArmorKind = "none" | "infantry" | "light" | "heavy" | "building";

/** Harvester state machine. */
export type HarvState = "idle" | "seeking" | "harvesting" | "returning" | "unloading";

/** One entry in a building's production queue. */
export interface ProductionItem {
  defId: string;
  spentMs: number;
  /**
   * Building-only: set true once the item has finished its build-time drip and
   * is waiting for the player to place it on the map (classic RA "Ready"
   * state). A ready item stays at the head of the queue and blocks the rest of
   * the queue until it is placed (buildings build serially). Units never set
   * this flag; they spawn immediately on completion.
   *
   * With auto-placement (buildings now land automatically near the base on
   * completion), `ready` is only ever left set when auto-placement FAILED for
   * lack of space: the item parks Ready and retries each tick until a tile
   * frees up. On a successful landing the item leaves the queue immediately and
   * never sits Ready.
   */
  ready?: boolean;
  /**
   * Building-only: set once a "no space to place" notification has been emitted
   * for a parked (Ready-but-unplaced) building, so the view is alerted exactly
   * once rather than every tick while the base stays full.
   */
  blockedNotified?: boolean;
}

/**
 * Component map. Extend additively; name a component here before using it.
 * Keys match the frozen contract in `10-interface-contracts.md`.
 */
export interface Components {
  transform: { pos: Vec2; facing: number };
  mobility: { speed: number; domain: "land" | "water"; path?: Vec2[] };
  owner: { playerId: number };
  health: { hp: number; max: number; armor: ArmorKind };
  unitKind: { defId: string };
  buildingKind: { defId: string };
  weapon: { defId: string; cooldownMs: number; targetId?: EntityId };
  harvester: { carrying: number; capacity: number; state: HarvState };
  production: { queue: ProductionItem[]; progressMs: number };
  selectable: { selected: boolean; radius: number };
  vision: { range: number };
  footprint: { w: number; h: number };
}

export type ComponentName = keyof Components;

export interface Ecs {
  create(): EntityId;
  destroy(id: EntityId): void;
  alive(id: EntityId): boolean;
  add<T extends ComponentName>(id: EntityId, comp: T, data: Components[T]): void;
  get<T extends ComponentName>(id: EntityId, comp: T): Components[T] | undefined;
  has(id: EntityId, comp: ComponentName): boolean;
  remove(id: EntityId, comp: ComponentName): void;
  query<T extends ComponentName[]>(...comps: T): EntityId[];
}

/** Serializable snapshot of the entire store, used by save/load. */
export interface EcsSnapshot {
  nextId: number;
  entities: EntityId[];
  components: { [K in ComponentName]?: Array<[EntityId, Components[K]]> };
}

type StoreMaps = { [K in ComponentName]: Map<EntityId, Components[K]> };

export class EntityStore implements Ecs {
  private nextId: EntityId = 1;
  private readonly entities = new Set<EntityId>();
  private readonly stores: StoreMaps;

  constructor() {
    this.stores = {
      transform: new Map(),
      mobility: new Map(),
      owner: new Map(),
      health: new Map(),
      unitKind: new Map(),
      buildingKind: new Map(),
      weapon: new Map(),
      harvester: new Map(),
      production: new Map(),
      selectable: new Map(),
      vision: new Map(),
      footprint: new Map(),
    };
  }

  private allStores(): Array<Map<EntityId, unknown>> {
    return Object.values(this.stores) as Array<Map<EntityId, unknown>>;
  }

  create(): EntityId {
    const id = this.nextId++;
    this.entities.add(id);
    return id;
  }

  destroy(id: EntityId): void {
    if (!this.entities.delete(id)) return;
    for (const store of this.allStores()) store.delete(id);
  }

  alive(id: EntityId): boolean {
    return this.entities.has(id);
  }

  add<T extends ComponentName>(id: EntityId, comp: T, data: Components[T]): void {
    if (!this.entities.has(id)) return;
    (this.stores[comp] as Map<EntityId, Components[T]>).set(id, data);
  }

  get<T extends ComponentName>(id: EntityId, comp: T): Components[T] | undefined {
    return (this.stores[comp] as Map<EntityId, Components[T]>).get(id);
  }

  has(id: EntityId, comp: ComponentName): boolean {
    return this.stores[comp].has(id);
  }

  remove(id: EntityId, comp: ComponentName): void {
    this.stores[comp].delete(id);
  }

  query<T extends ComponentName[]>(...comps: T): EntityId[] {
    if (comps.length === 0) {
      // Return a stable, ascending list of all live entities.
      return [...this.entities].sort((a, b) => a - b);
    }
    // Iterate the smallest component store for efficiency, then filter.
    let smallest = comps[0];
    for (const c of comps) {
      if (this.stores[c].size < this.stores[smallest].size) smallest = c;
    }
    const result: EntityId[] = [];
    for (const id of this.stores[smallest].keys()) {
      if (!this.entities.has(id)) continue;
      let all = true;
      for (const c of comps) {
        if (!this.stores[c].has(id)) {
          all = false;
          break;
        }
      }
      if (all) result.push(id);
    }
    // Deterministic ascending order independent of insertion order.
    return result.sort((a, b) => a - b);
  }

  /** Capture a deep snapshot for serialization. */
  snapshot(): EcsSnapshot {
    const components: EcsSnapshot["components"] = {};
    for (const key of Object.keys(this.stores) as ComponentName[]) {
      const entries: Array<[EntityId, unknown]> = [];
      for (const [id, data] of this.stores[key]) {
        entries.push([id, structuredClone(data)]);
      }
      if (entries.length > 0) {
        (components as Record<string, unknown>)[key] = entries;
      }
    }
    return {
      nextId: this.nextId,
      entities: [...this.entities].sort((a, b) => a - b),
      components,
    };
  }

  /** Replace this store's contents from a snapshot. */
  restore(snap: EcsSnapshot): void {
    this.entities.clear();
    for (const store of this.allStores()) store.clear();
    this.nextId = snap.nextId;
    for (const id of snap.entities) this.entities.add(id);
    for (const key of Object.keys(snap.components) as ComponentName[]) {
      const entries = snap.components[key];
      if (!entries) continue;
      const store = this.stores[key] as Map<EntityId, unknown>;
      for (const [id, data] of entries) {
        store.set(id, structuredClone(data));
      }
    }
  }

  static fromSnapshot(snap: EcsSnapshot): EntityStore {
    const store = new EntityStore();
    store.restore(snap);
    return store;
  }
}

export function createEcs(): EntityStore {
  return new EntityStore();
}
