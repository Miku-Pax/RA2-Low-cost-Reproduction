# Task 15 — Positive UX Optimizations (community-requested, consensus fixes)

**Batch:** 4 (several hooks land earlier in 05/07/08). **Depends on:** 05, 07, 08.

## Goal
Implement a curated set of quality-of-life improvements that the classic-RTS
community widely asked for and that have well-established, non-controversial
solutions. These are **positive, opt-in-friendly** changes that do not alter the
core feel. Each item below cites the common complaint and the accepted fix.

## Included optimizations (all must be implemented)
1. **Harvester self-defense / auto-evade.** Complaint: idle/defenseless
   harvesters get picked off and stall economy. Fix: harvesters flee hostiles
   toward the nearest refinery and (if armed in data) return fire; auto-retask
   to a safe ore field. (Hook lives in `harvester.ts`, Task 05.)
2. **Non-destructive build queue.** Complaint: queuing/placing interactions lose
   progress. Fix: queue persists progress, holds on low funds, resumes; parallel
   per-queue (buildings vs units) like the classics. (Task 05.)
3. **Adjustable rally points + waypoints.** Right-click a building to set/clear
   rally; shift-click to chain waypoints for units and new production. (Task 07.)
4. **Formation / group move.** Selections move as a cohesive group (slowest-unit
   pacing optional toggle) and spread to distinct tiles on arrival instead of
   stacking. (Tasks 04 avoidance + 05 movement + 07 command.)
5. **Robust control groups.** Ctrl+1..9 assign, tap recall, double-tap center;
   groups auto-prune dead units; append with shift. (Task 07.)
6. **Minimap overview + jump.** Click/drag minimap to move camera; enemy/ally
   blips respect fog; attack pings flash on the minimap. (Task 08.)
7. **Pause (single-player).** Space toggles a true sim pause with an overlay;
   commands can still be previewed; AI frozen while paused. (Task 01 cmd +
   loop gate + Task 08 overlay.)
8. **AI difficulty selection** with honest (mostly non-cheating) tiers. (Task 09.)
9. **Select-all-of-type / idle-harvester & idle-unit hotkeys.** Double-click
   selects same-type on screen; a hotkey cycles idle harvesters/units. (Task 07.)
10. **Repair & sell affordances, power warnings.** Clear low-power/low-funds/
    under-attack alerts; one-click repair toggle; sell building for partial
    refund. (Tasks 05 + 08.)

## Scope discipline
Do NOT add features outside this list without flagging. No pay-to-win, no
asymmetry that breaks balance, no changes that contradict the classic feel.

## Acceptance criteria
- Each of the 10 items is demonstrably present: covered by a unit/integration
  test where logic-testable (1,2,3,4,5,7,9,10) and by a manual dev checklist for
  the rest. Provide `assets/UX_CHECKLIST.md` enumerating how each is verified.

## Verification
- `npm test` passes the UX-related tests across the owning modules.
- `npm run build` green; manual pass against `UX_CHECKLIST.md`.
