# Task 12 — Audio (SFX & Music)

**Batch:** 3. **Depends on:** 08 (event hooks), 06 (combat events), 05 (economy
events).

## Goal
Original or CC0 sound effects and background music, wired to sim events, with a
mixer (master/sfx/music volumes, mute) and EVA-style unit acknowledgements —
all **original wording/voice**, never EA audio.

## Approach
- Prefer **synthesized SFX** generated in-repo via the WebAudio API (deterministic
  oscillator/noise-based blips: fire, explosion, build complete, select/move
  acks, low-power/low-funds alerts). This guarantees originality.
- Music: original short loops (procedural or hand-made) OR CC0 tracks recorded in
  `assets/CREDITS.md`. No copyrighted tracks.

## Files / modules to create
- `src/engine/audio/mixer.ts` — WebAudio graph: master → {sfx, music} gain nodes;
  volume/mute; respects browser autoplay (resume on first user gesture).
- `src/engine/audio/sfx.ts` — registry + `play(key)`; positional attenuation by
  distance from camera (optional).
- `src/game/audio/bindings.ts` — subscribe to the event bus: fire, impact,
  death, build-started/complete, low-power, insufficient-funds, under-attack,
  unit selected/ordered acknowledgements.
- `src/tools/gensfx/` — scripts to synthesize/export sfx if pre-baked files are
  preferred over runtime synthesis.

## Acceptance criteria
- A fire event plays a shot sound; "build complete" plays its cue (wired through
  the event bus, test via a mock mixer capturing `play(key)` calls).
- Mixer volume/mute changes take effect; audio starts only after a user gesture.
- `assets/CREDITS.md` lists every audio asset's license; zero EA audio.

## Verification
- `npm test` passes `src/game/audio/*.test.ts` (event→play mapping via mock).
- `npm run build` green; manual check in dev that sounds fire.
