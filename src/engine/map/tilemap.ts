import { type TerrainKind, type TileCoord, type Vec2 } from "../types";
import { tileToWorld as gridTileToWorld, worldToTile as gridWorldToTile } from "../math/grid";
import { decodeMap, type DecodedMap, type MapFileFormat } from "./format";
import {
  DEFAULT_REGROWTH,
  isResourceTerrain,
  terrainPassable,
  type Domain,
  type RegrowthConfig,
} from "./terrain";

/**
 * `GameMap` implementation: a fixed-size terrain grid with a parallel resource
 * grid. Conforms to the `GameMap` contract in `10-interface-contracts.md`.
 *
 * Out-of-bounds tiles read as impassable `rock` with zero resources, which lets
 * callers probe neighbours near map edges without bounds-checking first.
 */
export interface GameMap {
  width: number;
  height: number;
  terrainAt(tx: number, ty: number): TerrainKind;
  passable(tx: number, ty: number, domain: Domain): boolean;
  resourceAt(tx: number, ty: number): number;
  harvest(tx: number, ty: number, amount: number): number;
  worldToTile(p: Vec2): TileCoord;
  tileToWorld(c: TileCoord): Vec2;
}

export class TileMap implements GameMap {
  readonly width: number;
  readonly height: number;
  readonly name: string;
  readonly spawns: ReadonlyArray<TileCoord>;

  private readonly terrain: TerrainKind[];
  private readonly resources: number[];
  private readonly regrowth: RegrowthConfig;
  private regrowthTimer = 0;

  constructor(decoded: DecodedMap, regrowth: RegrowthConfig = DEFAULT_REGROWTH) {
    this.width = decoded.width;
    this.height = decoded.height;
    this.name = decoded.name;
    this.terrain = decoded.terrain.slice();
    this.resources = decoded.resources.slice();
    this.regrowth = regrowth;
    this.spawns = decoded.spawns.map((s) => ({ tx: s.tx, ty: s.ty }));
  }

  static fromFile(file: MapFileFormat, regrowth?: RegrowthConfig): TileMap {
    return new TileMap(decodeMap(file), regrowth);
  }

  private inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  private index(tx: number, ty: number): number {
    return ty * this.width + tx;
  }

  terrainAt(tx: number, ty: number): TerrainKind {
    if (!this.inBounds(tx, ty)) return "rock";
    return this.terrain[this.index(tx, ty)];
  }

  passable(tx: number, ty: number, domain: Domain): boolean {
    if (!this.inBounds(tx, ty)) return false;
    return terrainPassable(this.terrain[this.index(tx, ty)], domain);
  }

  resourceAt(tx: number, ty: number): number {
    if (!this.inBounds(tx, ty)) return 0;
    return this.resources[this.index(tx, ty)];
  }

  /** Take up to `amount` from a tile; returns the amount actually removed. */
  harvest(tx: number, ty: number, amount: number): number {
    if (!this.inBounds(tx, ty) || amount <= 0) return 0;
    const i = this.index(tx, ty);
    const available = this.resources[i];
    const taken = Math.min(available, amount);
    this.resources[i] = available - taken;
    return taken;
  }

  worldToTile(p: Vec2): TileCoord {
    return gridWorldToTile(p);
  }

  tileToWorld(c: TileCoord): Vec2 {
    return gridTileToWorld(c);
  }

  /**
   * Advance ore regrowth by one sim tick. Only resource-terrain tiles that
   * still hold some resource regrow (depleted patches stay empty, matching the
   * classic behavior). Call once per tick from the sim; safe to omit.
   */
  tickRegrowth(): void {
    if (!this.regrowth.enabled) return;
    this.regrowthTimer++;
    if (this.regrowthTimer < this.regrowth.intervalTicks) return;
    this.regrowthTimer = 0;
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) {
        const i = this.index(tx, ty);
        if (!isResourceTerrain(this.terrain[i])) continue;
        if (this.resources[i] <= 0) continue;
        if (this.resources[i] >= this.regrowth.maxAmount) continue;
        this.resources[i] = Math.min(
          this.regrowth.maxAmount,
          this.resources[i] + this.regrowth.amountPerTick,
        );
      }
    }
  }

  /** Snapshot resource deltas for save/load (terrain is static per map file). */
  resourceSnapshot(): number[] {
    return this.resources.slice();
  }

  restoreResources(values: number[]): void {
    if (values.length !== this.resources.length) {
      throw new Error("resource snapshot length mismatch");
    }
    for (let i = 0; i < values.length; i++) this.resources[i] = values[i];
  }
}

export function createMapFromFile(file: MapFileFormat, regrowth?: RegrowthConfig): TileMap {
  return TileMap.fromFile(file, regrowth);
}
