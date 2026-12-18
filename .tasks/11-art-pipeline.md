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

### Overhaul goal: identifiability first
The current art is the main problem: every building is the same rounded box
with a tiny glyph and every unit is a generic role shape, so players cannot
tell a Power Plant from a War Factory, a Hunter Tank from a Phantom Tank, or
their units from the enemy's. This overhaul makes the art **identifiable at a
glance**, per `assets/STYLE_GUIDE.md` (the single source of truth):

- **Per-type distinct silhouettes.** Each building *category* and each *unit*
  reads apart by overall shape + a signature feature, not by colour or glyph
  alone (see the category and unit tables in the style guide).
- **Two faction visual languages.** Western Pact = cool steel/blue, clean and
  angular with a blue accent; Red Union = olive/red, boxy and riveted with a
  red accent. Faction marks are **original geometric shapes only** (chevron /
  diamond); no EA or real-world insignia.
- **Owner (player-colour) distinction drawn by the renderer.** The atlas bakes
  faction colour only; the renderer adds an owner-colour ground ring / base
  plate from `player.color`, so same-faction players and mine-vs-enemy are
  always clear.
- **World-space HUD overlays.** The renderer adds, in world space, a persistent
  slim health bar, a faction colour strip, a small type badge, and a name label
  on hover/select, so the player never has to guess what a thing is or how hurt
  it is. These read sim state only (golden rule 1).
- **Build-palette icons.** Each build entry shows a centred sprite thumbnail of
  what it produces, blitted from the atlas, beside the name + price.

Work splits into focused sub-tasks (`.agents/tasks/task-art-overhaul`): art
spec/style guide, building sprites, unit sprites (8 facings + optional
move/fire), effects, terrain, UI skin, the world-space label/health/badge
renderer, build-palette icons, and the data↔atlas key coverage check. This
task doc and `assets/STYLE_GUIDE.md` are the enforced spec for all of them.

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
  generated atlas (cross-check test against the data registry). Existing data
  sprite keys (`building/<faction>/<id>`, `unit/<faction>/<id>`) are **not
  renamed**; new keys (effects, ui, icon frames) may be added.
- Atlas generation is deterministic (same bytes across runs given same seed);
  after any genart change, `npm run genart` is re-run and the regenerated
  `src/assets/atlases/*.{png,json}` committed so `git status` is clean.
- **Identifiability:** each building category and each unit reads apart by
  silhouette; the two factions are distinguishable by palette + shape; the
  renderer draws an owner-colour ring/base plate so mine-vs-enemy and
  same-faction players are clear.
- **World-space overlays:** the renderer shows a persistent slim health bar, a
  faction colour strip, a type badge, and a name label on hover/select for
  entities, reading sim state only (never mutating it) and honouring the frozen
  `Renderer.draw(world, cam, alpha)` / `SpriteProvider` contracts in
  `10-interface-contracts.md`.
- **Build-palette icons:** each build entry shows a sprite thumbnail of what it
  produces alongside its name + price.
- `assets/CREDITS.md` present and accurate; zero EA-derived assets; no
  trademarked/real-world insignia, names, or logos (denylist test stays green).
- `npm run build` green, `npm test` green; visual check via `npm run dev`:
  units show correct facing; buildings and unit types are readable.

## Verification
- A test asserts data↔atlas key coverage.
- `npm run build` green; manual visual pass in dev.
- Provide an `npm run genart` script that regenerates atlases.
