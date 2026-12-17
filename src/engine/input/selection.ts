import { TILE_SIZE, type EntityId, type Vec2 } from "../types";
import type { World } from "../../game/sim/world";

/**
 * Selection: the set of currently selected entities plus the pure geometry used
 * to pick entities from a point or a drag-box. The sim's `selectable.selected`
 * flag is the single source of truth the renderer reads; this module keeps an
 * `EntityId` set in sync with it.
 *
 * Picking rules (`.tasks/07-input-selection.md`):
 *   - box select picks exactly the owned, selectable entities whose position
 *     falls inside the world-space rectangle;
 *   - a single click picks the nearest owned selectable within its radius;
 *   - double-click selects every on-screen unit of the same kind (same defId);
 *   - shift adds to / subtracts from the current selection.
 *
 * All picking functions are pure (read-only on the world) so they unit-test
 * without a DOM. Mutating the sim's `selected` flags is confined to
 * {@link Selection.apply}, which still only touches the render-facing component.
 */

/** An axis-aligned rectangle in world space. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Normalise two drag corners into a rect with x0<=x1, y0<=y1. */
export function rectFromCorners(a: Vec2, b: Vec2): Rect {
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}

export function rectContains(r: Rect, p: Vec2): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

/** A drag that stays within this many world pixels counts as a click, not a box. */
export const CLICK_SLOP = 4;

/**
 * Entities owned by `playerId`, selectable, whose centre lies inside `rect`.
 * Combat units are preferred: if any non-building units fall in the box, only
 * those are returned (classic behaviour: box-dragging over a base picks the
 * army, not the structures). Buildings are only returned when nothing else is
 * in the box. Result is ascending by id for determinism.
 */
export function pickInRect(world: World, playerId: number, rect: Rect): EntityId[] {
  const units: EntityId[] = [];
  const buildings: EntityId[] = [];
  for (const id of world.ecs.query("transform", "selectable", "owner")) {
    if (world.ecs.get(id, "owner")!.playerId !== playerId) continue;
    const tf = world.ecs.get(id, "transform")!;
    if (!rectContains(rect, tf.pos)) continue;
    if (world.ecs.has(id, "buildingKind")) buildings.push(id);
    else units.push(id);
  }
  const chosen = units.length > 0 ? units : buildings;
  return chosen.sort((a, b) => a - b);
}

/**
 * Single entity under a world point, if any selectable one is within its
 * selection radius. Prefers units over buildings and the nearest centre on a
 * tie. Ownership is not required here (clicking an enemy still "picks" it so the
 * command layer can decide), but callers usually filter to owned units.
 */
export function pickAt(world: World, p: Vec2): EntityId {
  let best: EntityId = 0;
  let bestDist = Infinity;
  let bestIsUnit = false;
  for (const id of world.ecs.query("transform", "selectable")) {
    const tf = world.ecs.get(id, "transform")!;
    const sel = world.ecs.get(id, "selectable")!;
    const dx = p.x - tf.pos.x;
    const dy = p.y - tf.pos.y;
    const d2 = dx * dx + dy * dy;
    const radius = Math.max(sel.radius, TILE_SIZE * 0.4);
    if (d2 > radius * radius) continue;
    const isUnit = !world.ecs.has(id, "buildingKind");
    // Prefer a unit over a building; otherwise prefer the nearer centre.
    if ((isUnit && !bestIsUnit) || d2 < bestDist || (isUnit === bestIsUnit && d2 === bestDist && id < best)) {
      if (!bestIsUnit || isUnit) {
        best = id;
        bestDist = d2;
        bestIsUnit = isUnit;
      }
    }
  }
  return best;
}

/**
 * All owned, selectable units of the same kind as `like` whose position falls
 * inside the world-space viewport rect. Used by double-click "select all of
 * type on screen". Only units are matched (buildings are selected singly).
 */
export function pickSameKindOnScreen(
  world: World,
  playerId: number,
  like: EntityId,
  viewport: Rect,
): EntityId[] {
  const uk = world.ecs.get(like, "unitKind");
  if (!uk) return [like];
  const out: EntityId[] = [];
  for (const id of world.ecs.query("transform", "selectable", "owner", "unitKind")) {
    if (world.ecs.get(id, "owner")!.playerId !== playerId) continue;
    if (world.ecs.get(id, "unitKind")!.defId !== uk.defId) continue;
    const tf = world.ecs.get(id, "transform")!;
    if (!rectContains(viewport, tf.pos)) continue;
    out.push(id);
  }
  return out.sort((a, b) => a - b);
}

/** How a new pick combines with the existing selection. */
export type SelectMode = "replace" | "add" | "subtract";

/** Mutable selection set kept in sync with `selectable.selected` flags. */
export class Selection {
  private readonly ids = new Set<EntityId>();

  constructor(private readonly world: World) {}

  get size(): number {
    return this.ids.size;
  }

  toArray(): EntityId[] {
    return [...this.ids].sort((a, b) => a - b);
  }

  has(id: EntityId): boolean {
    return this.ids.has(id);
  }

  /** Replace the entire selection with `ids`. */
  set(ids: Iterable<EntityId>): void {
    this.clear();
    for (const id of ids) this.addOne(id);
  }

  /** Apply a pick result under the given combine mode. */
  apply(ids: EntityId[], mode: SelectMode): void {
    if (mode === "replace") {
      this.set(ids);
      return;
    }
    for (const id of ids) {
      if (mode === "add") this.addOne(id);
      else this.removeOne(id);
    }
  }

  private addOne(id: EntityId): void {
    if (!this.world.ecs.alive(id)) return;
    const sel = this.world.ecs.get(id, "selectable");
    if (!sel) return;
    sel.selected = true;
    this.ids.add(id);
  }

  private removeOne(id: EntityId): void {
    const sel = this.world.ecs.get(id, "selectable");
    if (sel) sel.selected = false;
    this.ids.delete(id);
  }

  /** Clear the selection, resetting the render flags. */
  clear(): void {
    for (const id of this.ids) {
      const sel = this.world.ecs.get(id, "selectable");
      if (sel) sel.selected = false;
    }
    this.ids.clear();
  }

  /** Drop any dead entities (call after a sim tick). */
  prune(): void {
    for (const id of [...this.ids]) {
      if (!this.world.ecs.alive(id)) this.ids.delete(id);
    }
  }
}
