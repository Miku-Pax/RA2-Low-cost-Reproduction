/**
 * Synthesized sound-effect registry.
 *
 * Every cue is a short, original WebAudio patch (oscillator and/or filtered
 * noise with an envelope). Nothing is sampled from any copyrighted source, so
 * the whole SFX set is license-clean by construction. The mixer resolves a
 * {@link CueName} to a {@link CueSpec} and {@link synthesize}s it onto the sfx
 * bus.
 *
 * The specs are plain data (frequencies, durations), which keeps them testable
 * and lets an offline pre-bake tool (`src/tools/gensfx`) render them to files
 * if pre-baked assets are ever preferred over runtime synthesis.
 */

/** Named cues bound to sim events by `src/game/audio/bindings.ts`. */
export type CueName =
  | "fire"
  | "impact"
  | "death"
  | "build-started"
  | "build-complete"
  | "low-power"
  | "insufficient-funds"
  | "under-attack"
  | "select"
  | "order";

/** One oscillator/noise layer with a simple AD envelope. */
export interface CueLayer {
  type: "sine" | "square" | "sawtooth" | "triangle" | "noise";
  /** Start frequency (Hz); ignored for noise. */
  freq: number;
  /** Optional end frequency for a linear sweep. */
  freqEnd?: number;
  /** Peak gain in [0, 1]. */
  gain: number;
  /** Attack seconds. */
  attack: number;
  /** Decay/release seconds (total layer length ~ attack + decay). */
  decay: number;
  /** Delay before this layer starts, seconds. */
  delay?: number;
  /** Low-pass cutoff for noise layers (Hz). */
  cutoff?: number;
}

export interface CueSpec {
  layers: CueLayer[];
}

/** The cue table. Kept compact and legible; tune frequencies here. */
export const CUES: Record<CueName, CueSpec> = {
  fire: {
    layers: [
      { type: "square", freq: 220, freqEnd: 120, gain: 0.3, attack: 0.001, decay: 0.08 },
      { type: "noise", freq: 0, gain: 0.25, attack: 0.001, decay: 0.05, cutoff: 2200 },
    ],
  },
  impact: {
    layers: [
      { type: "noise", freq: 0, gain: 0.35, attack: 0.001, decay: 0.18, cutoff: 1200 },
      { type: "triangle", freq: 90, freqEnd: 50, gain: 0.3, attack: 0.001, decay: 0.16 },
    ],
  },
  death: {
    layers: [
      { type: "sawtooth", freq: 160, freqEnd: 40, gain: 0.35, attack: 0.002, decay: 0.35 },
      { type: "noise", freq: 0, gain: 0.3, attack: 0.002, decay: 0.3, cutoff: 900 },
    ],
  },
  "build-started": {
    layers: [{ type: "sine", freq: 440, freqEnd: 560, gain: 0.25, attack: 0.01, decay: 0.12 }],
  },
  "build-complete": {
    layers: [
      { type: "sine", freq: 523, gain: 0.25, attack: 0.01, decay: 0.12 },
      { type: "sine", freq: 784, gain: 0.22, attack: 0.01, decay: 0.16, delay: 0.1 },
    ],
  },
  "low-power": {
    layers: [
      { type: "sine", freq: 160, freqEnd: 110, gain: 0.3, attack: 0.02, decay: 0.4 },
    ],
  },
  "insufficient-funds": {
    layers: [
      { type: "square", freq: 200, gain: 0.22, attack: 0.005, decay: 0.08 },
      { type: "square", freq: 150, gain: 0.22, attack: 0.005, decay: 0.12, delay: 0.1 },
    ],
  },
  "under-attack": {
    layers: [
      { type: "sawtooth", freq: 330, freqEnd: 220, gain: 0.3, attack: 0.01, decay: 0.25 },
      { type: "sawtooth", freq: 330, freqEnd: 220, gain: 0.28, attack: 0.01, decay: 0.25, delay: 0.3 },
    ],
  },
  select: {
    layers: [{ type: "triangle", freq: 660, gain: 0.18, attack: 0.002, decay: 0.06 }],
  },
  order: {
    layers: [{ type: "triangle", freq: 520, freqEnd: 680, gain: 0.18, attack: 0.002, decay: 0.08 }],
  },
};

/** Fill a buffer with deterministic pseudo-random noise (seeded, no Math.random). */
function fillNoise(buffer: AudioBuffer): void {
  const data = buffer.getChannelData(0);
  let s = 0x9e3779b9 >>> 0;
  for (let i = 0; i < data.length; i++) {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    data[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  }
}

/** Schedule one cue onto `destination` using the given context's clock. */
export function synthesize(ctx: BaseAudioContext, destination: AudioNode, spec: CueSpec): void {
  const now = ctx.currentTime;
  for (const layer of spec.layers) {
    const start = now + (layer.delay ?? 0);
    const end = start + layer.attack + layer.decay;
    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, start);
    gainNode.gain.linearRampToValueAtTime(layer.gain, start + layer.attack);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, end);
    gainNode.connect(destination);

    if (layer.type === "noise") {
      const length = Math.max(1, Math.ceil((layer.attack + layer.decay) * ctx.sampleRate));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      fillNoise(buffer);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      if (layer.cutoff) {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(layer.cutoff, start);
        src.connect(filter);
        filter.connect(gainNode);
      } else {
        src.connect(gainNode);
      }
      src.start(start);
      src.stop(end);
    } else {
      const osc = ctx.createOscillator();
      osc.type = layer.type;
      osc.frequency.setValueAtTime(layer.freq, start);
      if (layer.freqEnd !== undefined) {
        osc.frequency.linearRampToValueAtTime(layer.freqEnd, end);
      }
      osc.connect(gainNode);
      osc.start(start);
      osc.stop(end);
    }
  }
}
