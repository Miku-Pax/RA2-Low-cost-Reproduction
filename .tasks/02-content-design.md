# Task 02 — Content Design (factions, units, buildings, tech tree, balance)

**Batch:** 1 (schema) + 3 (final values). **Depends on:** data schema in
`10-interface-contracts.md`.

## Goal
Author the data tables that define the two factions, their units/buildings,
tech tree, and first-pass balance. **All names original** (no trademarks).

## Files / modules to create
- `src/game/data/schema.ts` — the `UnitDef`/`BuildingDef`/`WeaponDef` types and
  the `damageMultiplier[DamageKind][ArmorKind]` table (from contract).
- `src/game/data/units.ts` — unit definitions keyed by id.
- `src/game/data/buildings.ts` — building definitions keyed by id.
- `src/game/data/factions.ts` — faction → starting units, build tree roots.
- `src/game/data/index.ts` — registry + lookup helpers + validation
  (`validateData()` asserts every prereq/sprite key resolves).

## Faction & content plan (original names; genre-standard roles)

Two factions: **Allies** (Western Pact / blue) and **Soviets** (Red Union / red).
Roles mirror the classic lineup so the *feel* is familiar; names are original.

### Shared economy/base
- Construction Yard (deployed from a mobile "Base Crawler" MCV-equivalent).
- Power Plant / Advanced Power Plant.
- Ore Refinery + Harvester + Silo.
- Barracks (infantry), War Factory (vehicles), Radar/Comm, Tech/Lab.
- Repair Bay, Service Depot, Walls, base defenses.

### Allies (sample — expand to ~10 units + ~10 buildings)
- Infantry: Rifleman, Combat Engineer, Rocketeer (jump infantry), Marksman
  (sniper), Field Medic, Guardian GI (deployable, from expansion era).
- Vehicles: Scout Buggy, Light Tank ("Hunter"), Siege Chopper-equiv is Soviet;
  Allied: "Mirage" ambush tank-equiv ("Phantom"), Multigunner IFV-equiv
  ("Escort APC"), Chrono-miner-equiv harvester ("Warp Harvester").
- Air/Sea: Fighter ("Interceptor"), Dolphin-equiv ("Sonic Diver"),
  Destroyer-equiv ("Frigate"), Aircraft Carrier-equiv ("Flattop").
- Defenses/tech: Pillbox ("Bunker"), Gap Generator-equiv ("Veil Tower"),
  Prism Tower-equiv ("Beam Spire"), Chronosphere-equiv superweapon
  ("Rift Gate"), Weather control-equiv ("Storm Array").

### Soviets (sample — expand similarly)
- Infantry: Conscript, Combat Engineer, Rocket Trooper ("Flak Trooper"),
  Flamethrower ("Pyro"), Attack-dog-equiv ("War Hound"), Desolator-equiv
  ("Irradiator", expansion era).
- Vehicles: Scout, Heavy Tank ("Mammoth-equiv" → "Behemoth"), Rhino-equiv
  ("Rhombus MBT"), Apocalypse-equiv ("Doomhammer"), Terror-drone-equiv
  ("Spider Drone"), Harvester ("Ore Crawler"), Tesla-tank-equiv ("Arc Tank").
- Air/Sea: Kirov-equiv airship ("Zeppelin Bomber"), MiG-equiv ("Talon"),
  Dreadnought-equiv ("Siege Cruiser"), Typhoon sub-equiv ("Lurker").
- Defenses/tech: Sentry Gun ("Flak Cannon"), Tesla Coil-equiv ("Arc Tower"),
  Iron Curtain-equiv superweapon ("Aegis Field"), Nuke-equiv ("Atlas Missile").

> This is a design menu. Implementation target for v1: **~8–10 units + ~8–10
> buildings per faction** to keep art scope sane. Mark extras as "stretch".

## Balance first-pass guidance
- Credits economy: harvester load ~ 20–25 units of ore → ~700 credits per full
  load; refinery process time ~ few seconds. Starting credits ~10000.
- Rock-paper-scissors: infantry < vehicles < defense; AP beats heavy armor, HE
  beats light/infantry, small-arms beats infantry only. Fill the
  `damageMultiplier` table so counters are legible.
- Power: production/defense require power; low power slows production & disables
  radar (classic brownout behavior).

## Acceptance criteria
- `validateData()` passes: every `prereq` id, `sprite` key, and `weapon` resolves.
- Each faction has a complete, buildable tech tree from Construction Yard to a
  superweapon (every building reachable via prereqs).
- A unit test asserts tree reachability and no orphan defs.
- No trademarked names present (reviewer check against a denylist comment).

## Verification
- `npm test` passes `src/game/data/*.test.ts` (validation + reachability).
- `npm run build` green.
