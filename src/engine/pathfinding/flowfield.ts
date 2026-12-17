import type { TileCoord, Vec2 } from "../types";
import type { PassableFn } from "./astar";

/**
 * Flow field for cheap group movement toward a single goal.
 *
 * Builds an integration field via Dijkstra (8-neighbour, octile costs, no
 * corner cutting) from the goal outward, then derives a per-tile direction that
 * points down the steepest cost gradient toward the goal. Unreachable tiles get
 * a zero direction. Deterministic: neighbours are scanned in a fixed order.
 */

const SQRT2 = Math.SQRT2;
const UNREACHABLE = Infinity;

export interface FlowField {
  dirAt(tx: number, ty: number): Vec2;
}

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

export class GridFlowField implements FlowField {
  readonly width: number;
  readonly height: number;
  private readonly cost: Float64Array; // integration field (distance to goal)
  private readonly dirX: Float64Array;
  private readonly dirY: Float64Array;

  constructor(
    width: number,
    height: number,
    goal: TileCoord,
    passable: PassableFn,
  ) {
    this.width = width;
    this.height = height;
    this.cost = new Float64Array(width * height).fill(UNREACHABLE);
    this.dirX = new Float64Array(width * height);
    this.dirY = new Float64Array(width * height);
    this.build(goal, passable);
  }

  private inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  private idx(tx: number, ty: number): number {
    return ty * this.width + tx;
  }

  private build(goal: TileCoord, passable: PassableFn): void {
    if (!this.inBounds(goal.tx, goal.ty) || !passable(goal.tx, goal.ty)) return;

    // Dijkstra over a simple array-backed priority approach. Grids are small
    // enough (skirmish maps) that an O(N log N) with a lazy heap is fine; we use
    // a lightweight binary heap of [cost, index] pairs.
    const heap: Array<{ c: number; tx: number; ty: number }> = [];
    const pushHeap = (c: number, tx: number, ty: number) => {
      heap.push({ c, tx, ty });
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[i].c < heap[p].c) {
          [heap[i], heap[p]] = [heap[p], heap[i]];
          i = p;
        } else break;
      }
    };
    const popHeap = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          let s = i;
          if (l < heap.length && heap[l].c < heap[s].c) s = l;
          if (r < heap.length && heap[r].c < heap[s].c) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      return top;
    };

    this.cost[this.idx(goal.tx, goal.ty)] = 0;
    pushHeap(0, goal.tx, goal.ty);

    while (heap.length > 0) {
      const cur = popHeap();
      const curCost = this.cost[this.idx(cur.tx, cur.ty)];
      if (cur.c > curCost) continue; // stale
      for (const [dx, dy, stepCost] of STEPS) {
        const nx = cur.tx + dx;
        const ny = cur.ty + dy;
        if (!this.inBounds(nx, ny) || !passable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          // No corner cutting through blocked orthogonal flanks.
          if (!passable(cur.tx + dx, cur.ty) || !passable(cur.tx, cur.ty + dy)) {
            continue;
          }
        }
        const nd = curCost + stepCost;
        const ni = this.idx(nx, ny);
        if (nd < this.cost[ni]) {
          this.cost[ni] = nd;
          pushHeap(nd, nx, ny);
        }
      }
    }

    this.deriveDirections(passable);
  }

  /** For each reachable tile, point toward the lowest-cost passable neighbour. */
  private deriveDirections(passable: PassableFn): void {
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) {
        const i = this.idx(tx, ty);
        if (this.cost[i] === UNREACHABLE) continue;
        if (this.cost[i] === 0) continue; // goal tile: no direction

        let bestCost = this.cost[i];
        let bx = 0;
        let by = 0;
        for (const [dx, dy] of STEPS) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (!this.inBounds(nx, ny) || !passable(nx, ny)) continue;
          if (dx !== 0 && dy !== 0) {
            if (!passable(tx + dx, ty) || !passable(tx, ty + dy)) continue;
          }
          const nc = this.cost[this.idx(nx, ny)];
          if (nc < bestCost) {
            bestCost = nc;
            bx = dx;
            by = dy;
          }
        }
        if (bx !== 0 || by !== 0) {
          const len = Math.hypot(bx, by);
          this.dirX[i] = bx / len;
          this.dirY[i] = by / len;
        }
      }
    }
  }

  /** Integration cost (distance) to the goal; Infinity if unreachable. */
  costAt(tx: number, ty: number): number {
    if (!this.inBounds(tx, ty)) return UNREACHABLE;
    return this.cost[this.idx(tx, ty)];
  }

  dirAt(tx: number, ty: number): Vec2 {
    if (!this.inBounds(tx, ty)) return { x: 0, y: 0 };
    const i = this.idx(tx, ty);
    return { x: this.dirX[i], y: this.dirY[i] };
  }
}

export function buildFlowField(
  width: number,
  height: number,
  goal: TileCoord,
  passable: PassableFn,
): GridFlowField {
  return new GridFlowField(width, height, goal, passable);
}
