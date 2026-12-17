# UX Optimization Checklist (Task 15)

Each of the ten community-requested quality-of-life optimizations from
`.tasks/15-ux-optimizations.md`, with where it lives and how it is verified.
Logic-testable items (1, 2, 3, 4, 5, 7, 9, 10) have automated tests; the rest
have a manual dev-build step. Run `npm test` for the automated checks and
`npm run dev` (serves on `:5173`) for the manual ones.

| # | Optimization | Owning module(s) | Verification |
|---|--------------|------------------|--------------|
| 1 | Harvester self-defense / auto-evade | `src/game/sim/harvester.ts` | Automated: `src/game/sim/harvester.test.ts` (flee toward refinery + armed return-fire). |
| 2 | Non-destructive build queue (holds on low funds, resumes, parallel per-queue) | `src/game/sim/production.ts` | Automated: `src/game/sim/production.test.ts` (progress persists, hold on insufficient funds, cancel refunds spent). |
| 3 | Adjustable rally points + shift waypoints + context right-click | `src/game/ui/commands.ts`, `src/game/sim/production.ts` (`setRallyPoint`/`rallyPoint`), `src/game/sim/step.ts` (`setRally` handler) | Automated: `src/game/ui/commands.test.ts` (rally/context mapping), `src/game/sim/ux-commands.test.ts` ("rally points" — stored point + produced unit moves toward it). |
| 4 | Formation / group move settling to distinct tiles | `src/game/sim/movement.ts`, `src/engine/pathfinding/avoidance.ts` | Automated: `src/game/sim/movement.test.ts` (formation spreads to distinct tiles, group pacing). |
| 5 | Robust control groups (Ctrl+1..9 assign, tap recall, double-tap center, auto-prune, shift append) | `src/engine/input/controlgroups.ts`, wired in `src/game/modes/matchview.ts` | Automated: `src/engine/input/controlgroups.test.ts`. |
| 6 | Minimap overview + click/drag jump (fog-respecting blips) + attack pings flashing | `src/engine/render/minimap.ts` (`Minimap`, `AttackPings`), wired in `src/game/modes/matchview.ts` | Automated: `src/engine/render/minimap.test.ts` (layout math, click-to-camera, `AttackPings` record/expire/filter). Manual: `npm run dev` — take damage and watch the red ping flash on the minimap. |
| 7 | Pause (single-player) with overlay; AI frozen while paused | `src/main.ts` + loop gate in `src/game/modes/matchview.ts` (`setPaused`), `pause` command accepted sim-side | Automated: `src/engine/loop.test.ts` (loop gate). Manual: `npm run dev` — press `P` or the HUD Pause button; the field freezes, HUD still interactive. |
| 8 | AI difficulty selection (honest tiers) | `src/game/ui/menu.ts`, `src/game/ai/*` | Automated: `src/game/ai/skirmish.test.ts` (easy/normal/hard differ measurably), `src/game/ui/menu.test.ts` (difficulty wired into config). |
| 9 | Select-all-of-type (double-click) + idle-harvester / idle-unit cycle hotkey | `src/engine/input/selection.ts` (`pickSameKindOnScreen`), `src/engine/input/idle.ts` (`nextIdleUnit`), keys `E` (idle unit) / `H` (idle harvester) in `src/game/modes/matchview.ts` | Automated: `src/engine/input/selection.test.ts` (same-kind pick), `src/engine/input/idle.test.ts` (idle detection, cycle + wrap, harvesters-only filter). |
| 10 | Repair & sell affordances + power/funds/under-attack alerts | `src/game/sim/repair.ts` (`toggleRepair`/`sellBuilding`/`sellRefund`), HUD alerts in `src/game/ui/hud.ts` (`raiseAlert`), alert wiring in `src/game/modes/matchview.ts` | Automated: `src/game/sim/repair.test.ts` (sell refund amount, repair toggle/heal/charge/pause), `src/game/sim/ux-commands.test.ts` (`setStance`/`sellBuilding`/`toggleRepair` commands). Manual: `npm run dev` — key `R` toggles repair on the selection, `K` sells the selected building, and low-power/insufficient-funds/under-attack banners appear in the sidebar. |

## In-match hotkeys added for these optimizations

| Key | Action |
|-----|--------|
| `A` then click | Attack-move |
| `S` | Stop |
| `G` / `Shift+G` | Guard stance / Hold-fire stance |
| `D` | Aggressive (default) stance |
| `R` | Toggle repair on the selection |
| `K` | Sell the selected building (partial refund) |
| `E` | Cycle to the next idle unit |
| `H` | Cycle to the next idle harvester |
| `P` | Pause |
| `Ctrl+1..9` / `1..9` | Assign / recall control group (double-tap to center) |

## Notes on stances (UX item 10 companion)

Stances enter the sim as the additive `setStance` command (see the extension
note in `.tasks/10-interface-contracts.md`). `aggressive` auto-acquires,
`guard` fires only within range without chasing, and `holdFire` fires only at an
explicit attack target. Behaviour is covered by `src/game/sim/combat.ts` and the
stance command path in `src/game/sim/ux-commands.test.ts`.
