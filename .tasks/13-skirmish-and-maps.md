# Task 13 — Skirmish Mode, Maps & Win/Lose

**Batch:** 4. **Depends on:** 01–09, 11, 12.

## Goal
A full skirmish flow: main menu → setup (faction, difficulty, map, starting
credits) → match → victory/defeat → back to menu. Plus a set of balanced maps.

## Files / modules to create
- `src/game/modes/skirmish.ts` — match bootstrap: create world, place start
  locations (MCV + a few units per player), attach AI controllers, set victory
  conditions (destroy all enemy structures OR surrender).
- `src/game/modes/victory.ts` — track defeat (no buildings + no MCV/production),
  declare winner, emit `matchOver`.
- `src/game/ui/menu.ts` — main menu + skirmish setup screen + results screen
  (DOM overlay), wired to `main.ts` screen router.
- `src/game/data/maps/` — at least 4 skirmish maps (2–4 players): balanced ore
  fields, symmetric start spots, choke points, water lanes for naval.

## Acceptance criteria
- From the menu a player can configure and start a skirmish and reach a
  win/lose screen by destroying or losing all structures.
- Maps load, have reachable ore for every start spot, and pass a connectivity
  check (each start can path to the center).
- At least one map supports naval units (water regions present & passable).

## Verification
- `npm test` passes `src/game/modes/*.test.ts` (victory logic + map validation).
- `npm run build` green; manual full-match playthrough vs AI in dev.
