# Red Tide — Final Integration & QA Report (Task 16 / FEAT-009)

This report completes the QA checklist from `.tasks/16-integration-qa.md`. Every
checklist item is marked with its status and the automated test(s) or code that
substantiate it. Unless noted, "automated" means the cited test runs under
`npm test` (Vitest, headless).

**Headline results**

- `npm run build` — green (tsc `--noEmit` + `vite build`).
- `npm test` — **328 tests pass, 0 fail** (46 files).
- `npm run genart` — deterministic; regenerates atlases byte-for-byte identically
  (`src/tools/genart/genart.test.ts`), no checked-in art changes.

---

## Checklist

### [x] `npm run build` and `npm test` pass clean
Build runs `tsc --noEmit` then `vite build`; both succeed. The full Vitest suite
reports 328 passing tests across 46 files. Verified at the close of FEAT-009.

### [x] Start→play→win and start→play→lose both reachable in skirmish vs AI
- End-to-end: `src/game/modes/e2e.test.ts` runs a full AI-vs-AI skirmish through
  the real match runtime to a **decisive win** (a single team declared winner,
  the other player `defeated`) within a 10-minute sim bound, without throwing,
  and asserts determinism (same seed → same winner and end tick).
- Win/lose wiring: `src/game/modes/skirmish.test.ts` ("fires matchOver exactly
  once and declares the survivor the winner", "the human loses when its own base
  is destroyed") plus `src/game/modes/victory.test.ts`.
- The router (`src/main.ts`) turns a `matchOver` win/lose/draw into the results
  screen via `menu.showResults`, and a base loss into a defeat result.

### [x] All 6 campaign missions winnable and losable
`src/game/campaign/campaign.test.ts` enumerates all 6 missions
(`ALL_MISSIONS` has length 6: 3 Allied + 3 Soviet) and, per mission type, proves
both a **win** and a **loss** path:
- m1 escort (allies + soviets): won by clearing raiders + escorting out; lost
  when the escortee dies.
- m2 defend (allies + soviets): won by surviving to the relief timer; lost when
  the Construction Yard is destroyed.
- m3 assault (allies + soviets): won by destroying the enemy superweapon + base;
  lost when the superweapon countdown elapses intact, or the player is defeated.
Mission progression + unlocks: `src/game/campaign/progress.test.ts`; trigger
system (spawn/reveal/timer/area/objective): `src/game/campaign/triggers.test.ts`.

### [x] Economy, production queue, power, combat, naval, air all function
- Economy / credits / storage cap: `src/game/sim/economy.test.ts`.
- Harvester cycle (seek → harvest → return → unload): `src/game/sim/harvester.test.ts`.
- Non-destructive production queue + incremental credit drip + hold-on-low-funds:
  `src/game/sim/production.test.ts`.
- Power grid + brownout scaling production/radar/defense: `economy.test.ts`
  (`brownoutFactor`) and `production.test.ts` (brownout slows the drip).
- Combat (acquire / LoS / cooldown / stances): `src/game/sim/combat.test.ts`;
  damage multiplier table + armor counters: `src/game/sim/damage.test.ts`;
  projectiles (hitscan/travel/splash): `src/game/sim/projectiles.test.ts`.
- Naval + air reachability and stats are validated by the data reachability
  checks (`src/game/data/index.test.ts`): ships (`naval-yard` → frigate /
  siege-cruiser) and aircraft (`airfield` → interceptor / talon) are buildable;
  the single deterministic tick handles all domains uniformly.

### [x] All 10 UX optimizations present (see `assets/UX_CHECKLIST.md`)
All ten are implemented and tested; see `assets/UX_CHECKLIST.md` for the item→
module→test table. Automated coverage: items 1–5, 7, 9, 10 have unit tests
(harvester self-defense, non-destructive queue, rally points, formations,
control groups, pause loop-gate, select-all-of-type + idle cycle, repair/sell +
alerts); items 6 and 8 have automated layout/difficulty tests plus a documented
`npm run dev` manual step. In-match hotkeys (A/S/G/D/R/K/E/H/P, Ctrl+1..9) are
wired in `src/game/modes/matchview.ts`.

### [x] AI builds, expands, defends, and attacks at all three difficulties
`src/game/ai/skirmish.test.ts` (headless) asserts the AI reaches its milestone
chain (deploy MCV → power → refinery → production building → trains units →
launches an attack), never issues an illegal command on easy/normal/hard, places
only legal buildings, and that easy/hard differ measurably (army + wave size).
`src/game/ai/ai.test.ts` covers the economy/military planners (reactive power,
defense building). Expansion (second refinery, extra power) is driven by
`src/game/ai/economy.ts`. Fog discipline (no omniscience) is enforced by
`src/game/ai/knowledge.ts#visibleEnemies` and the scout belief model.

### [x] No console errors during a full match; no runaway memory
- The headless e2e match (`e2e.test.ts`) runs thousands of ticks through the
  full runtime without throwing.
- **Runaway fixed (this feature):** building placement via the `placeBuilding`
  command was previously free + instant, which let the AI place *hundreds* of
  structures (observed 130+). It is now charged against the player's credits and
  rejected when unaffordable (`src/game/sim/step.ts`), so base sizes stay
  realistic (single digits early, bounded by economy and buildable space).
- **Effect cap:** in-flight projectiles are bounded by `MAX_PROJECTILES`
  (`src/game/sim/projectiles.ts`); the list is compacted every tick as shots
  impact, so it does not grow without bound.
- Render is view-only and reads world state each frame; no per-frame allocation
  of long-lived objects.

### [x] Zero EA-copyrighted assets; `assets/CREDITS.md` complete & accurate
All art is procedurally generated in-repo (`src/tools/genart/*`, 5 atlases) and
all audio is synthesized at runtime (`src/engine/audio/sfx.ts`); **no external
files are bundled**. `assets/CREDITS.md` records this ledger. A denylist test
(`src/game/data/index.test.ts` "trademark denylist") fails the build if any
trademarked term appears in a unit/building id or name, and
`src/game/campaign/campaign.test.ts` enforces the same for mission briefings.

### [x] Minimap, fog, selection, control groups, rally, pause all work
- Minimap layout + click/drag jump + attack pings: `src/engine/render/minimap.test.ts`.
- Fog of war reveal/visible/explored: `src/engine/map/fog.test.ts`; re-derived
  each tick from local vision in `src/game/modes/matchview.ts#revealFog`.
- Selection (click / box / same-kind): `src/engine/input/selection.test.ts`.
- Control groups (assign/recall/append/double-tap/prune): `src/engine/input/controlgroups.test.ts`.
- Rally points (stored + produced unit routes to them): `src/game/sim/ux-commands.test.ts`, `src/game/ui/commands.test.ts`.
- Pause (loop gate; AI frozen while paused): `src/engine/loop.test.ts`, wired in
  `matchview.ts#setPaused` + `src/main.ts`.

---

## Acceptance criteria

### [x] Headless end-to-end AI-vs-AI integration test
`src/game/modes/e2e.test.ts` — "reaches a decisive result within the sim-time
bound without throwing" (asymmetric Hard-vs-Easy matchup resolves decisively in
~2.3 sim-minutes, well inside the 10-minute bound) and a determinism companion
test.

### [x] QA checklist completed and recorded here; zero EA assets
This document; see the credits/denylist items above.

---

## Changes made during integration (FEAT-009)

All changes keep the golden rules: deterministic sim (`world.rng` only, no
`Math.random`/`Date.now`), render reads world only, all intent via `Command`,
balance values stay in `src/game/data`.

### Screen router (`src/main.ts`)
Confirmed complete and non-skeleton: Menu → Skirmish/Campaign → Match → Results,
with pause and quit-to-menu. Each match is a `MatchView` over a `MatchLike`
runtime; results surface over the frozen field; campaign wins persist
progression. No placeholder render remains (the real procedural atlas provider
is installed at startup).

### Single-tick order documented (`src/game/sim/step.ts`)
The fixed phase order is documented at the one `Sim.step` site:
`commands → production → movement → combat → projectiles → economy → death`, then
ore regrowth + tick counter. The comment also documents where the rest of the
frame runs relative to the step and why it is **not** inside the sim:
AI-think (throttled, command-producing) runs immediately before `sim.step()`;
the victory check runs immediately after; fog is re-derived view-side after the
step. This keeps the simulation deterministic and side-effect free.

### Economy correctness / balance (the key fix)
**Problem:** the `placeBuilding` command spawned buildings for free and instantly
(it never charged credits). Both the human HUD and the AI emit this command, so
the AI, placing one structure per throttled think, built runaway bases (130+
structures) and matches stalemated indefinitely (both sides out-teched any
attack). This was the root cause of non-decisive, extremely slow matches.

**Fix (targeted):**
1. `placeBuilding` in `src/game/sim/step.ts` now checks affordability + legality
   and **charges the full building cost**, rejecting (no-op) otherwise. The human
   HUD path (`matchview.ts#tryPlaceBuilding`) now submits the same command
   instead of calling `placeBuilding` directly, so both sides pay and all intent
   stays Command-driven.
2. AI spending reserve (`src/game/ai/index.ts`): the AI keeps a cash reserve
   before placing non-essential structures so its queued unit/harvester
   production (charged as a per-tick drip) never stalls on an empty treasury.
   Essential early-economy buildings (power → refinery → war factory) are exempt
   so the economy can bootstrap.
3. Starting harvester (`src/game/data/factions.ts`, and the AI bootstrap
   loadout): each faction now starts with its harvester alongside the MCV, so
   income begins on day one. Without it, "no credits → no harvester → no income"
   deadlocked the economy once buildings cost money.

**Effect:** matches now resolve. Asymmetric matchups (e.g. Hard vs Easy) end
decisively in ~2–7 sim-minutes; base sizes are realistic; the AI builds its full
tech tree (power, refinery, barracks, war factory, radar, tech lab, defenses).
Evenly-matched equal-difficulty 1v1s can still turtle to the time bound — a known
AI-aggression limitation, not a crash or runaway — so the e2e test uses an
asymmetric matchup. Tech trees and both superweapons remain reachable (enforced
by `src/game/data/index.test.ts`).

### Performance pass (`src/engine/render/world.ts`, `src/game/sim/projectiles.ts`)
- Viewport culling added for entities, projectiles and selection overlays (plus
  terrain + fog which were already culled), so a large battle only pays to draw
  what is on screen.
- Projectile list bounded by `MAX_PROJECTILES` and compacted each tick.
- The render loop uses a fixed-step accumulator with interpolation alpha; the sim
  advances at a deterministic 60 Hz regardless of frame rate. Fixing the
  free-building runaway also removed the pathological O(n²) cost of thousand-
  entity bases, keeping a 2-AI battle smooth.

### Save/load resumes a match identically
`src/game/sim/save.ts` (bumped to `SAVE_VERSION = 2`) now serializes the
previously-missing in-flight order state that lived in per-world maps:
combat stance + attack-move goals, movement re-path goals/stuck tracking, live
projectiles, factory rally points, and harvester scratch (current ore tile).
`src/game/sim/save.test.ts` adds a round-trip test that runs a real skirmish
mid-match, saves, deserializes into a fresh world, and steps **both** worlds 300
ticks in lockstep, asserting byte-identical state throughout — proving a
deterministic resume, not just an ECS snapshot. Pending deaths are intentionally
not stored: they are populated and drained within a single tick, so they are
always empty at a save boundary.

## How to verify
- `npm run build` — type-check + production bundle.
- `npm test` — full headless suite (328 tests), including the e2e AI-vs-AI match,
  the save/load lockstep resume, AI milestone/legality/difficulty checks, all 6
  campaign win/lose paths, data reachability + trademark denylist, and the UX
  item tests.
- `npm run genart` — regenerate atlases deterministically (no diff expected).
- `npm run dev` (serves on `:5173`) — manual playthrough for the view-only items
  (minimap ping flash, pause overlay, repair/sell/alert banners).
