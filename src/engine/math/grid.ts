import { TILE_SIZE, type TileCoord, type Vec2 } from "../types";

/**
 * Tile/world conversions and grid geometry helpers. These are pure functions
 * shared by the map, pathfinding and movement systems. Tiles are square with
 * side {@link TILE_SIZE}; tile (tx, ty) covers world x in [tx*TILE_SIZE,
 * (tx+1)*TILE_SIZE).
 */

/** World-space point -> tile coordinate it falls inside. */
export function worldToTile(p: Vec2): TileCoord {
  return { tx: Math.floor(p.x / TILE_SIZE), ty: Math.floor(p.y / TILE_SIZE) };
}

/** Tile coordinate -> world-space center of that tile. */
export function tileToWorld(c: TileCoord): Vec2 {
  return { x: (c.tx + 0.5) * TILE_SIZE, y: (c.ty + 0.5) * TILE_SIZE };
}

/** Top-left world corner of a tile. */
export function tileOrigin(c: TileCoord): Vec2 {
  return { x: c.tx * TILE_SIZE, y: c.ty * TILE_SIZE };
}

export function tileKey(tx: number, ty: number): number {
  // Pack into a single number for map keys. Supports maps up to 65536 wide.
  return ty * 65536 + tx;
}

export function tileEquals(a: TileCoord, b: TileCoord): boolean {
  return a.tx === b.tx && a.ty === b.ty;
}

/** Chebyshev (king-move) distance between two tiles. */
export function chebyshev(a: TileCoord, b: TileCoord): number {
  return Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
}

/** Manhattan distance between two tiles. */
export function manhattan(a: TileCoord, b: TileCoord): number {
  return Math.abs(a.tx - b.tx) + Math.abs(a.ty - b.ty);
}

/** The four orthogonal neighbour offsets. */
export const ORTHOGONAL: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** The eight neighbour offsets (orthogonal + diagonal). */
export const NEIGHBORS8: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** 4-connected neighbours of a tile. */
export function neighbors4(c: TileCoord): TileCoord[] {
  return ORTHOGONAL.map(([dx, dy]) => ({ tx: c.tx + dx, ty: c.ty + dy }));
}

/** 8-connected neighbours of a tile. */
export function neighbors8(c: TileCoord): TileCoord[] {
  return NEIGHBORS8.map(([dx, dy]) => ({ tx: c.tx + dx, ty: c.ty + dy }));
}

/**
 * Bresenham line between two tiles (inclusive of both endpoints). Deterministic
 * and integer-only; used for line-of-sight and fog reveals.
 */
export function bresenham(a: TileCoord, b: TileCoord): TileCoord[] {
  const out: TileCoord[] = [];
  let x0 = a.tx;
  let y0 = a.ty;
  const x1 = b.tx;
  const y1 = b.ty;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  // Guard against pathological inputs producing an unbounded loop.
  for (;;) {
    out.push({ tx: x0, ty: y0 });
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
  return out;
}

/**
 * Convert a facing vector into one of 8 directions (0 = east, going
 * counter-clockwise by convention matches `transform.facing` in Components).
 * Returns 0 for a zero vector.
 */
export function dirTo8(from: Vec2, to: Vec2): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return 0;
  const angle = Math.atan2(dy, dx); // -PI..PI
  const sector = Math.round(angle / (Math.PI / 4));
  return ((sector % 8) + 8) % 8;
}
