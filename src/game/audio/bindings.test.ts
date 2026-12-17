import { describe, it, expect } from "vitest";
import { TypedEventBus } from "../sim/eventbus";
import type { SfxPlayer } from "../../engine/audio/mixer";
import type { CueName } from "../../engine/audio/sfx";
import { bindAudio, UNDER_ATTACK_COOLDOWN_MS } from "./bindings";

/** A mock mixer that records every cue it is asked to play. */
class MockMixer implements SfxPlayer {
  readonly played: CueName[] = [];
  play(cue: CueName): void {
    this.played.push(cue);
  }
}

describe("audio event -> cue bindings", () => {
  it("plays the shot cue when a weapon fires", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    bindAudio(bus, sfx);
    bus.emit("weaponFired", { attacker: 1, kind: "bullet" });
    expect(sfx.played).toEqual(["fire"]);
  });

  it("plays build-complete when production completes", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    bindAudio(bus, sfx);
    bus.emit("productionComplete", { building: 2, defId: "allies-rifleman", unit: 3 });
    expect(sfx.played).toEqual(["build-complete"]);
  });

  it("maps each sim event to its cue", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    bindAudio(bus, sfx);
    bus.emit("projectileImpact", { target: 1, attacker: 2, kind: "shell" });
    bus.emit("entityDied", { id: 1 });
    bus.emit("buildingPlaced", { id: 4, playerId: 0, at: { tx: 1, ty: 1 } });
    bus.emit("lowPower", { playerId: 0 });
    bus.emit("insufficientFunds", { playerId: 0 });
    expect(sfx.played).toEqual([
      "impact",
      "death",
      "build-started",
      "low-power",
      "insufficient-funds",
    ]);
  });

  it("only cues events for the local player when one is set", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    bindAudio(bus, sfx, { localPlayerId: 0 });
    bus.emit("lowPower", { playerId: 1 }); // enemy: ignored
    bus.emit("lowPower", { playerId: 0 }); // local: cued
    expect(sfx.played).toEqual(["low-power"]);
  });

  it("throttles repeated under-attack alerts", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    let t = 0;
    bindAudio(bus, sfx, { localPlayerId: 0, now: () => t });
    bus.emit("underAttack", { playerId: 0, victim: 1 });
    bus.emit("underAttack", { playerId: 0, victim: 1 }); // same window: suppressed
    t += UNDER_ATTACK_COOLDOWN_MS + 1;
    bus.emit("underAttack", { playerId: 0, victim: 1 }); // new window: cued
    expect(sfx.played).toEqual(["under-attack", "under-attack"]);
  });

  it("exposes imperative select/order acks", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    const cues = bindAudio(bus, sfx);
    cues.select();
    cues.order();
    expect(sfx.played).toEqual(["select", "order"]);
  });

  it("dispose() removes subscriptions", () => {
    const bus = new TypedEventBus();
    const sfx = new MockMixer();
    const cues = bindAudio(bus, sfx);
    cues.dispose();
    bus.emit("weaponFired", { attacker: 1, kind: "bullet" });
    expect(sfx.played).toEqual([]);
  });
});
