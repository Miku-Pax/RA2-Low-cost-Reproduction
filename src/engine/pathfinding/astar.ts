import type { TileCoord, Vec2 } from "../types";
import { tileToWorld } from "../math/grid";

/**
 * Tile-space A* with 8-neighbour movement.
 *
 * - Diagonal moves cost sqrt(2) vs 1 for orthogonal (octile distance heuristic).
 * - No corner-cutting: a diagonal step is only allowed when BOTH shared
 *   orthogonal neighbours are passable, so units never slip between two
 *   diagonally-touching blocked tiles.
 * - Deterministic: open-set ties are broken by a stable (f, then insertion
 *   order) rule, never by RNG.
 *
 * Decoupled from the world: takes a `passable(tx, ty)` predicate rather than a
 * concrete map so it can be unit-tested with a stub and reused for any domain.
 */

export type PassableFn = (tx: number, ty: number) => boolean;

const SQRT2 = Math.SQRT2;

interface Node {
  tx: number;
  ty: number;
  g: number;
  f: number;
  seq: number; // insertion order, for stable tie-breaking
  parent: Node | null;
}

/** Octile distance heuristic (admissible for 8-way movement). */
function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return (dx + dy) + (SQRT2 - 2) * Math.min(dx, dy);
}

/**
 * Minimal binary heap ordered by f, breaking ties by insertion sequence so the
 * result is fully deterministic.
 */
class MinHeap {
  private readonly items: Node[] = [];

  get size(): number {
    return this.items.length;
  }

  private less(a: Node, b: Node): boolean {
    if (a.f !== b.f) return a.f < b.f;
    return a.seq < b.seq;
  }

  push(node: Node): void {
    const items = this.items;
    items.push(node);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.less(items[i], items[parent])) {
        [items[i], items[parent]] = [items[parent], items[i]];
        i = parent;
      } else break;
    }
  }

  pop(): Node | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        let smallest = i;
        if (l < items.length && this.less(items[l], items[smallest])) smallest = l;
        if (r < items.length && this.less(items[r], items[smallest])) smallest = r;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

// Neighbour offsets ordered deterministically: orthogonals first, then diagonals.
const STEPS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

function key(tx: number, ty: number): number {
  return ty * 100000 + tx;
}

/**
 * Find a path in tile space from `from` to `to`. Returns a list of world-space
 * waypoints (tile centers) including the goal, or `null` when unreachable or
 * when either endpoint is impassable.
 */
export function findPath(
  from: TileCoord,
  to: TileCoord,
  passable: PassableFn,
): Vec2[] | null {
  if (!passable(from.tx, from.ty) || !passable(to.tx, to.ty)) return null;
  if (from.tx === to.tx && from.ty === to.ty) {
    return [tileToWorld(to)];
  }

  const open = new MinHeap();
  const best = new Map<number, number>(); // key -> best g seen
  let seq = 0;

  const start: Node = {
    tx: from.tx,
    ty: from.ty,
    g: 0,
    f: octile(from.tx, from.ty, to.tx, to.ty),
    seq: seq++,
    parent: null,
  };
  open.push(start);
  best.set(key(from.tx, from.ty), 0);

  while (open.size > 0) {
    const cur = open.pop()!;
    if (cur.tx === to.tx && cur.ty === to.ty) {
      return reconstruct(cur);
    }
    // Skip stale heap entries superseded by a cheaper path.
    const curKey = key(cur.tx, cur.ty);
    const bestG = best.get(curKey);
    if (bestG !== undefined && cur.g > bestG) continue;

    for (const [dx, dy, cost] of STEPS) {
      const nx = cur.tx + dx;
      const ny = cur.ty + dy;
      if (!passable(nx, ny)) continue;
      // No corner cutting: a diagonal requires both orthogonal flanks open.
      if (dx !== 0 && dy !== 0) {
        if (!passable(cur.tx + dx, cur.ty) || !passable(cur.tx, cur.ty + dy)) {
          continue;
        }
      }
      const ng = cur.g + cost;
      const nKey = key(nx, ny);
      const prev = best.get(nKey);
      if (prev !== undefined && ng >= prev) continue;
      best.set(nKey, ng);
      open.push({
        tx: nx,
        ty: ny,
        g: ng,
        f: ng + octile(nx, ny, to.tx, to.ty),
        seq: seq++,
        parent: cur,
      });
    }
  }
  return null;
}

function reconstruct(end: Node): Vec2[] {
  const tiles: TileCoord[] = [];
  let node: Node | null = end;
  while (node) {
    tiles.push({ tx: node.tx, ty: node.ty });
    node = node.parent;
  }
  tiles.reverse();
  // Drop the start tile; waypoints are the tiles to travel through.
  return tiles.slice(1).map((t) => tileToWorld(t));
}
