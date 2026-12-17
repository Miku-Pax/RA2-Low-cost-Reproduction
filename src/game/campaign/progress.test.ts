import { describe, it, expect, beforeEach } from "vitest";
import {
  emptyProgress,
  isCompleted,
  isUnlocked,
  loadProgress,
  markCompleted,
  nextMission,
  saveProgress,
  CAMPAIGNS,
} from "./index";

/** In-memory Storage stand-in so the persistence logic tests headlessly. */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
});

describe("campaign progression persistence", () => {
  it("starts empty and round-trips through storage", () => {
    expect(loadProgress(storage)).toEqual(emptyProgress());
    saveProgress({ completed: ["allies-m1"] }, storage);
    expect(loadProgress(storage).completed).toEqual(["allies-m1"]);
  });

  it("markCompleted is idempotent and persists", () => {
    markCompleted("allies-m1", storage);
    markCompleted("allies-m1", storage);
    const p = loadProgress(storage);
    expect(p.completed).toEqual(["allies-m1"]);
  });

  it("recovers gracefully from a malformed blob", () => {
    storage.setItem("redtide.campaign.v1", "{not json");
    expect(loadProgress(storage)).toEqual(emptyProgress());
  });

  it("unlocks the first mission of each faction unconditionally", () => {
    const p = emptyProgress();
    expect(isUnlocked(p, CAMPAIGNS.allies[0])).toBe(true);
    expect(isUnlocked(p, CAMPAIGNS.soviets[0])).toBe(true);
  });

  it("locks later missions until the previous one is complete", () => {
    const p = emptyProgress();
    expect(isUnlocked(p, CAMPAIGNS.allies[1])).toBe(false);
    p.completed.push(CAMPAIGNS.allies[0].id);
    expect(isUnlocked(p, CAMPAIGNS.allies[1])).toBe(true);
    // Mission 3 still locked until 2 is done.
    expect(isUnlocked(p, CAMPAIGNS.allies[2])).toBe(false);
  });

  it("completing a mission unlocks the next via storage", () => {
    markCompleted(CAMPAIGNS.soviets[0].id, storage);
    const p = loadProgress(storage);
    expect(isCompleted(p, CAMPAIGNS.soviets[0].id)).toBe(true);
    expect(isUnlocked(p, CAMPAIGNS.soviets[1])).toBe(true);
  });

  it("nextMission walks to the first incomplete mission, then undefined", () => {
    let p = loadProgress(storage);
    expect(nextMission(p, "allies")?.id).toBe(CAMPAIGNS.allies[0].id);
    markCompleted(CAMPAIGNS.allies[0].id, storage);
    markCompleted(CAMPAIGNS.allies[1].id, storage);
    p = loadProgress(storage);
    expect(nextMission(p, "allies")?.id).toBe(CAMPAIGNS.allies[2].id);
    markCompleted(CAMPAIGNS.allies[2].id, storage);
    p = loadProgress(storage);
    expect(nextMission(p, "allies")).toBeUndefined();
  });
});
