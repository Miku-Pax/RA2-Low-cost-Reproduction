# Task 11 — Art Pipeline & Original Sprites

**Batch:** 3 (placeholders can exist from Batch 2). **Depends on:** 02 (sprite
keys), 08 (how sprites are consumed).

## Goal
Produce **100% original** 2D art for terrain, buildings, units (8 facings),
projectiles/effects, UI, and icons — in a consistent, stable style that evokes
the classic 2D RTS look without copying any EA asset.

## Approach
Generate art **procedurally in-repo** (deterministic canvas/SVG scripts) so it
is guaranteed original, reproducible, and license-clean. Hand-painted PNGs are
allowed if authored here and documented in `assets/CREDITS.md`. Any external
asset MUST be CC0/public-domain with its source + license recorded.

## Files / modules to create
- `src/tools/genart/` — Node scripts (run offline) that render sprite atlases to
  `src/assets/atlases/*.png` + a JSON frame map. Deterministic seed.
  - `terrain.ts` — tileset: grass, dirt, water (animated), rock, roads, ore/gem
    glints, shore transitions.
  - `buildings.ts` — per-faction building sprites + build/damaged/destroyed
    states, with a shared faction palette.
  - `units.ts` — per unit: 8 facings (+ simple move/fire frames) rendered from a
    small parametric body/turret model.
  - `effects.ts` — muzzle flash, explosions, tracers, smoke, shields.
  - `ui.ts` — cursors, build icons, buttons, panel frames, minimap palette.
- `assets/STYLE_GUIDE.md` — the spec below, enforced by the scripts.
- `assets/CREDITS.md` — provenance/license ledger (start: "all original").

## Style guide (spec the scripts must honor)
- **Perspective:** classic high-angle 3/4 top-down (≈ 2:1-ish), consistent light
  from top-left.
- **Tile size:** 24 px grid (matches `TILE_SIZE`); buildings in whole-tile
  footprints.
- **Unit sprite box:** 48×48 (infantry smaller ~32×32); **8 facings** (N, NE, E,
  SE, S, SW, W, NW); 1–4 anim frames for move/fire as needed.
- **Palette:** two faction ramps — Western Pact = cool steel/blue; Red Union =
  olive/red. Shared neutral terrain ramp. Keep palettes small (indexed-ish) for
  a cohesive, stable look.
- **Output:** power-of-two atlases, JSON frame map keyed by the `sprite` strings
  used in `src/game/data`.

## Acceptance criteria
- Every `sprite` key referenced by `src/game/data` resolves to a frame in a
  generated atlas (cross-check test against the data registry).
- Atlas generation is deterministic (same bytes across runs given same seed).
- `assets/CREDITS.md` present and accurate; zero EA-derived assets.
- Visual check via `npm run dev`: units show correct facing; buildings readable.

## Verification
- A test asserts data↔atlas key coverage.
- `npm run build` green; manual visual pass in dev.
- Provide an `npm run genart` script that regenerates atlases.
