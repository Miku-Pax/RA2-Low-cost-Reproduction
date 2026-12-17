import type { EntityId } from "../types";
import type { World } from "../../game/sim/world";

/**
 * Control groups: Ctrl+1..9 assign the current selection to a numbered group,
 * 1..9 recall it, and a double-tap of a recall key centres the camera on the
 * group (the camera move is handled by the caller via {@link lastCentered}).
 *
 * Groups store entity ids and self-prune dead units on recall so a destroyed
 * unit never resurfaces. Round-trip: assign(ids) then recall() yields the same
 * live ids in ascending order.
 */

/** Valid control-group slot numbers. */
export const GROUP_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type GroupSlot = (typeof GROUP_SLOTS)[number];

/** Milliseconds within which a second recall tap counts as a double-tap. */
export const DOUBLE_TAP_MS = 300;

export function isGroupSlot(n: number): n is GroupSlot {
  return Number.isInteger(n) && n >= 1 && n <= 9;
}

export class ControlGroups {
  private readonly groups = new Map<GroupSlot, Set<EntityId>>();
  private lastRecall: { slot: GroupSlot; atMs: number } | null = null;

  constructor(private readonly world: World) {}

  /** Assign a set of entity ids to a slot, replacing any prior contents. */
  assign(slot: GroupSlot, ids: Iterable<EntityId>): void {
    const set = new Set<EntityId>();
    for (const id of ids) {
      if (this.world.ecs.alive(id)) set.add(id);
    }
    this.groups.set(slot, set);
  }

  /** Add entity ids to a slot without clearing it (Shift+Ctrl+n style). */
  append(slot: GroupSlot, ids: Iterable<EntityId>): void {
    const set = this.groups.get(slot) ?? new Set<EntityId>();
    for (const id of ids) {
      if (this.world.ecs.alive(id)) set.add(id);
    }
    this.groups.set(slot, set);
  }

  /**
   * Recall a slot: prune dead members and return the survivors (ascending). A
   * recall also records the tap so {@link wasDoubleTap} can report a double-tap
   * centre request.
   */
  recall(slot: GroupSlot, nowMs: number): EntityId[] {
    this.pruneSlot(slot);
    const set = this.groups.get(slot);
    const ids = set ? [...set].sort((a, b) => a - b) : [];
    this.lastRecall = { slot, atMs: nowMs };
    return ids;
  }

  /**
   * True if `slot` was recalled again within {@link DOUBLE_TAP_MS} of the prior
   * recall of the same slot (caller then centres the camera on the group).
   */
  wasDoubleTap(slot: GroupSlot, nowMs: number): boolean {
    const prev = this.lastRecall;
    return !!prev && prev.slot === slot && nowMs - prev.atMs <= DOUBLE_TAP_MS && nowMs !== prev.atMs;
  }

  /** Current live membership of a slot (ascending), pruning the dead. */
  members(slot: GroupSlot): EntityId[] {
    this.pruneSlot(slot);
    const set = this.groups.get(slot);
    return set ? [...set].sort((a, b) => a - b) : [];
  }

  /** Remove an entity from every slot (e.g. on death). */
  removeEntity(id: EntityId): void {
    for (const set of this.groups.values()) set.delete(id);
  }

  /** Prune dead entities from all slots. */
  pruneAll(): void {
    for (const slot of this.groups.keys()) this.pruneSlot(slot);
  }

  private pruneSlot(slot: GroupSlot): void {
    const set = this.groups.get(slot);
    if (!set) return;
    for (const id of [...set]) {
      if (!this.world.ecs.alive(id)) set.delete(id);
    }
  }
}
