# Task 14 — Campaign (3 Missions per Faction)

**Batch:** 4. **Depends on:** 13 (match infra), 09 (AI), 01–08, 11, 12.

## Goal
A scripted campaign: 3 Allied + 3 Soviet missions with objectives, triggers,
reinforcements, and text briefings. Original story/world (no EA lore or names).

## Files / modules to create
- `src/game/campaign/triggers.ts` — trigger/condition/action system driven by
  the event bus: conditions (timer, area-entered, unit/building destroyed, all-
  objectives-complete, credits reached) → actions (spawn, reveal, message,
  reinforce, win, lose, set objective complete).
- `src/game/campaign/mission.ts` — mission descriptor: map, starting forces,
  objectives list, trigger set, briefing text, intro camera.
- `src/game/campaign/allies/{m1,m2,m3}.ts` — three Allied missions, escalating:
  1) small combat/escort tutorial-ish, 2) base-build + defend, 3) full assault
  with a tech objective/superweapon.
- `src/game/campaign/soviets/{m1,m2,m3}.ts` — three Soviet missions, mirrored
  pacing with faction-flavored objectives.
- `src/game/ui/briefing.ts` — briefing screen + in-mission objective tracker +
  mission success/fail screens; campaign progression (unlock next mission).

## Acceptance criteria
- Each mission loads, shows a briefing, lists objectives, and can be won by
  satisfying them and lost by the fail condition (scripted test per mission).
- Triggers fire exactly once where intended; reinforcements arrive; objective
  completion flips the win state.
- Campaign progression persists (localStorage) so completed missions unlock.

## Verification
- `npm test` passes `src/game/campaign/*.test.ts` (each mission's win & lose
  paths via a headless scripted run).
- `npm run build` green; manual play of at least mission 1 of each faction.
