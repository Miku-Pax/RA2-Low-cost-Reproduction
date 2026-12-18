import { describe, it, expect } from "vitest";
import {
  defaultSetup,
  buildSkirmishConfig,
  setupMap,
  formatDuration,
  STARTING_CREDIT_OPTIONS,
  DIFFICULTIES,
  GAME_VERSION,
  LAST_UPDATED,
} from "./menu";
import { MAPS } from "../data/maps";

describe("menu pure helpers", () => {
  it("defaultSetup references a real map and valid presets", () => {
    const s = defaultSetup();
    expect(MAPS.some((m) => m.id === s.mapId)).toBe(true);
    expect(DIFFICULTIES).toContain(s.difficulty);
    expect([...STARTING_CREDIT_OPTIONS]).toContain(s.startingCredits);
    expect(s.faction).toBe("allies");
  });

  it("builds a config with the human in slot 0 and AI filling the rest", () => {
    const setup = { ...defaultSetup(), mapId: "quartet-basin", startingCredits: 8000 };
    const cfg = buildSkirmishConfig(setup, 42);
    const map = setupMap(setup);
    expect(cfg.seed).toBe(42);
    expect(cfg.startingCredits).toBe(8000);
    expect(cfg.players.length).toBe(map.players); // 4-player map -> 4 slots
    expect(cfg.players[0].kind).toBe("human");
    expect(cfg.players.slice(1).every((p) => p.kind === "ai")).toBe(true);
    // Every player on a distinct team so the match can actually resolve.
    const teams = new Set(cfg.players.map((p) => p.teamId));
    expect(teams.size).toBe(cfg.players.length);
  });

  it("always produces at least two slots even on a 2-player map", () => {
    const setup = { ...defaultSetup(), mapId: "tectonic-duel" };
    const cfg = buildSkirmishConfig(setup, 1);
    expect(cfg.players.length).toBeGreaterThanOrEqual(2);
    expect(cfg.players[0].faction).toBe(setup.faction);
    // AI opponent takes the opposing faction.
    expect(cfg.players[1].faction).toBe("soviets");
  });

  it("honours the chosen faction and difficulty for AI players", () => {
    const setup = { ...defaultSetup(), faction: "soviets" as const, difficulty: "hard" as const };
    const cfg = buildSkirmishConfig(setup, 7);
    expect(cfg.players[0].faction).toBe("soviets");
    expect(cfg.players[1].difficulty).toBe("hard");
  });

  it("exposes a version and update date in the expected display format", () => {
    expect(GAME_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(LAST_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("formats durations as m:ss", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(600)).toBe("10:00");
  });
});
