# Task 16 — Integration, Balance Pass & Final QA

**Batch:** 4 (last). **Depends on:** everything.

## Goal
Wire all systems into a shippable whole, do a balance pass, and run a full QA
checklist so the game is "completely playable, with AI opponents, zero obvious
bugs" in the browser.

## Work
- `src/main.ts` screen router: Menu → Skirmish/Campaign → Match → Results, with
  pause/quit-to-menu. Replace the placeholder skeleton render.
- End-to-end wiring: ensure all systems run in a single sim tick order:
  commands → AI think (throttled) → production → movement → combat → projectiles
  → economy → death → fog → victory check. Document the tick order in a comment.
- Performance pass: cull rendering to viewport, cap projectile/effect counts,
  profile a 2-AI large battle; keep 60 Hz sim + smooth render.
- Balance pass: play/auto-sim matches; tune the `data` tables so no single unit
  dominates; verify tech trees and superweapons are reachable and meaningful.
- Save/load a skirmish mid-match and resume identically.

## Final QA checklist (must all pass)
- [ ] `npm run build` and `npm test` pass clean.
- [ ] Start→play→win and start→play→lose both reachable in skirmish vs AI.
- [ ] All 6 campaign missions winnable and losable.
- [ ] Economy, production queue, power, combat, naval, air all function.
- [ ] All 10 UX optimizations present (see `assets/UX_CHECKLIST.md`).
- [ ] AI builds, expands, defends, and attacks at all three difficulties.
- [ ] No console errors during a full match; no runaway memory.
- [ ] Zero EA-copyrighted assets; `assets/CREDITS.md` complete & accurate.
- [ ] Minimap, fog, selection, control groups, rally, pause all work.

## Acceptance criteria
- A headless end-to-end integration test runs a full AI-vs-AI skirmish to a
  decisive result within a sim-time bound without throwing.
- The QA checklist above is completed and recorded in `assets/QA_REPORT.md`.

## Verification
- `npm test` passes the integration suite; `npm run build` green; manual
  playthrough confirms the checklist.
