# Task 09 — Computer Opponent (Skirmish AI)

**Batch:** 3. **Depends on:** 01, 02, 05, 06, 07(commands), 03, 04.

## Goal
A competent skirmish AI that builds a base, expands economy, produces an army,
defends, and attacks — with Easy/Normal/Hard tiers. Emits only `Command`s.

## Files / modules to create
- `src/game/ai/index.ts` — `AiController` per contract; a throttled `think`.
- `src/game/ai/economy.ts` — keep harvesters alive/employed, build refineries,
  manage power (build power plants before brownout), expand when safe.
- `src/game/ai/build-order.ts` — faction build orders / tech progression;
  prioritize prerequisites; difficulty scales build speed handicap & army size.
- `src/game/ai/military.ts` — threat map, defense placement, army staging,
  attack waves on timers/economy thresholds, target selection, retreat.
- `src/game/ai/scout.ts` — send scouts, maintain a belief of enemy base location.

## Difficulty tiers
- **Easy:** slower cadence, smaller waves, no map-wide omniscience (relies on
  scouting + fog), light economy, forgiving.
- **Normal:** balanced; reacts to attacks; periodic pushes.
- **Hard:** faster build order, larger coordinated waves, better target focus,
  active defense, resource bonus allowed (document the handicap value).
- **No cheating by default on Easy/Normal** (respect fog + credits). Hard may use
  a modest, documented economy bonus — not unit vision cheats.

## Acceptance criteria
- In a headless scripted skirmish (no renderer), the AI: deploys its MCV, builds
  power + refinery + barracks/factory, produces units, and launches at least one
  attack within a bounded sim-time window (integration test with a fast sim).
- AI never issues illegal commands (placement/affordability respected).
- Difficulty tiers measurably differ (e.g. army size / first-attack time) in a
  test harness.

## Verification
- `npm test` passes `src/game/ai/*.test.ts` including a headless skirmish
  integration test that runs the sim for N ticks and asserts AI milestones.
- `npm run build` green.
