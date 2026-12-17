# Red Tide Art Style Guide

This is the enforced specification for all generated art. The scripts in
`src/tools/genart` honour these rules, and the coverage/determinism tests guard
them. Every asset is **100% original**, generated procedurally in-repo. No EA
or other copyrighted art is used anywhere (see `CREDITS.md`).

## Perspective and lighting

- Classic high-angle 3/4 top-down look.
- Consistent light from the **top-left** (`LIGHT = (-0.707, -0.707)` in
  `src/tools/genart/style.ts`). Highlights fall on the upper-left of forms,
  shadows on the lower-right.

## Geometry

- **Tile size:** 24 px grid, matching `TILE_SIZE` in `src/engine/types.ts`.
- **Terrain tiles:** one 24x24 cell per tile type.
- **Buildings:** sized to whole-tile footprints, rendered inside a 72 px
  (3x3 tile) square cell and centred; non-directional.
- **Unit sprite box:** 48x48. Infantry are drawn smaller (~32 px) inside the
  box. Units render **8 facings** (frames 0..7).
- **Effects / UI:** 24x24 cells, non-directional.

## Facings

8 facings in the engine convention used by `transform.facing`:

| frame | 0 | 1  | 2 | 3  | 4 | 5  | 6 | 7  |
|-------|---|----|---|----|---|----|---|----|
| dir   | E | NE | N | NW | W | SW | S | SE |

`facing` is an integer `0..7`, `0 = east`, counter-clockwise. The atlas stores
the 8 frames left-to-right; `frameForFacing` in
`src/engine/render/atlas.ts` selects the frame.

## Palette

Small, cohesive ramps (shadow -> base -> mid -> light -> highlight):

- **Western Pact (allies):** cool steel / blue.
- **Red Union (soviets):** olive / red.
- **Neutral:** shared steel-grey for common buildings and the Base Crawler.
- **Terrain:** a shared neutral ramp set (grass, dirt, water, rock, road, ore,
  gem) plus a shore transition.

Ramps live in `src/tools/genart/style.ts` and are the single source of truth.

## Output

- Power-of-two atlas PNGs in `src/assets/atlases/`:
  `terrain.png`, `buildings.png`, `units.png`, `effects.png`, `ui.png`.
- One JSON frame map per atlas (same base name), keyed by the `sprite` strings
  used in `src/game/data`. Unit maps mark `directional: true` and carry 8
  frames; others carry a single frame.
- PNGs are RGBA8, encoded with a zero-dependency encoder using stored (raw)
  zlib blocks, so generation is **byte-for-byte deterministic**: re-running
  `npm run genart` produces identical files.

## Regeneration

```
npm run genart
```

Writes every atlas PNG + JSON into `src/assets/atlases/`. The runtime loads them
through `src/engine/render/atlasProvider.ts`, which implements the engine's
`SpriteProvider` interface and replaces the FEAT-004 placeholder provider.
