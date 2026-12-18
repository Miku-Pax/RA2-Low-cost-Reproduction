import { describe, it, expect } from "vitest";
import { PixelBuffer } from "./png";
import {
  type Point,
  drawText,
  dropShadow,
  fillPolygon,
  fillRectVGradient,
  strokePolyline,
} from "./draw";
import { ALLIES_RAMP } from "./style";

/** Count opaque (alpha > 0) pixels in a buffer. */
function opaqueCount(buf: PixelBuffer): number {
  let n = 0;
  for (let i = 3; i < buf.data.length; i += 4) {
    if (buf.data[i] > 0) n++;
  }
  return n;
}

/** Assert every pixel's RGBA bytes match between two buffers. */
function expectSamePixels(a: PixelBuffer, b: PixelBuffer): void {
  expect(a.width).toBe(b.width);
  expect(a.height).toBe(b.height);
  expect(Array.from(a.data)).toEqual(Array.from(b.data));
}

describe("fillPolygon", () => {
  const tri: Point[] = [
    { x: 4, y: 2 },
    { x: 14, y: 8 },
    { x: 3, y: 14 },
  ];

  it("is deterministic (same inputs -> identical pixels)", () => {
    const a = new PixelBuffer(16, 16);
    const b = new PixelBuffer(16, 16);
    fillPolygon(a, tri, ALLIES_RAMP);
    fillPolygon(b, tri, ALLIES_RAMP);
    expectSamePixels(a, b);
  });

  it("paints interior pixels and stays within bounds", () => {
    const buf = new PixelBuffer(16, 16);
    fillPolygon(buf, tri, ALLIES_RAMP);
    expect(opaqueCount(buf)).toBeGreaterThan(0);
    // No writes escaped the buffer: implicit since set/blend clip, but assert
    // the buffer length is unchanged and some pixels painted.
    expect(buf.data.length).toBe(16 * 16 * 4);
  });

  it("clips polygons that extend past the edges without throwing", () => {
    const buf = new PixelBuffer(8, 8);
    const big: Point[] = [
      { x: -10, y: -10 },
      { x: 20, y: 2 },
      { x: 2, y: 20 },
    ];
    expect(() => fillPolygon(buf, big, [200, 40, 40])).not.toThrow();
    expect(opaqueCount(buf)).toBeGreaterThan(0);
  });

  it("supports a flat Rgb fill", () => {
    const buf = new PixelBuffer(10, 10);
    fillPolygon(buf, [
      { x: 1, y: 1 },
      { x: 8, y: 1 },
      { x: 8, y: 8 },
      { x: 1, y: 8 },
    ], [10, 20, 30]);
    // Interior pixel is exactly the flat colour.
    const i = (4 * 10 + 4) * 4;
    expect([buf.data[i], buf.data[i + 1], buf.data[i + 2]]).toEqual([10, 20, 30]);
  });
});

describe("strokePolyline", () => {
  const pts: Point[] = [
    { x: 2, y: 2 },
    { x: 12, y: 6 },
    { x: 6, y: 13 },
  ];

  it("is deterministic", () => {
    const a = new PixelBuffer(16, 16);
    const b = new PixelBuffer(16, 16);
    strokePolyline(a, pts, [240, 240, 240], 2);
    strokePolyline(b, pts, [240, 240, 240], 2);
    expectSamePixels(a, b);
  });

  it("draws non-empty pixels within bounds", () => {
    const buf = new PixelBuffer(16, 16);
    strokePolyline(buf, pts, [240, 240, 240], 2);
    expect(opaqueCount(buf)).toBeGreaterThan(0);
  });

  it("clips out-of-bounds segments safely", () => {
    const buf = new PixelBuffer(8, 8);
    expect(() =>
      strokePolyline(buf, [
        { x: -5, y: 4 },
        { x: 20, y: 4 },
      ], [255, 0, 0], 3),
    ).not.toThrow();
    expect(opaqueCount(buf)).toBeGreaterThan(0);
  });
});

describe("fillRectVGradient", () => {
  it("is deterministic and fills the rect", () => {
    const a = new PixelBuffer(12, 12);
    const b = new PixelBuffer(12, 12);
    fillRectVGradient(a, 1, 1, 10, 10, [20, 40, 80], [200, 220, 240]);
    fillRectVGradient(b, 1, 1, 10, 10, [20, 40, 80], [200, 220, 240]);
    expectSamePixels(a, b);
    expect(opaqueCount(a)).toBe(100);
  });

  it("puts the top colour on the first row and bottom colour on the last", () => {
    const buf = new PixelBuffer(4, 4);
    fillRectVGradient(buf, 0, 0, 4, 4, [10, 10, 10], [250, 250, 250]);
    const top = (0 * 4 + 0) * 4;
    const bottom = (3 * 4 + 0) * 4;
    expect(buf.data[top]).toBe(10);
    expect(buf.data[bottom]).toBe(250);
  });
});

describe("dropShadow", () => {
  it("is deterministic and darkens empty ground toward the lower-right", () => {
    const makeSource = (): PixelBuffer => {
      const buf = new PixelBuffer(16, 16);
      buf.fillRect(4, 4, 6, 6, 200, 200, 200);
      return buf;
    };
    const a = makeSource();
    const b = makeSource();
    dropShadow(a, 0, 0, 16, 16, 2, 2, 100);
    dropShadow(b, 0, 0, 16, 16, 2, 2, 100);
    expectSamePixels(a, b);
    // A pixel just off the lower-right of the form became opaque (the shadow).
    const i = (11 * 16 + 11) * 4;
    expect(a.data[i + 3]).toBeGreaterThan(0);
  });
});

describe("drawText", () => {
  it("renders non-empty pixels for a sample string", () => {
    const buf = new PixelBuffer(64, 8);
    drawText(buf, 1, 1, "RED TIDE 2", [255, 255, 255]);
    expect(opaqueCount(buf)).toBeGreaterThan(0);
  });

  it("is deterministic", () => {
    const a = new PixelBuffer(40, 8);
    const b = new PixelBuffer(40, 8);
    drawText(a, 0, 0, "ABC123", [12, 240, 90]);
    drawText(b, 0, 0, "ABC123", [12, 240, 90]);
    expectSamePixels(a, b);
  });

  it("skips unknown glyphs and clips out-of-bounds text without throwing", () => {
    const buf = new PixelBuffer(8, 8);
    expect(() => drawText(buf, 6, 6, "W!@#", [255, 255, 255])).not.toThrow();
  });
});
