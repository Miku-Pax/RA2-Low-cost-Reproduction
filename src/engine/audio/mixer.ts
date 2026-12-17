/**
 * WebAudio mixer: a master gain feeding separate `sfx` and `music` gain nodes.
 *
 *     [sfx sources] -> sfxGain ->\
 *                                 masterGain -> destination
 *     [music source] -> musicGain ->/
 *
 * Browsers block audio until a user gesture, so the context starts suspended
 * and {@link Mixer.resume} (called on the first click/keypress) resumes it. The
 * mixer exposes per-bus volume and a global mute, and plays synthesized SFX
 * (see `sfx.ts`) so every sound is original and license-clean.
 *
 * The mixer is created lazily and guards against a missing `AudioContext`
 * (e.g. under Vitest/jsdom-less Node), where it becomes a silent no-op that
 * still honours the volume/mute API. Tests that need to assert event->cue
 * wiring use a mock implementing {@link SfxPlayer} instead.
 */

import { CUES, synthesize, type CueName } from "./sfx";

/** Minimal surface the audio bindings depend on (mockable in tests). */
export interface SfxPlayer {
  /** Play a named sound cue once. */
  play(cue: CueName): void;
}

/** The three mix buses. */
export type Bus = "master" | "sfx" | "music";

type AudioCtor = typeof AudioContext;

function audioContextCtor(): AudioCtor | undefined {
  const w = globalThis as unknown as {
    AudioContext?: AudioCtor;
    webkitAudioContext?: AudioCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext;
}

export class Mixer implements SfxPlayer {
  private ctx?: AudioContext;
  private masterGain?: GainNode;
  private sfxGain?: GainNode;
  private musicGain?: GainNode;
  private resumed = false;

  private readonly volumes: Record<Bus, number> = { master: 0.8, sfx: 0.9, music: 0.5 };
  private muted = false;

  /** True when a real WebAudio graph is available (false in headless Node). */
  readonly available: boolean;

  constructor() {
    const Ctor = audioContextCtor();
    this.available = Ctor !== undefined;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.masterGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.musicGain = this.ctx.createGain();
    this.sfxGain.connect(this.masterGain);
    this.musicGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);
    this.applyGains();
  }

  /** Resume the context after a user gesture (browsers require this). */
  async resume(): Promise<void> {
    if (!this.ctx || this.resumed) return;
    try {
      await this.ctx.resume();
      this.resumed = true;
    } catch {
      // Ignore: some environments reject resume() without a live gesture.
    }
  }

  /** Attach one-shot gesture listeners that resume audio on first interaction. */
  attachAutoResume(target: EventTarget = globalThis as unknown as EventTarget): void {
    if (!this.available) return;
    const handler = (): void => {
      void this.resume();
      target.removeEventListener("pointerdown", handler);
      target.removeEventListener("keydown", handler);
      target.removeEventListener("touchstart", handler);
    };
    target.addEventListener("pointerdown", handler);
    target.addEventListener("keydown", handler);
    target.addEventListener("touchstart", handler);
  }

  /** Set a bus volume in [0, 1]. */
  setVolume(bus: Bus, value: number): void {
    this.volumes[bus] = Math.max(0, Math.min(1, value));
    this.applyGains();
  }

  getVolume(bus: Bus): number {
    return this.volumes[bus];
  }

  /** Mute or unmute all output. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGains();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private applyGains(): void {
    if (!this.masterGain || !this.sfxGain || !this.musicGain) return;
    const t = this.ctx!.currentTime;
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volumes.master, t);
    this.sfxGain.gain.setValueAtTime(this.volumes.sfx, t);
    this.musicGain.gain.setValueAtTime(this.volumes.music, t);
  }

  /** Play a synthesized SFX cue once through the sfx bus. */
  play(cue: CueName): void {
    if (!this.ctx || !this.sfxGain) return;
    if (this.ctx.state !== "running") return; // honour autoplay policy
    const spec = CUES[cue];
    if (!spec) return;
    synthesize(this.ctx, this.sfxGain, spec);
  }
}

/** Create a mixer and wire first-gesture auto-resume. */
export function createAudio(target?: EventTarget): Mixer {
  const mixer = new Mixer();
  mixer.attachAutoResume(target);
  return mixer;
}
