import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../types";
import { Camera } from "./camera";
import { AttackPings, MinimapLayout, PING_TTL_MS, minimapClickToCamera } from "./minimap";
import { makeWorld } from "../../game/sim/testutil";

describe("MinimapLayout math", () => {
  it("round-trips world<->minimap for a square map", () => {
    const L = new MinimapLayout(100, 100, 20, 20); // world 480x480
    const world = { x: 123, y: 456 };
    const mm = L.worldToMinimap(world);
    const back = L.minimapToWorld(mm);
    expect(back.x).toBeCloseTo(world.x, 6);
    expect(back.y).toBeCloseTo(world.y, 6);
  });

  it("maps the map centre to the minimap centre", () => {
    const L = new MinimapLayout(100, 100, 20, 20);
    const worldCentre = { x: (20 * TILE_SIZE) / 2, y: (20 * TILE_SIZE) / 2 };
    const mm = L.worldToMinimap(worldCentre);
    expect(mm.x).toBeCloseTo(50, 6);
    expect(mm.y).toBeCloseTo(50, 6);
  });

  it("letterboxes a non-square map without distortion", () => {
    // 40x20 tiles -> world 960x480. In a 100x100 box, scale = 100/960.
    const L = new MinimapLayout(100, 100, 40, 20);
    expect(L.scale).toBeCloseTo(100 / 960, 6);
    expect(L.drawW).toBeCloseTo(100, 6);
    expect(L.drawH).toBeCloseTo(50, 6);
    // Vertically centred: offsetY = (100 - 50) / 2.
    expect(L.offsetY).toBeCloseTo(25, 6);
    expect(L.offsetX).toBeCloseTo(0, 6);
  });

  it("clamps minimap->world to map bounds", () => {
    const L = new MinimapLayout(100, 100, 20, 20);
    const out = L.minimapToWorld({ x: 1000, y: -1000 });
    expect(out.x).toBeCloseTo(20 * TILE_SIZE, 6);
    expect(out.y).toBeCloseTo(0, 6);
  });

  it("contains() rejects points outside the drawn area", () => {
    const L = new MinimapLayout(100, 100, 40, 20); // letterboxed vertically
    expect(L.contains({ x: 50, y: 50 })).toBe(true);
    expect(L.contains({ x: 50, y: 5 })).toBe(false); // in the top letterbox
  });
});

describe("minimapClickToCamera", () => {
  it("centres the camera on the clicked world point", () => {
    const L = new MinimapLayout(100, 100, 40, 40); // world 960x960
    const cam = new Camera();
    cam.setView(800, 600);
    cam.setBounds(40, 40);
    // Click dead centre of the minimap.
    const world = minimapClickToCamera(L, { x: 50, y: 50 }, cam);
    expect(world).not.toBeNull();
    expect(world!.x).toBeCloseTo(480, 6);
    expect(world!.y).toBeCloseTo(480, 6);
    expect(cam.pos.x).toBeCloseTo(480, 6);
    expect(cam.pos.y).toBeCloseTo(480, 6);
  });

  it("returns null for a click outside the drawn map area", () => {
    const L = new MinimapLayout(100, 100, 40, 20); // vertical letterbox
    const cam = new Camera();
    cam.setView(800, 600);
    cam.setBounds(40, 20);
    const before = { ...cam.pos };
    const result = minimapClickToCamera(L, { x: 50, y: 2 }, cam);
    expect(result).toBeNull();
    expect(cam.pos).toEqual(before);
  });
});

describe("AttackPings (UX item 6 — minimap attack pings)", () => {
  function victim(w: ReturnType<typeof makeWorld>, playerId: number): number {
    const id = w.ecs.create();
    w.ecs.add(id, "transform", { pos: { x: 120, y: 80 }, facing: 0 });
    w.ecs.add(id, "owner", { playerId });
    return id;
  }

  it("records a ping at the victim's position for the viewer's underAttack", () => {
    const w = makeWorld();
    const pings = new AttackPings();
    pings.attach(w, 0);
    const v = victim(w, 0);
    w.events.emit("underAttack", { playerId: 0, victim: v });
    expect(pings.count).toBe(1);
    expect(pings.active()[0]).toMatchObject({ x: 120, y: 80 });
  });

  it("ignores underAttack events for other players", () => {
    const w = makeWorld();
    const pings = new AttackPings();
    pings.attach(w, 0);
    const v = victim(w, 1);
    w.events.emit("underAttack", { playerId: 1, victim: v });
    expect(pings.count).toBe(0);
  });

  it("expires pings after their time-to-live", () => {
    const w = makeWorld();
    const pings = new AttackPings();
    pings.attach(w, 0);
    w.events.emit("underAttack", { playerId: 0, victim: victim(w, 0) });
    pings.tick(PING_TTL_MS - 1);
    expect(pings.count).toBe(1);
    pings.tick(2);
    expect(pings.count).toBe(0);
  });

  it("stops recording after detach", () => {
    const w = makeWorld();
    const pings = new AttackPings();
    pings.attach(w, 0);
    pings.detach();
    w.events.emit("underAttack", { playerId: 0, victim: victim(w, 0) });
    expect(pings.count).toBe(0);
  });
});
