# Red Tide — Project Overview

Red Tide is a browser-based real-time strategy game that recreates the *feel* of
a classic 2D base-building RTS (economy, construction, production queues, combat,
unit control, campaign and skirmish vs AI). It ships two playable factions —
**Allies** and **Soviets** — and incorporates selected extra units/buildings in
the spirit of the "expansion" era, all under original names and original art.

## Legal guardrails (NON-NEGOTIABLE — applies to every task)

- **No EA / Red Alert copyrighted content whatsoever.** No original icons,
  sprites, models, trademarks, logos, screenshots, audio, music, or trademarked
  unit/building names.
- All art, animation, sound, and music are **original (hand-authored in-repo) or
  strictly CC0 / public domain**. If a CC0 asset is pulled from the web, record
  its source and license in `assets/CREDITS.md`.
- **Mechanics, genre, UI layout, and visual style may closely follow the
  classics** — these are not copyrightable. Naming must be original (see
  `02-content-design.md` for the approved name map).
- When in doubt, redraw/rename. Err toward original.

## Technology decision

- **Language:** TypeScript (strict).
- **Build/dev:** Vite 5.
- **Rendering:** HTML5 Canvas 2D (no WebGL, no heavy game engine). Reasons:
  - Zero engine lock-in, tiny bundle, deterministic, trivial to test headless.
  - The classic look is 2D sprite + tile; Canvas 2D is the natural fit.
  - Deterministic fixed-step simulation is easy to keep separate from render.
- **Tests:** Vitest (logic/unit tests, headless).
- **No backend.** Everything runs client-side; saves use `localStorage`/IndexedDB.

Rejected alternatives: Phaser/PixiJS/Excalibur (unneeded weight and opinionated
loops), WebGL-first (premature for 2D sprite counts we target), React for the
game canvas (DOM churn; HUD may use plain DOM overlay instead).

## Repository layout

```
/
├── index.html                 # canvas host + boot
├── package.json / tsconfig.json / vite.config.ts
├── src/
│   ├── main.ts                # boot + screen router (menu → game)
│   ├── engine/                # engine-agnostic core (NO game content here)
│   │   ├── types.ts           # CANONICAL shared contracts (do not break)
│   │   ├── loop.ts            # fixed-timestep loop
│   │   ├── ecs/               # entity/component store + systems runner
│   │   ├── math/              # vec, grid, rng (seeded), geometry
│   │   ├── map/               # tilemap, terrain, fog
│   │   ├── pathfinding/       # A* + flow-field
│   │   ├── render/            # camera, sprite batch, minimap, HUD draw
│   │   └── input/             # pointer/keyboard, selection, control groups
│   ├── game/                  # game-specific content & rules
│   │   ├── sim/               # economy, production, combat, damage model
│   │   ├── data/              # unit/building/faction tables (balance data)
│   │   ├── ai/                # computer opponent
│   │   ├── campaign/          # mission scripts & triggers
│   │   └── ui/                # sidebar, build palette, menus (DOM overlay)
│   ├── assets/                # generated/authored sprite atlases, audio
│   └── tools/                 # asset generation scripts (procedural art)
├── assets/                    # source art specs + CREDITS.md
└── .tasks/                    # THIS planning (read by coding subagents)
```

## Task batches (dependency-ordered)

**Batch 0 — Baseline (DONE in scaffold):** runnable Vite+TS+Canvas skeleton,
fixed-step loop, `src/engine/types.ts` contract, green build/test.

**Batch 1 — Engine foundation (do first; everything depends on it):**
- `01-engine-core.md` — ECS, seeded RNG, math/grid, world state, save/load.
- `03-map-and-fog.md` — tilemap, terrain, fog-of-war, minimap data.
- `04-pathfinding.md` — A* + flow-field + local avoidance interface.

These three define the interfaces the rest of the game codes against. They can
be built in parallel by three subagents **because their contracts are already
frozen in `10-interface-contracts.md`**, but `01` should land first if serialized.

**Batch 2 — Core simulation (parallel after Batch 1):**
- `05-economy-production.md` — resources, refineries, harvesters, build queues.
- `06-combat-damage.md` — weapons, armor types, projectiles, damage, death.
- `07-input-selection.md` — selection, control groups, commands, rally/waypoints.
- `08-render-camera-hud.md` — camera, sprite drawing, minimap render, sidebar.

**Batch 3 — Content & opponents (parallel after Batch 2):**
- `02-content-design.md` — data tables are authored here (needed by 05/06, so
  the *data schema* is in Batch 1 contract; the *values* can be filled in 2/3).
- `09-ai-opponent.md` — skirmish AI with difficulty tiers.
- `11-art-pipeline.md` — procedural/hand sprite generation, atlases, style guide.
- `12-audio.md` — original/CC0 sfx + music, audio bus.

**Batch 4 — Game modes & polish (after Batch 3):**
- `13-skirmish-and-maps.md` — skirmish setup, maps, victory/defeat.
- `14-campaign-missions.md` — 3 missions per faction, triggers, briefings.
- `15-ux-optimizations.md` — the community-requested quality-of-life features.
- `16-integration-qa.md` — end-to-end wiring, balance pass, full QA checklist.

## Definition of done for the whole project

A player can, in a browser via `npm run dev` / `npm run build`:
1. Launch, pick a faction, start a skirmish vs AI, and win/lose.
2. Build a base, harvest resources, produce units, and fight the AI.
3. Play 3 campaign missions per faction.
4. Use rally points, control groups, formation move, build queue, minimap,
   pause, and AI difficulty selection.
5. Experience zero EA-copyrighted assets; all art/audio original or CC0.
6. `npm run build` and `npm test` pass clean.
