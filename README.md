# Red Tide

A browser-based real-time strategy game that recreates the feel of a classic 2D
base-building RTS: economy, construction, production queues, combat, unit
control, campaign and skirmish vs AI. Two factions (Allies vs Soviets).

**All art, audio, names, and content are original or CC0.** No EA / Red Alert
copyrighted assets are used. Genre, mechanics, and UI layout follow the classics
(not copyrightable); every sprite, sound, and name is original.

## Tech stack
- TypeScript (strict) + Vite + HTML5 Canvas 2D (no game engine).
- Vitest for headless logic tests.
- Deterministic fixed-timestep simulation; all intent flows through commands.

## Develop
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm test           # headless unit/integration tests
```

## Project layout
See `.tasks/00-overview.md` for the full architecture, `.tasks/10-interface-
contracts.md` for the frozen cross-system interfaces, and the numbered task
files for each subsystem's spec.
