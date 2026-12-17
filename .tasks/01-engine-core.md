# Task 01 — Engine Core (ECS, RNG, math, world, save/load)

**Batch:** 1 (foundation). **Parallelizable:** yes, but land first if serialized.
**Depends on:** scaffold + `src/engine/types.ts` + `10-interface-contracts.md`.

## Goal
Provide the deterministic simulation backbone every other system plugs into.

## Files / modules to create
- `src/engine/math/vec.ts` — Vec2 ops (add, sub, scale, len, normalize, dist).
- `src/engine/math/rng.ts` — seeded PRNG (`Rng` with `next()`, `int(n)`,
  `range(a,b)`, `pick(arr)`). Use a mulberry32/xorshift; MUST be deterministic.
- `src/engine/math/grid.ts` — tile/world conversions, Bresenham line, neighbors.
- `src/engine/ecs/index.ts` — `Ecs` per the contract. Dense-ish component maps
  keyed by `EntityId`; `query` returns ids having all components.
- `src/game/sim/world.ts` — `World` factory wiring ecs+rng+map+players+events.
- `src/game/sim/commands.ts` — `Command` union + `submit`/drain queue.
- `src/game/sim/eventbus.ts` — tiny typed pub/sub for sim events
  (`entityDied`, `buildingPlaced`, `creditsChanged`, etc.).
- `src/game/sim/save.ts` — `SaveGame` serialize/deserialize round-trip.

## Acceptance criteria
- `Rng` with the same seed produces an identical sequence (unit test).
- `Ecs` create/add/get/has/remove/destroy/query all covered by unit tests;
  destroying an entity removes it from all queries.
- A `World` can be created, run N empty ticks deterministically, serialized and
  deserialized to an identical state (deep-equal snapshot test).
- No use of `Math.random` or `Date.now` inside sim/engine (grep check in test).

## Verification
- `npm test` passes new tests in `src/engine/**/*.test.ts` and
  `src/game/sim/**/*.test.ts`.
- `npm run build` stays green.

## Interface contract notes
Implement exactly the `Ecs`, `World`, `Command`, `SaveGame` shapes from
`10-interface-contracts.md`. Do not add game content here.
