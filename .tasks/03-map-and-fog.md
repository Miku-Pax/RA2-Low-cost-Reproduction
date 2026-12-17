# Task 03 — Map, Terrain & Fog of War

**Batch:** 1. **Parallelizable:** yes. **Depends on:** `types.ts` + contract.

## Goal
Implement the tilemap, terrain/resource model, and fog-of-war per the `GameMap`
and `Fog` contracts.

## Files / modules to create
- `src/engine/map/tilemap.ts` — `GameMap` impl: terrain grid, passability,
  ore/gem resource grid with `resourceAt`/`harvest`, world↔tile conversions.
- `src/engine/map/terrain.ts` — terrain kinds, passability rules per domain,
  ore regrowth (slow regen near ore patches, classic behavior; tunable/off).
- `src/engine/map/fog.ts` — `Fog`: per-player visible + explored bitsets,
  `reveal`/`clearFrame`; shroud (unexplored) vs fog (explored, not visible).
- `src/engine/map/format.ts` — a compact JSON map format + loader; include a
  couple of hand-authored test maps under `src/game/data/maps/`.

## Acceptance criteria
- `passable` respects terrain + domain (water units can't cross land, etc.).
- `harvest` depletes a tile and never returns more than remained; ore regrowth
  behaves per config (unit-tested).
- Fog: a freshly revealed tile is `visible` and `explored`; after `clearFrame`
  without re-reveal it becomes explored-but-not-visible.
- Loading a map JSON yields correct dimensions, terrain, and resource tiles.

## Verification
- `npm test` passes `src/engine/map/*.test.ts`.
- `npm run build` green.

## Interface contract notes
Conform exactly to `GameMap`/`Fog` in `10-interface-contracts.md`.
`TILE_SIZE` and `TerrainKind` come from `src/engine/types.ts`.
