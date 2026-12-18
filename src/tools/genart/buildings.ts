/**
 * Building sprite generation.
 *
 * Every building category AND every faction-specific building renders with a
 * DISTINCT silhouette so structures read apart at a glance (the #1
 * identifiability fix, per assets/STYLE_GUIDE.md). A per-id builder paints
 * 3/4 top-down massing with a bold signature feature (hangar crane, cooling
 * stacks, docking bay, radar dish, ...), then shared passes add a soft drop
 * shadow, top-left highlight edge, seeded panel/rivet detail and a dark
 * outline for readability on terrain.
 *
 * The two faction visual languages come from `factionStyle`: Western Pact cool
 * steel-blue bodies with cyan glass and rounded trim; Red Union olive/red
 * bodies with amber glass and boxy riveted trim; neutral spine buildings in
 * steel-grey but still per-category-distinct. Owner/player colour is NOT baked
 * here: the renderer draws the owner ring in a later feature.
 *
 * Keys follow `building/<faction>/<id>`, enumerated from the data registry by
 * index.ts, which also passes each building's footprint. One frame per
 * building, deterministic (all detail from `rngForKey(spec.key)`).
 */

import { PixelBuffer } from "./png";
import {
  fillRoundRect,
  fillPolygon,
  fillCircle,
  strokePolyline,
  dropShadow,
  outline,
  rngForKey,
  type Point,
} from "./draw";
import { factionStyle, type FactionStyle, type Rgb } from "./style";
import type { Rng } from "../../engine/math/rng";

/** Largest footprint is 3x3; cell is sized for it so every building fits. */
export const BUILDING_CELL = 72;

export interface BuildingSpriteSpec {
  key: string;
  faction: string;
  category: string;
  footprint: { w: number; h: number };
}

/** Pixels per footprint tile inside the cell (3x3 -> ~60px, leaving a margin). */
const UNIT_PX = 20;

/** Whether a faction uses the Red Union boxy/riveted language. */
function isSoviet(style: FactionStyle): boolean {
  return style.faction === "soviets";
}

/** Corner radius for a body rectangle per faction (rounded Pact, boxy Union). */
function bodyRadius(style: FactionStyle): number {
  return isSoviet(style) ? 1 : 3;
}

/** Footprint box (px) centred in the cell for the given spec. */
function footprintBox(spec: BuildingSpriteSpec): { x: number; y: number; w: number; h: number } {
  const w = Math.min(BUILDING_CELL - 8, Math.max(UNIT_PX, spec.footprint.w * UNIT_PX));
  const h = Math.min(BUILDING_CELL - 8, Math.max(UNIT_PX, spec.footprint.h * UNIT_PX));
  const x = Math.round((BUILDING_CELL - w) / 2);
  const y = Math.round((BUILDING_CELL - h) / 2);
  return { x, y, w, h };
}

/** Paint seeded rivets (Union) or thin panel seams (Pact) inside a box. */
function detail(
  buf: PixelBuffer,
  rng: Rng,
  style: FactionStyle,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const [sr, sg, sb] = style.ramp.shadow;
  if (isSoviet(style)) {
    // Rivet dots on a loose grid.
    const count = Math.max(4, Math.floor((w * h) / 90));
    for (let i = 0; i < count; i++) {
      const rx = x + 2 + rng.int(Math.max(1, w - 4));
      const ry = y + 2 + rng.int(Math.max(1, h - 4));
      buf.blend(rx, ry, sr, sg, sb, 180);
      buf.blend(rx, ry, 220, 220, 210, 40);
    }
  } else {
    // Thin horizontal panel seams.
    const rows = Math.max(1, Math.floor(h / 8));
    for (let r = 1; r <= rows; r++) {
      const ry = y + Math.round((h * r) / (rows + 1));
      for (let xx = x + 2; xx < x + w - 2; xx++) buf.blend(xx, ry, sr, sg, sb, 70);
    }
    // A couple of seeded vertical seams.
    for (let i = 0; i < 2; i++) {
      const vx = x + 3 + rng.int(Math.max(1, w - 6));
      for (let yy = y + 2; yy < y + h - 2; yy++) buf.blend(vx, yy, sr, sg, sb, 50);
    }
  }
}

/** Top-left highlight edge along a box's top and left sides. */
function highlightEdge(buf: PixelBuffer, style: FactionStyle, x: number, y: number, w: number, h: number): void {
  const [hr, hg, hb] = style.ramp.highlight;
  for (let xx = x + 1; xx < x + w - 1; xx++) buf.blend(xx, y + 1, hr, hg, hb, 110);
  for (let yy = y + 1; yy < y + h - 1; yy++) buf.blend(x + 1, yy, hr, hg, hb, 90);
}

/** A small glowing window/vent in the faction glass colour. */
function glass(buf: PixelBuffer, style: FactionStyle, x: number, y: number, w: number, h: number): void {
  const [gr, gg, gb] = style.glass;
  buf.fillRect(x, y, w, h, gr, gg, gb, 230);
  buf.blend(x, y, 255, 255, 255, 120);
}

/** Flat-fill a rectangle in a ramp tone. */
function fillTone(buf: PixelBuffer, x: number, y: number, w: number, h: number, c: Rgb, a = 255): void {
  buf.fillRect(x, y, w, h, c[0], c[1], c[2], a);
}

/** Draw a mast/antenna with a faction-accent pennant (chevron for Pact). */
function mast(buf: PixelBuffer, style: FactionStyle, x: number, topY: number, botY: number): void {
  const [dr, dg, db] = style.ramp.shadow;
  strokePolyline(buf, [{ x, y: topY }, { x, y: botY }], [dr, dg, db], 1, 230);
  const [ar, ag, ab] = style.accent;
  if (isSoviet(style)) {
    // Diamond pennant.
    fillPolygon(
      buf,
      [
        { x: x + 1, y: topY },
        { x: x + 5, y: topY + 2 },
        { x: x + 1, y: topY + 4 },
      ],
      [ar, ag, ab],
      255,
    );
  } else {
    // Chevron pennant.
    strokePolyline(
      buf,
      [
        { x: x + 1, y: topY },
        { x: x + 5, y: topY + 2 },
        { x: x + 1, y: topY + 4 },
      ],
      [ar, ag, ab],
      1,
      255,
    );
  }
}

// --- Per-category / per-id silhouette builders -----------------------------
// Each receives the cell buffer, the centred footprint box, the faction style
// and the seeded RNG. They paint the body + signature massing only; the shared
// finish pass adds shadow/highlight/outline.

type Builder = (
  buf: PixelBuffer,
  box: { x: number; y: number; w: number; h: number },
  style: FactionStyle,
  rng: Rng,
) => void;

/** Construction Yard: big block with a roll-up door and a corner crane arm. */
const drawYard: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  fillRoundRect(buf, x, y, w, h, bodyRadius(style), ramp);
  detail(buf, rng, style, x, y, w, h);
  // Wide roll-up door across the lower front.
  const dw = Math.round(w * 0.6);
  const dx = x + Math.round((w - dw) / 2);
  const dy = y + h - Math.round(h * 0.4);
  fillTone(buf, dx, dy, dw, h - (dy - y) - 2, ramp.shadow, 255);
  for (let i = 0; i < dw; i += 3) fillTone(buf, dx + i, dy, 1, h - (dy - y) - 2, ramp.base, 180);
  // Corner gantry/crane arm reaching up-right.
  const [dr, dg, db] = ramp.shadow;
  const baseX = x + w - 6;
  const baseY = y + 4;
  strokePolyline(buf, [{ x: baseX, y: baseY + 10 }, { x: baseX, y: baseY }], [dr, dg, db], 2, 255);
  strokePolyline(buf, [{ x: baseX, y: baseY }, { x: baseX - 14, y: baseY - 6 }], [dr, dg, db], 2, 255);
  strokePolyline(buf, [{ x: baseX - 14, y: baseY - 6 }, { x: baseX - 14, y: baseY }], [dr, dg, db], 1, 230);
  const [ar, ag, ab] = style.accent;
  buf.fillRect(baseX - 15, baseY + 1, 2, 2, ar, ag, ab, 255); // hook block
  glass(buf, style, x + 3, y + 3, 5, 4);
};

/** Power plant: low hall with cooling stacks. `tall` adds a second stack + core. */
function powerPlant(tall: boolean): Builder {
  return (buf, box, style, rng) => {
    const { x, y, w, h } = box;
    const ramp = style.ramp;
    const hallY = y + Math.round(h * 0.45);
    fillRoundRect(buf, x, hallY, w, h - (hallY - y), bodyRadius(style), ramp);
    detail(buf, rng, style, x, hallY, w, h - (hallY - y));
    // Cooling stacks rising above the hall.
    const stackR = 5;
    const drawStack = (sx: number, topY: number): void => {
      fillTone(buf, sx - stackR, topY, stackR * 2, hallY - topY + 3, ramp.base, 255);
      fillTone(buf, sx - stackR, topY, 2, hallY - topY + 3, ramp.light, 200);
      // Rim.
      fillTone(buf, sx - stackR - 1, topY, stackR * 2 + 2, 2, ramp.shadow, 255);
      // Warm/cool vent glow at the mouth.
      const [gr, gg, gb] = style.glass;
      buf.fillRect(sx - stackR + 1, topY + 1, stackR * 2 - 2, 2, gr, gg, gb, 200);
    };
    drawStack(x + Math.round(w * 0.32), y + Math.round(h * 0.16));
    if (tall) {
      drawStack(x + Math.round(w * 0.68), y + 2); // taller second stack
      glass(buf, style, x + Math.round(w * 0.5) - 3, hallY + 4, 6, 5); // glowing core vent
    } else {
      drawStack(x + Math.round(w * 0.68), y + Math.round(h * 0.22));
    }
  };
}

/** Ore Refinery: block with a docking-bay notch and an ore hopper on top. */
const drawRefinery: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  fillRoundRect(buf, x, y, w, h, bodyRadius(style), ramp);
  detail(buf, rng, style, x, y, w, h);
  // Docking-bay notch cut into the lower-left (where the harvester drives in).
  const nw = Math.round(w * 0.42);
  const nh = Math.round(h * 0.34);
  // Carve by overpainting with transparent ground + dark lip.
  for (let yy = y + h - nh; yy < y + h; yy++)
    for (let xx = x; xx < x + nw; xx++) buf.set(xx, yy, 0, 0, 0, 0);
  fillTone(buf, x, y + h - nh - 1, nw + 1, 1, ramp.shadow, 255);
  fillTone(buf, x + nw, y + h - nh - 1, 1, nh + 1, ramp.shadow, 255);
  // Ore hopper: trapezoid on the upper-right.
  const hx = x + Math.round(w * 0.5);
  const hy = y + 3;
  fillPolygon(
    buf,
    [
      { x: hx, y: hy },
      { x: x + w - 3, y: hy },
      { x: x + w - 6, y: hy + Math.round(h * 0.3) },
      { x: hx + 3, y: hy + Math.round(h * 0.3) },
    ],
    ramp,
    255,
  );
  // A few ore nuggets in the hopper mouth (amber regardless of faction).
  for (let i = 0; i < 4; i++) {
    const ox2 = hx + 4 + rng.int(Math.max(1, w - 14));
    buf.blend(ox2, hy + 1 + rng.int(3), 220, 190, 90, 230);
  }
  // Pipework seam down the right edge.
  strokePolyline(buf, [{ x: x + w - 4, y: y + 4 }, { x: x + w - 4, y: y + h - 4 }], ramp.shadow, 2, 200);
};

/** Ore Silo: squat cylindrical tank with a domed top. */
const drawSilo: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  const tankTop = y + Math.round(h * 0.3);
  // Cylinder body.
  const r = Math.min(w, h) * 0.42;
  fillTone(buf, Math.round(cx - r), tankTop, Math.round(r * 2), y + h - tankTop - 2, ramp.base, 255);
  // Left light band / right shade band.
  fillTone(buf, Math.round(cx - r), tankTop, 3, y + h - tankTop - 2, ramp.light, 220);
  fillTone(buf, Math.round(cx + r - 3), tankTop, 3, y + h - tankTop - 2, ramp.shadow, 220);
  // Domed top.
  fillCircle(buf, cx, tankTop, r, ramp);
  for (let yy = Math.round(tankTop); yy < y + h; yy++) {
    // clip dome bottom overflow (dome already drew a full circle)
    void yy;
  }
  // Hazard band + rivets.
  const [ar, ag, ab] = style.accent;
  fillTone(buf, Math.round(cx - r), tankTop + Math.round((y + h - tankTop) * 0.45), Math.round(r * 2), 2, [ar, ag, ab], 200);
  detail(buf, rng, style, Math.round(cx - r), tankTop, Math.round(r * 2), y + h - tankTop - 2);
};

/** Barracks: hall with a front door, a flag/antenna mast and a drill apron. */
const drawBarracks: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  // Apron strip in front (lower band, lighter).
  fillTone(buf, x, y + h - 4, w, 4, ramp.mid, 180);
  const hallH = h - 4;
  fillRoundRect(buf, x, y, w, hallH, bodyRadius(style), ramp);
  detail(buf, rng, style, x, y, w, hallH);
  // Front door (dark arch/rect) centred low.
  const dw = Math.round(w * 0.22);
  const dx = x + Math.round((w - dw) / 2);
  fillTone(buf, dx, y + hallH - Math.round(hallH * 0.5), dw, Math.round(hallH * 0.5), ramp.shadow, 255);
  // Flag/antenna mast at the top-left corner.
  mast(buf, style, x + 3, y - 8, y + 2);
  glass(buf, style, x + w - 9, y + 3, 5, 4);
};

/** War Factory: wide shed with a roller door + chevron hazard stripe + chimney. */
const drawWarFactory: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  fillRoundRect(buf, x, y, w, h, bodyRadius(style), ramp);
  detail(buf, rng, style, x, y, w, h);
  // Big roller door across the front.
  const dw = Math.round(w * 0.55);
  const dx = x + Math.round((w - dw) / 2);
  const dy = y + Math.round(h * 0.4);
  const dh = h - (dy - y) - 3;
  fillTone(buf, dx, dy, dw, dh, ramp.shadow, 255);
  for (let i = 0; i < dh; i += 3) fillTone(buf, dx, dy + i, dw, 1, ramp.base, 140);
  // Chevron hazard stripe along the door lintel.
  const [ar, ag, ab] = style.accent;
  for (let i = 0; i < dw - 4; i += 6) {
    strokePolyline(
      buf,
      [
        { x: dx + i, y: dy - 1 },
        { x: dx + i + 3, y: dy - 4 },
        { x: dx + i + 6, y: dy - 1 },
      ],
      [ar, ag, ab],
      1,
      230,
    );
  }
  // Chimney on the upper-right with a wisp cap.
  const chx = x + w - 8;
  fillTone(buf, chx, y + 2, 5, Math.round(h * 0.4), ramp.base, 255);
  fillTone(buf, chx, y + 2, 2, Math.round(h * 0.4), ramp.light, 200);
  fillTone(buf, chx - 1, y + 2, 7, 2, ramp.shadow, 255);
};

/** Radar Post: tower block topped by a rotating dish on a mast. */
const drawRadar: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const baseY = y + Math.round(h * 0.4);
  fillRoundRect(buf, x, baseY, w, h - (baseY - y), bodyRadius(style), ramp);
  detail(buf, rng, style, x, baseY, w, h - (baseY - y));
  // Short mast up from the block.
  const cx = x + Math.round(w * 0.5);
  const [dr, dg, db] = ramp.shadow;
  strokePolyline(buf, [{ x: cx, y: baseY }, { x: cx, y: y + 6 }], [dr, dg, db], 2, 255);
  // Dish: an open arc facing up-right.
  const dcx = cx + 2;
  const dcy = y + 6;
  const dishPts: Point[] = [];
  for (let a = -Math.PI * 0.75; a <= Math.PI * 0.1; a += 0.25) {
    dishPts.push({ x: dcx + Math.cos(a) * 8, y: dcy + Math.sin(a) * 8 });
  }
  strokePolyline(buf, dishPts, ramp.light, 2, 240);
  // Feed arm + emitter.
  const [ar, ag, ab] = style.accent;
  strokePolyline(buf, [{ x: dcx, y: dcy }, { x: dcx + 5, y: dcy - 4 }], [dr, dg, db], 1, 230);
  buf.fillRect(dcx + 4, dcy - 5, 2, 2, ar, ag, ab, 255);
  glass(buf, style, x + 3, baseY + 3, 5, 4);
};

/** Service Depot: flat repair pad with a gantry arm and a wrench-pad marking. */
const drawServiceDepot: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  // Low pad (flat, open) with a hatched border.
  fillRoundRect(buf, x, y + Math.round(h * 0.2), w, h - Math.round(h * 0.2), bodyRadius(style), ramp);
  // Flat apron inside, lighter.
  const px = x + 4;
  const py = y + Math.round(h * 0.2) + 4;
  const pw = w - 8;
  const ph = h - (py - y) - 4;
  fillTone(buf, px, py, pw, ph, ramp.mid, 255);
  // Wrench-pad marking: a cross/ring in accent.
  const [ar, ag, ab] = style.accent;
  const mcx = px + Math.round(pw / 2);
  const mcy = py + Math.round(ph / 2);
  strokePolyline(buf, [{ x: mcx - 5, y: mcy }, { x: mcx + 5, y: mcy }], [ar, ag, ab], 1, 220);
  strokePolyline(buf, [{ x: mcx, y: mcy - 5 }, { x: mcx, y: mcy + 5 }], [ar, ag, ab], 1, 220);
  // Gantry arm overhanging from the top edge.
  const [dr, dg, db] = ramp.shadow;
  fillTone(buf, x + 2, y, 4, Math.round(h * 0.3), ramp.base, 255);
  strokePolyline(buf, [{ x: x + 4, y: y + 3 }, { x: x + Math.round(w * 0.6), y: y + 3 }], [dr, dg, db], 2, 255);
  buf.fillRect(x + Math.round(w * 0.6) - 1, y + 3, 2, 4, ar, ag, ab, 255); // hoist
  detail(buf, rng, style, px, py, pw, ph);
};

/** Naval Yard: slipway/pier over a water notch. */
const drawNavalYard: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  // Water notch along the bottom.
  const waterH = Math.round(h * 0.32);
  const waterTop = y + h - waterH;
  fillTone(buf, x, waterTop, w, waterH, [40, 86, 132], 255);
  for (let i = 0; i < 3; i++) {
    const wy = waterTop + 2 + i * 3;
    for (let xx = x + 2; xx < x + w - 2; xx += 4) buf.blend(xx, wy, 110, 170, 210, 180);
  }
  // Main building block over the top.
  fillRoundRect(buf, x, y, w, h - waterH, bodyRadius(style), ramp);
  detail(buf, rng, style, x, y, w, h - waterH);
  // Slipway: two piers reaching into the water.
  const [dr, dg, db] = ramp.shadow;
  const pierW = 5;
  fillTone(buf, x + Math.round(w * 0.2), waterTop - 2, pierW, waterH + 2, ramp.mid, 255);
  fillTone(buf, x + Math.round(w * 0.6), waterTop - 2, pierW, waterH + 2, ramp.mid, 255);
  strokePolyline(buf, [{ x: x + Math.round(w * 0.2), y: waterTop }, { x: x + Math.round(w * 0.6) + pierW, y: waterTop }], [dr, dg, db], 1, 200);
  const [ar, ag, ab] = style.accent;
  glass(buf, style, x + w - 9, y + 3, 5, 4);
  buf.fillRect(x + 4, y + 3, 2, 2, ar, ag, ab, 255);
};

/** Airfield: flat apron with a runway strip and a control tower. */
const drawAirfield: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  // Apron slab.
  fillRoundRect(buf, x, y, w, h, bodyRadius(style), ramp);
  // Darker tarmac inset.
  fillTone(buf, x + 3, y + 3, w - 6, h - 6, ramp.shadow, 200);
  // Runway strip with dashed centreline.
  const ry = y + Math.round(h * 0.55);
  fillTone(buf, x + 4, ry - 3, w - 8, 6, ramp.base, 255);
  for (let i = x + 6; i < x + w - 6; i += 7) buf.fillRect(i, ry, 3, 1, 230, 230, 210, 220);
  // Control tower in the upper-left.
  const tw = Math.round(w * 0.22);
  fillRoundRect(buf, x + 3, y + 3, tw, Math.round(h * 0.45), bodyRadius(style), ramp);
  glass(buf, style, x + 4, y + 4, tw - 2, 4); // tower cab windows
  // Beacon on top.
  const [ar, ag, ab] = style.accent;
  buf.fillRect(x + 3 + Math.round(tw / 2) - 1, y + 1, 2, 3, ar, ag, ab, 255);
  detail(buf, rng, style, x + 3, y + 3, tw, Math.round(h * 0.45));
};

/** Tech Lab: small domed lab with sensor dishes/antennae. */
const drawTechLab: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const baseY = y + Math.round(h * 0.45);
  fillRoundRect(buf, x, baseY, w, h - (baseY - y), bodyRadius(style), ramp);
  detail(buf, rng, style, x, baseY, w, h - (baseY - y));
  // Big dome on top.
  const cx = x + w / 2;
  fillCircle(buf, cx, baseY + 1, Math.round(w * 0.34), ramp);
  // Glass band across the dome.
  glass(buf, style, Math.round(cx - w * 0.2), baseY - Math.round(w * 0.1), Math.round(w * 0.4), 3);
  // Antennae/sensor fins.
  const [dr, dg, db] = ramp.shadow;
  const [ar, ag, ab] = style.accent;
  strokePolyline(buf, [{ x: cx - 6, y: baseY - 6 }, { x: cx - 10, y: y + 2 }], [dr, dg, db], 1, 230);
  strokePolyline(buf, [{ x: cx + 6, y: baseY - 6 }, { x: cx + 10, y: y + 2 }], [dr, dg, db], 1, 230);
  buf.fillRect(cx - 11, y + 1, 2, 2, ar, ag, ab, 255);
  buf.fillRect(cx + 9, y + 1, 2, 2, ar, ag, ab, 255);
};

/** Wall: low riveted/crenellated 1x1 slab (clearly not a building). */
const drawWall: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  // Fill a shorter, thicker slab centred in the cell.
  const sh = Math.round(h * 0.72);
  const sy = y + h - sh;
  fillRoundRect(buf, x, sy, w, sh, 1, ramp);
  // Crenellations along the top.
  for (let i = 0; i < w; i += 6) fillTone(buf, x + i, sy, 3, 2, ramp.shadow, 255);
  // Rivets.
  detail(buf, rng, { ...style, faction: "soviets" }, x, sy, w, sh); // always riveted look
  // Light cap.
  for (let xx = x + 1; xx < x + w - 1; xx++) buf.blend(xx, sy + 2, ramp.light[0], ramp.light[1], ramp.light[2], 120);
};

// --- Defenses --------------------------------------------------------------

/** Allies Bunker: low steel pillbox with a firing slit and a stub barrel. */
const drawAlliesBunker: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  const cy = y + h / 2;
  // Low octagon-ish dome.
  fillCircle(buf, cx, cy + 2, Math.min(w, h) * 0.42, ramp);
  fillRoundRect(buf, Math.round(cx - w * 0.36), Math.round(cy), Math.round(w * 0.72), Math.round(h * 0.4), 3, ramp);
  detail(buf, rng, style, Math.round(cx - w * 0.3), Math.round(cy), Math.round(w * 0.6), Math.round(h * 0.35));
  // Firing slit (dark horizontal band) with a glowing centre.
  fillTone(buf, Math.round(cx - w * 0.3), Math.round(cy + 2), Math.round(w * 0.6), 3, ramp.shadow, 255);
  glass(buf, style, Math.round(cx - 3), Math.round(cy + 2), 6, 2);
  // Short barrel pointing up-right.
  const [dr, dg, db] = ramp.shadow;
  strokePolyline(buf, [{ x: cx, y: cy }, { x: cx + 10, y: cy - 8 }], [dr, dg, db], 2, 255);
};

/** Allies Beam Spire: slender tall spire with a focusing lens + blue glow. */
const drawBeamSpire: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Narrow base.
  fillRoundRect(buf, Math.round(cx - w * 0.28), y + Math.round(h * 0.55), Math.round(w * 0.56), Math.round(h * 0.45), 3, ramp);
  detail(buf, rng, style, Math.round(cx - w * 0.22), y + Math.round(h * 0.6), Math.round(w * 0.44), Math.round(h * 0.3));
  // Tall tapering spire.
  fillPolygon(
    buf,
    [
      { x: cx - 4, y: y + Math.round(h * 0.6) },
      { x: cx + 4, y: y + Math.round(h * 0.6) },
      { x: cx + 2, y: y + 6 },
      { x: cx - 2, y: y + 6 },
    ],
    ramp,
    255,
  );
  // Focusing lens crystal at the tip (glowing).
  const [gr, gg, gb] = style.glass;
  fillPolygon(
    buf,
    [
      { x: cx, y: y + 1 },
      { x: cx + 4, y: y + 6 },
      { x: cx, y: y + 11 },
      { x: cx - 4, y: y + 6 },
    ],
    [gr, gg, gb],
    240,
  );
  buf.blend(cx, y + 6, 255, 255, 255, 200);
};

/** Allies Veil Tower: thin support pylon with a field-emitter ring (no barrel). */
const drawVeilTower: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Thin pylon.
  fillRoundRect(buf, Math.round(cx - w * 0.14), y + 6, Math.round(w * 0.28), h - 8, 3, ramp);
  detail(buf, rng, style, Math.round(cx - w * 0.12), y + 10, Math.round(w * 0.24), h - 16);
  // Emitter ring near the top (two arcs + glow dots), no weapon barrel.
  const [gr, gg, gb] = style.glass;
  const ringPts: Point[] = [];
  for (let a = 0; a < Math.PI * 2; a += 0.3) ringPts.push({ x: cx + Math.cos(a) * 9, y: y + 8 + Math.sin(a) * 5 });
  ringPts.push(ringPts[0]);
  strokePolyline(buf, ringPts, [gr, gg, gb], 1, 210);
  buf.blend(cx, y + 8, 255, 255, 255, 180);
  // Three emitter nodes.
  const [ar, ag, ab] = style.accent;
  buf.fillRect(cx - 9, y + 7, 2, 2, ar, ag, ab, 255);
  buf.fillRect(cx + 7, y + 7, 2, 2, ar, ag, ab, 255);
  buf.fillRect(cx - 1, y + 2, 2, 2, ar, ag, ab, 255);
};

/** Soviets Flak Cannon: sandbag emplacement with quad upward-angled barrels. */
const drawFlakCannon: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  const cy = y + h / 2;
  // Sandbag ring (bumpy perimeter) at the base.
  const [br, bg, bb] = ramp.base;
  for (let a = 0; a < Math.PI * 2; a += 0.5) {
    const sx = cx + Math.cos(a) * (w * 0.4);
    const sy = cy + 4 + Math.sin(a) * (h * 0.32);
    fillCircle(buf, sx, sy, 3, ramp);
    void br; void bg; void bb;
  }
  // Central boxy mount.
  fillRoundRect(buf, Math.round(cx - w * 0.22), Math.round(cy - h * 0.1), Math.round(w * 0.44), Math.round(h * 0.4), 1, ramp);
  detail(buf, rng, style, Math.round(cx - w * 0.2), Math.round(cy - h * 0.06), Math.round(w * 0.4), Math.round(h * 0.3));
  // Quad barrels angled up-right.
  const [dr, dg, db] = ramp.shadow;
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 2;
    strokePolyline(
      buf,
      [
        { x: cx + off, y: cy },
        { x: cx + off + 9, y: cy - 11 },
      ],
      [dr, dg, db],
      1,
      255,
    );
  }
  // Amber muzzle glow.
  const [gr, gg, gb] = style.glass;
  buf.fillRect(Math.round(cx + 7), Math.round(cy - 12), 3, 3, gr, gg, gb, 230);
};

/** Soviets Arc Tower: lattice pylon with coil rings and a red arc ball on top. */
const drawArcTower: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Boxy base.
  fillRoundRect(buf, Math.round(cx - w * 0.26), y + Math.round(h * 0.62), Math.round(w * 0.52), Math.round(h * 0.38), 1, ramp);
  detail(buf, rng, style, Math.round(cx - w * 0.22), y + Math.round(h * 0.66), Math.round(w * 0.44), Math.round(h * 0.26));
  // Lattice tower: two converging legs with cross-ties.
  const [dr, dg, db] = ramp.shadow;
  const topY = y + 8;
  const botY = y + Math.round(h * 0.62);
  strokePolyline(buf, [{ x: cx - 6, y: botY }, { x: cx - 2, y: topY }], [dr, dg, db], 1, 255);
  strokePolyline(buf, [{ x: cx + 6, y: botY }, { x: cx + 2, y: topY }], [dr, dg, db], 1, 255);
  for (let t = 0; t <= 3; t++) {
    const ty = botY + ((topY - botY) * t) / 3;
    const lx = cx - 6 + (4 * t) / 3;
    const rx = cx + 6 - (4 * t) / 3;
    strokePolyline(buf, [{ x: lx, y: ty }, { x: rx, y: ty }], [dr, dg, db], 1, 200);
  }
  // Coil rings near the tip.
  const [ar, ag, ab] = style.accent;
  for (let i = 0; i < 2; i++) {
    const ry = topY + 2 + i * 3;
    strokePolyline(buf, [{ x: cx - 4, y: ry }, { x: cx + 4, y: ry }], [ar, ag, ab], 1, 220);
  }
  // Red arc emitter ball.
  const [gr, gg, gb] = style.glass;
  fillCircle(buf, cx, topY, 4, ramp);
  buf.fillRect(cx - 2, topY - 2, 4, 4, gr, gg, gb, 240);
  buf.blend(cx, topY, 255, 230, 180, 220);
};

// --- Superweapons ----------------------------------------------------------

/** Allies Rift Gate: large ring/arch gateway framework with an energy core. */
const drawRiftGate: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Two angled pylon legs.
  fillPolygon(buf, [{ x: x + 6, y: y + h - 2 }, { x: x + 14, y: y + h - 2 }, { x: cx - 4, y: y + 8 }, { x: cx - 10, y: y + 8 }], ramp, 255);
  fillPolygon(buf, [{ x: x + w - 6, y: y + h - 2 }, { x: x + w - 14, y: y + h - 2 }, { x: cx + 4, y: y + 8 }, { x: cx + 10, y: y + 8 }], ramp, 255);
  detail(buf, rng, style, x + 6, y + Math.round(h * 0.55), w - 12, Math.round(h * 0.4));
  // Arch ring across the top.
  const arc: Point[] = [];
  for (let a = Math.PI; a <= Math.PI * 2; a += 0.2) arc.push({ x: cx + Math.cos(a) * (w * 0.42), y: y + 10 + Math.sin(a) * (h * 0.3) });
  strokePolyline(buf, arc, ramp.light, 3, 255);
  // Energy core glow in the gateway mouth.
  const [gr, gg, gb] = style.glass;
  for (let r = 10; r >= 2; r -= 2) {
    const a = r <= 4 ? 230 : 120;
    fillCircle(buf, cx, y + 10, r, { ...ramp, base: [gr, gg, gb], mid: [gr, gg, gb], light: [gr, gg, gb], shadow: [gr, gg, gb], highlight: [255, 255, 255] });
    void a;
  }
  buf.blend(cx, y + 10, 255, 255, 255, 220);
};

/** Soviets Atlas Missile: 2x3 silo with open blast doors and a missile nose. */
const drawAtlasMissile: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Heavy silo block.
  fillRoundRect(buf, x, y + Math.round(h * 0.25), w, Math.round(h * 0.75), 1, ramp);
  detail(buf, rng, style, x, y + Math.round(h * 0.25), w, Math.round(h * 0.75));
  // Open circular silo mouth at the top with blast doors folded back.
  const mouthY = y + Math.round(h * 0.28);
  const mr = Math.round(w * 0.3);
  fillCircle(buf, cx, mouthY, mr, { ...ramp, base: ramp.shadow, mid: ramp.shadow, light: ramp.base, highlight: ramp.base, shadow: [0, 0, 0] });
  // Blast door leaves (two angled slabs).
  const [dr, dg, db] = ramp.shadow;
  fillPolygon(buf, [{ x: cx - mr, y: mouthY }, { x: cx - mr - 6, y: mouthY - 5 }, { x: cx - 2, y: mouthY - 7 }, { x: cx - 2, y: mouthY - 2 }], ramp, 255);
  fillPolygon(buf, [{ x: cx + mr, y: mouthY }, { x: cx + mr + 6, y: mouthY - 5 }, { x: cx + 2, y: mouthY - 7 }, { x: cx + 2, y: mouthY - 2 }], ramp, 255);
  void dr; void dg; void db;
  // Missile nose poking out of the mouth.
  fillPolygon(buf, [{ x: cx - 3, y: mouthY + 2 }, { x: cx + 3, y: mouthY + 2 }, { x: cx, y: mouthY - 8 }], ramp, 255);
  const [ar, ag, ab] = style.accent;
  buf.fillRect(cx - 1, mouthY - 8, 2, 3, ar, ag, ab, 255); // warhead tip
  // Hazard stripes along the base front.
  const [gr, gg, gb] = style.glass;
  for (let i = x + 3; i < x + w - 3; i += 6) buf.fillRect(i, y + h - 4, 3, 2, gr, gg, gb, 200);
};

/** Soviets Aegis Field: squat dome/field projector with a pulsing core. */
const drawAegisField: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  const ramp = style.ramp;
  const cx = x + w / 2;
  // Squat base.
  fillRoundRect(buf, x, y + Math.round(h * 0.45), w, Math.round(h * 0.55), 1, ramp);
  detail(buf, rng, style, x, y + Math.round(h * 0.5), w, Math.round(h * 0.4));
  // Big dome.
  fillCircle(buf, cx, y + Math.round(h * 0.5), Math.round(w * 0.42), ramp);
  // Field projector dishes at the corners of the base.
  const [dr, dg, db] = ramp.shadow;
  strokePolyline(buf, [{ x: x + 4, y: y + Math.round(h * 0.5) }, { x: x + 2, y: y + Math.round(h * 0.3) }], [dr, dg, db], 1, 230);
  strokePolyline(buf, [{ x: x + w - 4, y: y + Math.round(h * 0.5) }, { x: x + w - 2, y: y + Math.round(h * 0.3) }], [dr, dg, db], 1, 230);
  // Pulsing core: concentric glow rings on the dome.
  const [gr, gg, gb] = style.glass;
  for (let r = 10; r >= 2; r -= 3) {
    const ring: Point[] = [];
    for (let a = 0; a < Math.PI * 2; a += 0.3) ring.push({ x: cx + Math.cos(a) * r, y: y + Math.round(h * 0.42) + Math.sin(a) * (r * 0.6) });
    ring.push(ring[0]);
    strokePolyline(buf, ring, [gr, gg, gb], 1, r <= 4 ? 240 : 120);
  }
};

/** Fallback builder for any unforeseen category: a plain faction body block. */
const drawGenericBlock: Builder = (buf, box, style, rng) => {
  const { x, y, w, h } = box;
  fillRoundRect(buf, x, y, w, h, bodyRadius(style), style.ramp);
  detail(buf, rng, style, x, y, w, h);
  glass(buf, style, x + 3, y + 3, 6, 4);
};

/** Resolve the per-id/category silhouette builder. */
function builderFor(spec: BuildingSpriteSpec): Builder {
  const id = spec.key.split("/").pop() ?? "";
  switch (id) {
    // Neutral spine (dispatch by id so power/refinery/factory variants differ).
    case "yard":
      return drawYard;
    case "power-plant":
      return powerPlant(false);
    case "advanced-power-plant":
      return powerPlant(true);
    case "ore-refinery":
      return drawRefinery;
    case "ore-silo":
      return drawSilo;
    case "barracks":
      return drawBarracks;
    case "war-factory":
      return drawWarFactory;
    case "radar-post":
      return drawRadar;
    case "service-depot":
      return drawServiceDepot;
    case "naval-yard":
      return drawNavalYard;
    case "airfield":
      return drawAirfield;
    case "tech-lab":
      return drawTechLab;
    case "wall":
      return drawWall;
    // Allies defenses + super.
    case "bunker":
      return drawAlliesBunker;
    case "beam-spire":
      return drawBeamSpire;
    case "veil-tower":
      return drawVeilTower;
    case "rift-gate":
      return drawRiftGate;
    // Soviets defenses + supers.
    case "flak-cannon":
      return drawFlakCannon;
    case "arc-tower":
      return drawArcTower;
    case "atlas-missile":
      return drawAtlasMissile;
    case "aegis-field":
      return drawAegisField;
    default:
      return drawGenericBlock;
  }
}

export function drawBuilding(atlas: PixelBuffer, spec: BuildingSpriteSpec, ox: number, oy: number): void {
  const style = factionStyle(spec.faction);
  const cell = new PixelBuffer(BUILDING_CELL, BUILDING_CELL);
  const rng = rngForKey(spec.key);
  const box = footprintBox(spec);

  // Signature massing (per id / category).
  builderFor(spec)(cell, box, style, rng);

  // Top-left highlight edge for depth (over whatever the builder drew).
  highlightEdge(cell, style, box.x, box.y, box.w, box.h);

  // Dark outline for readability on terrain (cover a generous region so
  // features that reach outside the footprint box still get edged).
  outline(cell, 0, 0, BUILDING_CELL, BUILDING_CELL, [0, 0, 0], 160);

  // Soft drop shadow toward the lower-right, computed from the final form.
  dropShadow(cell, 0, 0, BUILDING_CELL, BUILDING_CELL, 2, 2, 70);

  for (let y = 0; y < BUILDING_CELL; y++) {
    for (let x = 0; x < BUILDING_CELL; x++) {
      const i = (y * BUILDING_CELL + x) * 4;
      if (cell.data[i + 3] === 0) continue;
      atlas.blend(ox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
    }
  }
}
