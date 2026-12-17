# Task 06 — Combat, Weapons, Projectiles & Damage

**Batch:** 2. **Depends on:** 01, 03, 04, 02.

## Goal
Weapons, targeting, projectiles, the armor/damage-type multiplier model, death,
wreckage, and auto-acquire behavior.

## Files / modules to create
- `src/game/sim/combat.ts` — targeting & firing: acquire targets in range,
  respect line-of-sight, cooldowns, attack-move, guard, and hold-fire stances.
- `src/game/sim/projectiles.ts` — projectile entities: hitscan/bullet/shell/
  missile/beam; travel, impact, splash radius.
- `src/game/sim/damage.ts` — `applyDamage(target, amount, DamageKind)` using the
  `damageMultiplier[DamageKind][ArmorKind]` table; clamps hp; emits
  `entityDied`; veterancy hook (optional stretch).
- `src/game/sim/death.ts` — on death: remove entity, spawn optional wreck/debris
  event, award veterancy/score, trigger mission hooks via event bus.

## Acceptance criteria
- Damage respects the multiplier table (AP vs heavy > HE vs heavy, etc.).
- A unit auto-acquires an enemy in range and stops firing when it dies/leaves.
- Splash damages all entities within `splashTiles` of impact, friendly-fire per
  config.
- Attack-move: units advance toward a point but engage enemies encountered.
- Death removes the entity from all ECS queries and fires `entityDied` once.

## Verification
- `npm test` passes `src/game/sim/combat.test.ts`, `projectiles.test.ts`,
  `damage.test.ts`, `death.test.ts`.
- `npm run build` green.
