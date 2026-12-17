import { describe, it, expect } from "vitest";
import { TILE_SIZE } from "../types";
import { Camera, clampZoom, MIN_ZOOM, MAX_ZOOM } from "./camera";

function mapCam(): Camera {
  const cam = new Camera({ x: 0, y: 0 }, 1);
  cam.setView(800, 600);
  cam.setBounds(40, 40); // 40*24 = 960px each axis, larger than the view
  return cam;
}

describe("camera screen<->world round-trip", () => {
  it("round-trips an arbitrary point at zoom 1", () => {
    const cam = mapCam();
    cam.centerOn({ x: 480, y: 480 });
    const world = { x: 512, y: 437 };
    const screen = cam.worldToScreen(world);
    const back = cam.screenToWorld(screen);
    expect(back.x).toBeCloseTo(world.x, 6);
    expect(back.y).toBeCloseTo(world.y, 6);
  });

  it("round-trips under non-unit zoom", () => {
    const cam = mapCam();
    cam.setZoom(2.3);
    cam.centerOn({ x: 480, y: 480 });
    const world = { x: 300, y: 650 };
    const back = cam.screenToWorld(cam.worldToScreen(world));
    expect(back.x).toBeCloseTo(world.x, 6);
    expect(back.y).toBeCloseTo(world.y, 6);
  });

  it("world point at camera pos maps to viewport centre", () => {
    const cam = mapCam();
    cam.centerOn({ x: 400, y: 300 });
    const screen = cam.worldToScreen(cam.pos);
    expect(screen.x).toBeCloseTo(400, 6);
    expect(screen.y).toBeCloseTo(300, 6);
  });
});

describe("camera clamping at map edges", () => {
  it("never scrolls past the left/top edge", () => {
    const cam = mapCam();
    cam.centerOn({ x: -10000, y: -10000 });
    // Half-view in world units is 400 / 1 and 300 / 1.
    expect(cam.pos.x).toBeCloseTo(400, 6);
    expect(cam.pos.y).toBeCloseTo(300, 6);
  });

  it("never scrolls past the right/bottom edge", () => {
    const cam = mapCam();
    const worldW = 40 * TILE_SIZE; // 960
    const worldH = 40 * TILE_SIZE;
    cam.centerOn({ x: 10000, y: 10000 });
    expect(cam.pos.x).toBeCloseTo(worldW - 400, 6);
    expect(cam.pos.y).toBeCloseTo(worldH - 300, 6);
  });

  it("centres the map on an axis smaller than the viewport", () => {
    const cam = new Camera();
    cam.setView(800, 600);
    cam.setBounds(10, 10); // 240px each axis, smaller than the view
    cam.centerOn({ x: 10000, y: -10000 });
    expect(cam.pos.x).toBeCloseTo(120, 6);
    expect(cam.pos.y).toBeCloseTo(120, 6);
  });
});

describe("camera zoom", () => {
  it("clamps zoom to the allowed range", () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(1.5)).toBe(1.5);
  });

  it("zoomBy keeps the anchored world point fixed under the cursor", () => {
    const cam = mapCam();
    cam.centerOn({ x: 480, y: 480 });
    const anchor = { x: 650, y: 120 };
    const worldBefore = cam.screenToWorld(anchor);
    cam.zoomBy(1.5, anchor);
    const worldAfter = cam.screenToWorld(anchor);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 4);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 4);
  });

  it("panByScreen scales by zoom", () => {
    const cam = mapCam();
    cam.centerOn({ x: 480, y: 480 });
    cam.setZoom(2);
    const before = { ...cam.pos };
    cam.panByScreen(100, 0);
    // 100 screen px at zoom 2 => 50 world px.
    expect(cam.pos.x).toBeCloseTo(before.x + 50, 6);
  });
});
