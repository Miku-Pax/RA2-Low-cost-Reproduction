# Task 04 — Pathfinding (A*, flow fields, local avoidance)

**Batch:** 1. **Parallelizable:** yes. **Depends on:** `GameMap` contract (can
stub a `GameMap` in tests; do not block on Task 03 landing).

## Goal
Robust movement: single-unit A*, group flow-fields, and a local-avoidance helper
used by the movement system so units don't pile up or clip through each other.

## Files / modules to create
- `src/engine/pathfinding/astar.ts` — tile-space A* with 8-neighbour movement,
  diagonal cost, no corner-cutting through blocked tiles; returns world-space
  waypoint list or `null`.
- `src/engine/pathfinding/flowfield.ts` — Dijkstra/BFS integration field +
  per-tile direction field toward a goal, for moving large selections cheaply.
- `src/engine/pathfinding/avoidance.ts` — `steer(entity, neighbors, desiredDir)`
  returning a blended direction (path-follow + separation + obstacle push).
- `src/engine/pathfinding/index.ts` — `Pathfinder` facade per contract.

## Acceptance criteria
- A* finds a shortest path around an obstacle wall; returns `null` when blocked.
- A* never cuts a corner between two diagonally-adjacent blocked tiles.
- Flow field points every reachable tile toward the goal (spot-check tests).
- Avoidance produces non-degenerate steering when neighbors crowd a unit (unit
  test on the vector math, no rendering needed).
- Pathfinding is deterministic (ties broken by a stable rule, not RNG).

## Verification
- `npm test` passes `src/engine/pathfinding/*.test.ts`.
- `npm run build` green.

## Notes
Keep pathfinding pure/stateless w.r.t. the world; it takes a `GameMap`-like
passability query. The movement system (Task 05/07 boundary) calls `avoidance`
each tick. Target: a few hundred moving units at 60 Hz without stutter.
