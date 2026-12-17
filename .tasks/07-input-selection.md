# Task 07 — Input, Selection, Control Groups & Commands

**Batch:** 2. **Depends on:** 01 (commands), 08 (camera, for screen↔world) —
coordinate the `Camera` interface; it can be stubbed until 08 lands.

## Goal
Translate mouse/keyboard into the `Command` stream. Implement selection,
control groups, rally points, waypoints, and command stances.

## Files / modules to create
- `src/engine/input/pointer.ts` — pointer + keyboard capture, drag-box select,
  edge/keyboard camera pan, zoom.
- `src/engine/input/selection.ts` — current selection set; single/box/double-
  click (select all of type on screen); add/subtract with shift.
- `src/engine/input/controlgroups.ts` — Ctrl+1..9 assign, 1..9 recall, double-
  tap to center camera on group.
- `src/game/ui/commands.ts` — map gestures to `Command`s: left-click select,
  right-click move/attack/harvest/repair (context-sensitive), attack-move key,
  stop/guard/hold-fire, shift to queue waypoints, set rally on a building.

## Acceptance criteria (logic-testable where possible)
- Box select picks exactly the owned, selectable units inside the rect.
- Control group assign/recall round-trips; dead units are pruned from groups.
- Right-click on enemy issues `attack`; on ground issues `move`; on ore with a
  harvester selected issues a harvest/move; shift queues multiple waypoints.
- Setting a rally point emits `setRally` and newly produced units move to it.

## Verification
- `npm test` passes `src/engine/input/*.test.ts` and `src/game/ui/commands.test.ts`
  (selection math + command mapping tested without a real DOM where feasible;
  use jsdom-style stubs or pure functions for the mapping).
- `npm run build` green.
