/**
 * Fog of war: per-player visibility and exploration.
 *
 * Two bitsets per player over the tile grid:
 *  - `visible`:  currently seen this frame (within a unit's vision).
 *  - `explored`: ever seen (shroud lifts permanently, but tiles not currently
 *                visible render as dimmed "fog").
 *
 * Conforms to the `Fog` contract in `10-interface-contracts.md`. `clearFrame`
 * resets visibility (not exploration) so the sim re-reveals from current unit
 * positions each tick.
 */
export interface Fog {
  reveal(playerId: number, tx: number, ty: number, radiusTiles: number): void;
  visible(playerId: number, tx: number, ty: number): boolean;
  explored(playerId: number, tx: number, ty: number): boolean;
  clearFrame(): void;
}

interface PlayerFog {
  visible: Uint8Array;
  explored: Uint8Array;
}

export class FogOfWar implements Fog {
  readonly width: number;
  readonly height: number;
  private readonly players = new Map<number, PlayerFog>();

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  private inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  private index(tx: number, ty: number): number {
    return ty * this.width + tx;
  }

  private layer(playerId: number): PlayerFog {
    let layer = this.players.get(playerId);
    if (!layer) {
      layer = {
        visible: new Uint8Array(this.width * this.height),
        explored: new Uint8Array(this.width * this.height),
      };
      this.players.set(playerId, layer);
    }
    return layer;
  }

  /**
   * Reveal a filled disc of radius `radiusTiles` (Euclidean) around a center
   * tile for a player. Marks tiles both visible and explored.
   */
  reveal(playerId: number, tx: number, ty: number, radiusTiles: number): void {
    const layer = this.layer(playerId);
    const r = Math.max(0, Math.floor(radiusTiles));
    const r2 = radiusTiles * radiusTiles;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const x = tx + dx;
        const y = ty + dy;
        if (!this.inBounds(x, y)) continue;
        const i = this.index(x, y);
        layer.visible[i] = 1;
        layer.explored[i] = 1;
      }
    }
  }

  visible(playerId: number, tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    const layer = this.players.get(playerId);
    return layer ? layer.visible[this.index(tx, ty)] === 1 : false;
  }

  explored(playerId: number, tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    const layer = this.players.get(playerId);
    return layer ? layer.explored[this.index(tx, ty)] === 1 : false;
  }

  /** Reset current-frame visibility for all players; exploration persists. */
  clearFrame(): void {
    for (const layer of this.players.values()) {
      layer.visible.fill(0);
    }
  }
}

export function createFog(width: number, height: number): FogOfWar {
  return new FogOfWar(width, height);
}
