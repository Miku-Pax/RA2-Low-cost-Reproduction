# Task 08 — Rendering, Camera, Minimap & HUD

**Batch:** 2. **Depends on:** 01 (world), 03 (map/fog), 11 (art atlases — can
use placeholder colored sprites until art lands).

## Goal
Draw the world on Canvas 2D: terrain tiles, buildings, units (8-facing sprites),
projectiles, effects, fog overlay, selection markers, health bars; plus a camera,
a minimap, and the sidebar/HUD.

## Files / modules to create
- `src/engine/render/camera.ts` — `Camera` per contract: pan/zoom, screen↔world,
  clamp to map bounds.
- `src/engine/render/sprites.ts` — atlas registry + draw helpers; resolve
  `sprite` keys to atlas frames; 8-direction frame selection from `facing`.
- `src/engine/render/world.ts` — `Renderer.draw`: terrain (culled to view),
  then entities sorted by y, then projectiles/effects, then fog overlay, then
  selection/health overlays. Uses `alpha` to interpolate positions.
- `src/engine/render/minimap.ts` — downscaled terrain + unit blips + viewport
  rect; click/drag to move camera; respects fog.
- `src/game/ui/hud.ts` — DOM overlay sidebar: credits, power bar, build palette
  (tabs: buildings/infantry/vehicles/aircraft), queue with progress + counts,
  minimap host, selection info panel, pause/menu buttons.

## Acceptance criteria
- Camera screen↔world round-trips; clamps at map edges (unit-tested math).
- Minimap maps a click to the correct world camera position (unit-tested math).
- With placeholder art, `npm run dev` shows terrain, moving units, buildings,
  selection boxes, health bars, working minimap, and a sidebar.
- Fog overlay darkens unexplored/explored-not-visible areas.
- Render reads world state only; never mutates sim (reviewer check).

## Verification
- `npm test` passes `src/engine/render/*.test.ts` (camera + minimap math).
- `npm run build` green; manual `npm run dev` shows the HUD + world.
