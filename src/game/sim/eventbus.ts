import type { EntityId, TileCoord } from "../../engine/types";

/**
 * Tiny typed publish/subscribe bus for intra-sim events. Systems emit events
 * (entity died, building placed, credits changed, ...) and other systems or the
 * renderer subscribe. Deterministic: listeners fire synchronously in
 * subscription order when an event is emitted.
 *
 * The bus carries no DOM/render concerns; it is pure data passing inside the
 * simulation.
 */

export interface SimEvents {
  entityDied: { id: EntityId; killer?: EntityId };
  entitySpawned: { id: EntityId };
  buildingPlaced: { id: EntityId; playerId: number; at: TileCoord };
  creditsChanged: { playerId: number; credits: number; delta: number };
  productionComplete: { building: EntityId; defId: string; unit: EntityId };
  /**
   * A human building finished its drip-charge and is now PARKED at the head of
   * the yard queue in the "Ready" state (classic RA manual placement): it does
   * NOT auto-land. The view lights up the READY affordance and lets the player
   * pick a tile; placement happens via the `placeReadyBuilding` command. Emitted
   * once, on the drip -> Ready transition.
   */
  buildingReady: { building: EntityId; playerId: number; defId: string };
  /**
   * A finished building was auto-placed near the player's base. Retained for the
   * view layer and legacy listeners; no longer emitted by the human construction
   * queue (which now parks Ready and waits for a `placeReadyBuilding` command).
   * `at` is the footprint origin tile.
   */
  buildingAutoPlaced: { id: EntityId; playerId: number; defId: string; at: TileCoord };
  /**
   * A finished building could NOT be auto-placed because no legal tile exists
   * near the base. Retained for legacy listeners; the human construction queue
   * no longer auto-places, so this is no longer emitted by it.
   */
  buildPlacementBlocked: { building: EntityId; playerId: number; defId: string };
  resourceDepleted: { at: TileCoord };
  /** A weapon fired a shot (combat). `kind` is the projectile/weapon class. */
  weaponFired: { attacker: EntityId; kind: string };
  /** A projectile struck (combat/projectiles). */
  projectileImpact: { target: EntityId; attacker: EntityId; kind: string };
  /** A player entered a power brownout (economy). */
  lowPower: { playerId: number };
  /** A player tried to spend credits it did not have (production/economy). */
  insufficientFunds: { playerId: number };
  /** An owned entity took damage from an enemy (combat/damage). */
  underAttack: { playerId: number; victim: EntityId };
}

export type SimEventName = keyof SimEvents;
export type Listener<T extends SimEventName> = (payload: SimEvents[T]) => void;

export interface EventBus {
  on<T extends SimEventName>(event: T, listener: Listener<T>): () => void;
  off<T extends SimEventName>(event: T, listener: Listener<T>): void;
  emit<T extends SimEventName>(event: T, payload: SimEvents[T]): void;
  clear(): void;
}

export class TypedEventBus implements EventBus {
  private readonly listeners = new Map<SimEventName, Set<Listener<SimEventName>>>();

  on<T extends SimEventName>(event: T, listener: Listener<T>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<SimEventName>);
    return () => this.off(event, listener);
  }

  off<T extends SimEventName>(event: T, listener: Listener<T>): void {
    this.listeners.get(event)?.delete(listener as Listener<SimEventName>);
  }

  emit<T extends SimEventName>(event: T, payload: SimEvents[T]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // Snapshot so listeners may unsubscribe during dispatch without skipping.
    for (const listener of [...set]) {
      (listener as Listener<T>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export function createEventBus(): TypedEventBus {
  return new TypedEventBus();
}
