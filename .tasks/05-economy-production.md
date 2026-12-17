# Task 05 — Economy, Harvesting & Production

**Batch:** 2. **Depends on:** 01 (ecs/world/commands), 03 (map/resources),
04 (pathfinding), 02 (data schema + values).

## Goal
The build-and-economy core: resources, refineries, harvesters, power, and the
construction/production queue that turns credits into units and buildings.

## Files / modules to create
- `src/game/sim/economy.ts` — credits per player; refinery deposit; silo
  storage cap; power produced/consumed and brownout effects.
- `src/game/sim/harvester.ts` — harvester state machine: seek ore → fill →
  return to nearest refinery → deposit → repeat; uses pathfinding; respects
  `capacity`. Include the **self-defense / auto-evade** optimization
  (see 15-ux). 
- `src/game/sim/production.ts` — per-building production queue with:
  - credits drained over build time (classic incremental charge),
  - queue that does NOT lose progress when you queue more items,
  - hold/resume on insufficient funds, cancel with refund,
  - building placement validation (footprint fits, adjacency to existing base,
    on buildable terrain, within build radius of Construction Yard).
- `src/game/sim/movement.ts` — applies paths + `avoidance` each tick; arrival,
  blocked re-path, formation offsets for group moves.

## Acceptance criteria
- A harvester completes a full cycle and credits increase by the expected amount.
- Power deficit triggers brownout: production slows, radar/defense behavior per
  data (unit-tested with a scripted world).
- Queuing a 2nd unit while the 1st builds does not reset progress; cancel refunds
  the spent fraction; insufficient funds pauses, not drops, the item.
- Illegal building placement is rejected; legal placement spawns the building.
- Movement: a group ordered to a point arrives in formation without permanent
  overlap (positions settle to distinct tiles).

## Verification
- `npm test` passes `src/game/sim/economy.test.ts`,
  `harvester.test.ts`, `production.test.ts`, `movement.test.ts`.
- `npm run build` green.
