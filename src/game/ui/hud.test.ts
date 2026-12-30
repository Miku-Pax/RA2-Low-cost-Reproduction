import { describe, it, expect, beforeEach } from "vitest";
import { Hud } from "./hud";
import { makeWorld } from "../sim/testutil";
import { getBuilding, getUnit } from "../data";
import { queueBuilding, stepProduction, buildStatus, queueProduction, unitBuildState } from "../sim/production";
import type { GameWorld } from "../sim/world";
import { TILE_SIZE, type EntityId } from "../../engine/types";

/**
 * The HUD is DOM-only, and the repo configures no browser test environment, so
 * we drive it through a tiny hand-rolled `Document` that implements exactly the
 * element surface `Hud` touches (style, text, class, title, disabled, the
 * append/replaceChildren family, and click listeners). The fake records node
 * identity and lets a test synthesize a click, which is all these tests need:
 *   - the build palette must update INCREMENTALLY (same button nodes reused
 *     every frame, never torn down and rebuilt), so a click never lands on a
 *     detached node;
 *   - a disabled button swallows its click; an enabled one fires `onBuild`.
 */

let nextId = 1;

class FakeStyle {
  cssText = "";
  // Arbitrary style props the HUD sets (width, background, opacity, ...).
  [key: string]: string;
}

class FakeElement {
  readonly id = nextId++;
  tagName: string;
  className = "";
  title = "";
  disabled = false;
  textContent = "";
  readonly style = new FakeStyle();
  children: FakeElement[] = [];
  private readonly listeners = new Map<string, Array<() => void>>();

  constructor(tag: string) {
    this.tagName = tag;
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = [...nodes];
  }
  get childElementCount(): number {
    return this.children.length;
  }
  addEventListener(type: string, handler: () => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(handler);
    this.listeners.set(type, arr);
  }
  /** Test helper: fire a click (mirrors the browser's disabled gating). */
  click(): void {
    for (const h of this.listeners.get("click") ?? []) h();
  }
}

class FakeDocument {
  createElement(tag: string): FakeElement {
    return new FakeElement(tag);
  }
}

/** Build a world with a human yard (serial build queue) + full power. */
function worldWithYard(credits = 5000): GameWorld {
  const world = makeWorld(32, 32, credits);
  const def = getBuilding("yard")!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: { x: 10.5 * TILE_SIZE, y: 10.5 * TILE_SIZE }, facing: 0 });
  world.ecs.add(id, "buildingKind", { defId: "yard" });
  world.ecs.add(id, "owner", { playerId: 0 });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  world.players[0].power = { produced: 1000, consumed: 0 };
  return world;
}

/** Add a live building owned by player 0 and give producers a queue. */
function addBuilding(world: GameWorld, defId: string, tx: number, ty: number): EntityId {
  const def = getBuilding(defId)!;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", {
    pos: { x: (tx + def.footprint.w / 2) * TILE_SIZE, y: (ty + def.footprint.h / 2) * TILE_SIZE },
    facing: 0,
  });
  world.ecs.add(id, "buildingKind", { defId });
  world.ecs.add(id, "owner", { playerId: 0 });
  world.ecs.add(id, "footprint", { w: def.footprint.w, h: def.footprint.h });
  if (defId === "yard" || (def.produces && def.produces.length > 0)) {
    world.ecs.add(id, "production", { queue: [], progressMs: 0 });
  }
  return id;
}

/** The mounted palette button nodes (the HUD defaults to the buildings tab). */
function paletteButtons(hud: Hud): FakeElement[] {
  // root children: [resLine, alerts, power, minimap, tabs, palette, ...]
  const root = hud.root as unknown as FakeElement;
  const palette = root.children.find((c) => c.className === "rt-hud-palette");
  return (palette?.children ?? []) as FakeElement[];
}

function doc(): FakeDocument {
  return new FakeDocument();
}

describe("Hud build palette (incremental update)", () => {
  beforeEach(() => {
    nextId = 1;
  });

  it("reuses the same button nodes across frames instead of rebuilding them", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();

    hud.update(world, 0, []);
    const first = paletteButtons(hud);
    expect(first.length).toBeGreaterThan(0);
    const firstIds = first.map((b) => b.id);

    // Advance many frames (as the render loop would), including while a build
    // is queued and dripping. Node identity must stay stable throughout.
    queueBuilding(world, 0, "power-plant");
    for (let f = 0; f < 50; f++) {
      stepProduction(world);
      hud.update(world, 0, []);
      const ids = paletteButtons(hud).map((b) => b.id);
      expect(ids).toEqual(firstIds);
    }
  });

  it("fires onBuild when an enabled building button is clicked", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    let built = "";
    hud.setCallbacks({ onBuild: (defId) => (built = defId) });

    hud.update(world, 0, []);
    const plantBtn = paletteButtons(hud).find((b) => b.title === "power-plant");
    expect(plantBtn).toBeDefined();
    expect(plantBtn!.disabled).toBe(false);
    plantBtn!.click();
    expect(built).toBe("power-plant");
  });

  it("disables a building the player cannot afford and swallows its click", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard(100); // too poor for an 800-credit power plant
    let built = "";
    hud.setCallbacks({ onBuild: (defId) => (built = defId) });

    hud.update(world, 0, []);
    const plantBtn = paletteButtons(hud).find(
      (b) => b.title === "Insufficient funds" || b.title === "power-plant",
    );
    expect(plantBtn).toBeDefined();
    expect(plantBtn!.disabled).toBe(true);
    plantBtn!.click(); // the fake's click still fires listeners...
    // ...but the HUD's own guard (reads button.disabled) must drop it.
    expect(built).toBe("");
  });

  it("shows live build % on the in-progress button and keeps it clickable-stable", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    hud.update(world, 0, []);
    const before = paletteButtons(hud).find((b) => b.title === "power-plant")!;

    queueBuilding(world, 0, "power-plant");
    for (let i = 0; i < 90; i++) stepProduction(world); // ~1.5s of a 6s build
    hud.update(world, 0, []);

    // Same node (not rebuilt), now showing a percentage in its status line.
    const after = paletteButtons(hud).find((b) => b.id === before.id)!;
    expect(after).toBeDefined();
    expect(buildStatus(world, 0).defId).toBe("power-plant");
    const statusText = after.children
      .flatMap((c) => c.children)
      .map((c) => c.textContent)
      .find((t) => /%$/.test(t));
    expect(statusText).toMatch(/%$/);
  });
});

/** Click a top-level build tab by its label ("Inf"/"Veh"/"Air"/"Build"). */
function selectTab(hud: Hud, label: string): void {
  const root = hud.root as unknown as FakeElement;
  const tabs = root.children.find((c) => c.className === "rt-hud-tabs");
  const btn = (tabs?.children ?? []).find((b) => b.textContent === label);
  btn?.click();
}

describe("unitBuildState (unit production for the palette)", () => {
  it("reports no factory when the player owns none", () => {
    const world = worldWithYard();
    const s = unitBuildState(world, 0, "allies-rifleman");
    expect(s.ok).toBe(false);
    expect(s.reason).toBe("noYard");
    expect(s.progress).toBeUndefined();
  });

  it("is buildable once a capable factory and prereqs exist", () => {
    const world = worldWithYard();
    addBuilding(world, "power-plant", 2, 2);
    addBuilding(world, "barracks", 5, 5);
    const s = unitBuildState(world, 0, "allies-rifleman");
    expect(s.ok).toBe(true);
    expect(s.progress).toBeUndefined();
  });

  it("blocks on funds when a factory exists but the player is broke", () => {
    const world = worldWithYard(0);
    addBuilding(world, "power-plant", 2, 2);
    addBuilding(world, "barracks", 5, 5);
    const s = unitBuildState(world, 0, "allies-rifleman");
    expect(s.ok).toBe(false);
    expect(s.reason).toBe("funds");
  });

  it("tracks head-item progress of the producing unit (0..1)", () => {
    const world = worldWithYard();
    addBuilding(world, "power-plant", 2, 2);
    const barracks = addBuilding(world, "barracks", 5, 5);
    expect(queueProduction(world, barracks, "allies-rifleman")).toBe(1);

    const def = getBuilding("barracks");
    expect(def?.produces).toContain("infantry");

    // Advance partway through the 3s build and check progress is in (0,1).
    for (let i = 0; i < 30; i++) stepProduction(world); // ~0.5s
    const mid = unitBuildState(world, 0, "allies-rifleman");
    expect(mid.progress).toBeGreaterThan(0);
    expect(mid.progress).toBeLessThan(1);
  });
});

describe("Hud unit palette (progress + greying)", () => {
  beforeEach(() => {
    nextId = 1;
  });

  it("greys out an infantry unit when there is no barracks", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    hud.update(world, 0, []);
    selectTab(hud, "Inf");
    hud.update(world, 0, []);

    let built = "";
    hud.setCallbacks({ onBuild: (defId) => (built = defId) });
    // With no barracks every infantry button must be disabled with a reason.
    const riflemanBtn = paletteButtons(hud).find(
      (b) => b.disabled && /production building/i.test(b.title),
    );
    expect(riflemanBtn).toBeDefined();
    riflemanBtn!.click();
    expect(built).toBe("");
    // Sanity: the def we expect to be present on the infantry tab.
    expect(getUnit("allies-rifleman")!.role).toBe("infantry");
  });

  it("shows a live build % on the infantry unit being produced", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    addBuilding(world, "power-plant", 2, 2);
    const barracks = addBuilding(world, "barracks", 5, 5);
    queueProduction(world, barracks, "allies-rifleman");

    selectTab(hud, "Inf");
    for (let i = 0; i < 30; i++) stepProduction(world); // ~0.5s of a 3s build
    hud.update(world, 0, []);

    const buttons = paletteButtons(hud);
    const statusText = buttons
      .flatMap((b) => b.children)
      .flatMap((c) => c.children)
      .map((c) => c.textContent)
      .find((t) => /%$/.test(t));
    expect(statusText).toMatch(/%$/);
  });
});

/** Status-line text of a palette button (the last content row). */
function statusTextOf(btn: FakeElement): string {
  const texts = btn.children
    .flatMap((c) => c.children)
    .map((c) => c.textContent)
    .filter((t) => t.length > 0);
  return texts[texts.length - 1] ?? "";
}

/** Drive the yard's serial build queue to the parked READY state. */
function driveToReady(world: GameWorld, defId: string): void {
  queueBuilding(world, 0, defId);
  // Run until the building parks READY (plenty of headroom for any build time).
  for (let i = 0; i < 2000 && !buildStatus(world, 0).ready; i++) stepProduction(world);
  expect(buildStatus(world, 0).ready).toBe(true);
}

describe("Hud build palette READY / PLACING affordance (FEAT-004)", () => {
  beforeEach(() => {
    nextId = 1;
  });

  it("shows READY on the parked building's button without re-mounting it", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    hud.update(world, 0, []);
    const before = paletteButtons(hud).find((b) => b.title === "power-plant")!;
    expect(before).toBeDefined();

    driveToReady(world, "power-plant");
    hud.update(world, 0, []);

    // Same node (regression: the button must NOT disappear / be rebuilt).
    const after = paletteButtons(hud).find((b) => b.id === before.id);
    expect(after).toBeDefined();
    expect(after!.disabled).toBe(false);
    expect(statusTextOf(after!)).toBe("READY");
  });

  it("switches the label to PLACING when the view sets the placing defId, button stays mounted + clickable", () => {
    const hud = new Hud(doc() as unknown as Document);
    const world = worldWithYard();
    hud.update(world, 0, []);
    const id = paletteButtons(hud).find((b) => b.title === "power-plant")!.id;

    driveToReady(world, "power-plant");
    hud.setPlacing("power-plant");
    hud.update(world, 0, []);

    const btn = paletteButtons(hud).find((b) => b.id === id)!;
    expect(btn).toBeDefined();
    expect(btn.disabled).toBe(false);
    expect(statusTextOf(btn)).toBe("PLACING");

    // A click still reaches onBuild while placing (clicking again cancels).
    let built = "";
    hud.setCallbacks({ onBuild: (defId) => (built = defId) });
    btn.click();
    expect(built).toBe("power-plant");

    // Clearing the placing flag returns the label to READY on the same node.
    hud.setPlacing(null);
    hud.update(world, 0, []);
    const same = paletteButtons(hud).find((b) => b.id === id)!;
    expect(same.id).toBe(id);
    expect(statusTextOf(same)).toBe("READY");
  });
});
