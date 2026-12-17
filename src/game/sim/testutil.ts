import type { Player, TerrainKind } from "../../engine/types";
import { TileMap } from "../../engine/map/tilemap";
import { GameWorld } from "./world";

/**
 * Shared scaffolding for the sim unit tests: a disabled-regrowth map builder and
 * two-player setup so determinism is easy to assert. Not shipped in the game.
 */

export function makePlayers(credits = 5000): Player[] {
  return [
    {
      id: 0,
      kind: "human",
      faction: "allies",
      credits,
      power: { produced: 0, consumed: 0 },
      color: "#3b6",
      defeated: false,
      teamId: 0,
    },
    {
      id: 1,
      kind: "ai",
      faction: "soviets",
      credits,
      power: { produced: 0, consumed: 0 },
      color: "#b33",
      defeated: false,
      teamId: 1,
    },
  ];
}

/** Build an all-land map of `w`x`h` tiles with regrowth off for determinism. */
export function landMap(w: number, h: number): TileMap {
  const terrain: TerrainKind[] = new Array(w * h).fill("land");
  const resources: number[] = new Array(w * h).fill(0);
  return new TileMap(
    { name: "test", width: w, height: h, terrain, resources, spawns: [] },
    { enabled: false, amountPerTick: 0, intervalTicks: 1, maxAmount: 0 },
  );
}

/** Set a tile's terrain + resource on a test map (bypasses the file loader). */
export function setTile(map: TileMap, tx: number, ty: number, kind: TerrainKind, amount = 0): void {
  // Access the private arrays through a typed cast; tests only.
  const m = map as unknown as { terrain: TerrainKind[]; resources: number[]; width: number };
  const i = ty * m.width + tx;
  m.terrain[i] = kind;
  m.resources[i] = amount;
}

export function makeWorld(w = 16, h = 16, credits = 5000, seed = 1): GameWorld {
  return new GameWorld({ seed, map: landMap(w, h), players: makePlayers(credits) });
}
