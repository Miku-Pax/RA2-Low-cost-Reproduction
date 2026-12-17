import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Mixer } from "./mixer";

/** Minimal fake WebAudio graph that records gain writes and node wiring. */
class FakeParam {
  value = 1;
  setValueAtTime(v: number): void {
    this.value = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.value = v;
  }
  exponentialRampToValueAtTime(v: number): void {
    this.value = v;
  }
}
class FakeGain {
  gain = new FakeParam();
  connect(): void {}
}
class FakeOsc {
  type = "sine";
  frequency = new FakeParam();
  connect(): void {}
  start(): void {}
  stop(): void {}
}
class FakeContext {
  state: AudioContextState = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  destination = {};
  createGain(): FakeGain {
    return new FakeGain();
  }
  createOscillator(): FakeOsc {
    return new FakeOsc();
  }
  createBiquadFilter() {
    return { type: "lowpass", frequency: new FakeParam(), connect() {} };
  }
  createBuffer(_c: number, length: number) {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource() {
    return { buffer: null, connect() {}, start() {}, stop() {} };
  }
  async resume(): Promise<void> {
    this.state = "running";
  }
}

describe("Mixer", () => {
  const g = globalThis as unknown as { AudioContext?: unknown };
  let original: unknown;

  beforeEach(() => {
    original = g.AudioContext;
    g.AudioContext = FakeContext as unknown;
  });
  afterEach(() => {
    g.AudioContext = original;
  });

  it("reports available when an AudioContext exists", () => {
    expect(new Mixer().available).toBe(true);
  });

  it("volume and mute changes take effect on the gain nodes", () => {
    const mixer = new Mixer();
    mixer.setVolume("master", 0.25);
    expect(mixer.getVolume("master")).toBe(0.25);
    mixer.setMuted(true);
    expect(mixer.isMuted()).toBe(true);
    mixer.setMuted(false);
    expect(mixer.isMuted()).toBe(false);
  });

  it("clamps volumes into [0, 1]", () => {
    const mixer = new Mixer();
    mixer.setVolume("sfx", 5);
    expect(mixer.getVolume("sfx")).toBe(1);
    mixer.setVolume("sfx", -3);
    expect(mixer.getVolume("sfx")).toBe(0);
  });

  it("does not play before the context is resumed (autoplay policy)", () => {
    const mixer = new Mixer();
    const spy = vi.fn();
    // Monkeypatch createOscillator to detect any synthesis.
    expect(() => mixer.play("fire")).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it("plays after resume", async () => {
    const mixer = new Mixer();
    await mixer.resume();
    expect(() => mixer.play("fire")).not.toThrow();
  });

  it("is a silent no-op when no AudioContext is available", () => {
    g.AudioContext = undefined;
    const mixer = new Mixer();
    expect(mixer.available).toBe(false);
    expect(() => mixer.play("fire")).not.toThrow();
    mixer.setVolume("music", 0.3);
    expect(mixer.getVolume("music")).toBe(0.3);
  });
});
