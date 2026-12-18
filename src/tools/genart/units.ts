/**
 * Unit sprite generation with 8 facings.
 *
 * Every unit id - not just every role - renders with a DISTINCT body so units
 * read apart at a glance (the #1 identifiability fix for units, per
 * assets/STYLE_GUIDE.md). A per-id builder paints a 3/4 top-down silhouette in
 * the unit's facing frame: infantry carry a role-specific prop (rifle, toolbox,
 * scoped rifle, flame tank + nozzle, canister + emitter, jetpack + rocket);
 * each vehicle has its own turret/barrel/hull (open buggy, rounded light tank,
 * sleek stealth tank, boxy MBT, coil arc-tank, oversized doomhammer, folded
 * deploy crawler); harvesters are bulky haulers with an ore bin; aircraft are
 * swept deltas; ships are long hulls with a deck gun.
 *
 * The whole silhouette rotates with the facing (frame 0 = east, counter-
 * clockwise, 8 frames per the STYLE_GUIDE facing table) by expressing every
 * point as (along, side) in the facing basis and projecting through
 * facingVector. A top-left light (via the ramp shading in the primitives) and a
 * soft NON-rotating ground shadow give 3/4 depth.
 *
 * Faction styling comes from `factionStyle`: Western Pact cool steel-blue
 * bodies with cyan glass; Red Union olive/red bodies with amber glass; the
 * neutral Base Crawler in steel-grey. Owner/player colour is NOT baked here -
 * the renderer draws the owner ring in a later feature. All incidental detail
 * derives from `rngForKey(spec.key)` so generation stays byte-for-byte
 * deterministic.
 *
 * Keys follow `unit/<faction>/<id>`, enumerated from the data registry. Each
 * unit emits exactly FACINGS=8 directional frames laid out horizontally.
 */

import { PixelBuffer } from "./png";
import {
  facingVector,
  fillCircle,
  fillPolygon,
  strokePolyline,
  outline,
  rngForKey,
  type Point,
} from "./draw";
import { factionStyle, FACINGS, UNIT_BOX, type FactionStyle, type Ramp, type Rgb } from "./style";
import type { Rng } from "../../engine/math/rng";

export { FACINGS };

export interface UnitSpriteSpec {
  key: string;
  faction: string;
  role: string;
}

/** Each unit frame is a UNIT_BOX square. */
export const UNIT_CELL = UNIT_BOX;

/** Cell centre. */
const CX = UNIT_BOX / 2;
const CY = UNIT_BOX / 2;

/**
 * Facing basis for placing body geometry.
 *
 * `along` runs toward the facing (the unit's forward/nose direction), `side`
 * runs to the unit's left. `project(along, side)` maps a body-space coordinate
 * into the cell so the WHOLE silhouette turns with the facing.
 */
interface Basis {
  fwd: { x: number; y: number };
  side: { x: number; y: number };
  project: (along: number, side: number) => Point;
}

function basisFor(facing: number): Basis {
  const fwd = facingVector(facing);
  // Left-hand perpendicular in image space (y is down).
  const side = { x: fwd.y, y: -fwd.x };
  return {
    fwd,
    side,
    project: (a: number, s: number): Point => ({
      x: CX + fwd.x * a + side.x * s,
      y: CY + fwd.y * a + side.y * s,
    }),
  };
}

/** Build a rotated rectangle (box) polygon in the facing basis. */
function boxPoly(
  b: Basis,
  backA: number,
  frontA: number,
  halfW: number,
): Point[] {
  return [
    b.project(frontA, halfW),
    b.project(frontA, -halfW),
    b.project(backA, -halfW),
    b.project(backA, halfW),
  ];
}

/** Soft, non-rotating ground shadow: a flat dark ellipse low in the cell. */
function groundShadow(cell: PixelBuffer, rx: number, ry: number, dropY = 4): void {
  const cx = CX + 2;
  const cy = CY + dropY;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      if (nx * nx + ny * ny <= 1) cell.blend(x, y, 0, 0, 0, 70);
    }
  }
}

/** A short directional barrel/stroke from an origin out along the facing. */
function barrel(
  cell: PixelBuffer,
  b: Basis,
  fromA: number,
  toA: number,
  color: Rgb,
  thickness: number,
  side = 0,
  alpha = 255,
): void {
  strokePolyline(cell, [b.project(fromA, side), b.project(toA, side)], color, thickness, alpha);
}

/** A small glowing glass dot (cockpit/vent/emitter) at a body position. */
function glowDot(cell: PixelBuffer, b: Basis, along: number, side: number, style: FactionStyle, r = 2): void {
  const p = b.project(along, side);
  const [gr, gg, gb] = style.glass;
  fillCircle(cell, p.x, p.y, r, {
    shadow: [gr, gg, gb],
    base: [gr, gg, gb],
    mid: [gr, gg, gb],
    light: [gr, gg, gb],
    highlight: [255, 255, 255],
  });
}

/** A flat (unshaded) ramp built from a single colour, for glass/accents. */
function flat(c: Rgb): Ramp {
  return { shadow: c, base: c, mid: c, light: c, highlight: c };
}

// --- Infantry --------------------------------------------------------------
// Small ~32px body (torso + head) with a facing-oriented role prop. All props
// rotate with the facing; the body stays compact so infantry read as people.

type InfantryProp = "rifle" | "toolbox" | "scoped" | "flamer" | "irradiator" | "jetpack";

function drawInfantry(cell: PixelBuffer, style: FactionStyle, facing: number, prop: InfantryProp): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, 7, 4, 7);

  // Torso: a small rounded body, slightly longer along facing (shoulders).
  fillPolygon(cell, boxPoly(b, -5, 5, 4), ramp, 255);
  fillCircle(cell, CX, CY, 4, ramp);
  // Head toward the facing.
  const head = b.project(3, 0);
  fillCircle(cell, head.x, head.y, 2.4, ramp);
  // Helmet highlight (top-left catch).
  cell.blend(Math.round(head.x - 1), Math.round(head.y - 1), 230, 230, 220, 120);

  const [dr, dg, db] = ramp.shadow;
  const [tr, tg, tb] = style.trim;

  switch (prop) {
    case "rifle": {
      // Short rifle held across, muzzle forward on the right shoulder.
      barrel(cell, b, 2, 11, [dr, dg, db], 2, 3);
      glowDot(cell, b, 11, 3, style, 1);
      break;
    }
    case "scoped": {
      // Long thin scoped rifle, low stance (longer body along facing).
      fillPolygon(cell, boxPoly(b, -6, 4, 3), ramp, 255);
      barrel(cell, b, 1, 15, [dr, dg, db], 2, 2);
      // Scope block mid-barrel.
      const sc = b.project(7, 2);
      fillCircle(cell, sc.x, sc.y, 1.6, flat([tr, tg, tb]));
      break;
    }
    case "toolbox": {
      // Engineer: no weapon, a toolbox held forward + hard-hat read.
      const box = boxPoly(b, 6, 11, 3);
      fillPolygon(cell, box, flat(style.accent), 255);
      outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 60);
      // Hard-hat brighter cap on head.
      cell.blend(Math.round(head.x), Math.round(head.y - 2), 240, 220, 120, 200);
      break;
    }
    case "flamer": {
      // Pyro: fuel tank on the back, nozzle pointing forward with a warm glow.
      const tank = b.project(-6, 0);
      fillCircle(cell, tank.x, tank.y, 3, flat([dr, dg, db]));
      barrel(cell, b, 3, 13, [dr, dg, db], 2, 2);
      glowDot(cell, b, 13, 2, { ...style, glass: [255, 150, 60] }, 2);
      break;
    }
    case "irradiator": {
      // Canister backpack + emitter wand, faint green-tint accent.
      const can = b.project(-6, -2);
      fillCircle(cell, can.x, can.y, 3, flat([dr, dg, db]));
      barrel(cell, b, 2, 12, [tr, tg, tb], 2, 1);
      glowDot(cell, b, 12, 1, { ...style, glass: [150, 230, 130] }, 2);
      break;
    }
    case "jetpack": {
      // Rocketeer: backpack jets + stubby launcher; drawn slightly raised (air).
      const jetL = b.project(-5, 3);
      const jetR = b.project(-5, -3);
      fillCircle(cell, jetL.x, jetL.y, 2, flat([tr, tg, tb]));
      fillCircle(cell, jetR.x, jetR.y, 2, flat([tr, tg, tb]));
      // Exhaust glow behind.
      glowDot(cell, b, -8, 3, { ...style, glass: [255, 180, 90] }, 1.5);
      glowDot(cell, b, -8, -3, { ...style, glass: [255, 180, 90] }, 1.5);
      // Stubby launcher forward.
      barrel(cell, b, 3, 9, [dr, dg, db], 3, 0);
      break;
    }
  }
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 90);
}

// --- Vehicles --------------------------------------------------------------
// Each vehicle is a distinct hull + turret/barrel in the facing basis.

/** Shared track/road-wheel hint along both hull flanks. */
function tracks(cell: PixelBuffer, b: Basis, backA: number, frontA: number, halfW: number, dark: Rgb): void {
  fillPolygon(cell, boxPoly(b, backA, frontA, halfW), flat(dark), 220);
  // Re-inset the body over the tracks is the caller's job; here we just lay the
  // darker track band slightly wider than the hull.
}

/** Scout buggy / scout bike: small, open, light frame with a tiny gun. */
function drawScout(cell: PixelBuffer, style: FactionStyle, facing: number, bike: boolean): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, bike ? 7 : 9, bike ? 4 : 5);
  const halfW = bike ? 3 : 5;
  const back = bike ? -8 : -9;
  const front = bike ? 8 : 9;
  // Open frame hull (thin for the bike).
  fillPolygon(cell, boxPoly(b, back, front, halfW), ramp, 255);
  // Wheels: four corner dots (two for the bike).
  const [dr, dg, db] = ramp.shadow;
  const wheel = (a: number, s: number): void => {
    const p = b.project(a, s);
    fillCircle(cell, p.x, p.y, 2, flat([dr, dg, db]));
  };
  if (bike) {
    wheel(back + 1, 0);
    wheel(front - 1, 0);
  } else {
    wheel(back + 2, halfW);
    wheel(back + 2, -halfW);
    wheel(front - 2, halfW);
    wheel(front - 2, -halfW);
  }
  // Driver / cockpit dot.
  glowDot(cell, b, -1, 0, style, 1.6);
  // Light pintle MG forward.
  barrel(cell, b, 2, bike ? 10 : 12, [dr, dg, db], 1, bike ? 0 : 2);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 110);
}

/** Generic turreted tank with parametric hull + turret + barrel. */
function drawTank(
  cell: PixelBuffer,
  style: FactionStyle,
  facing: number,
  opts: {
    hullBack: number;
    hullFront: number;
    hullHalf: number;
    turretR: number;
    barrelLen: number;
    barrelThick: number;
    boxyTurret: boolean;
    dualBarrel?: boolean;
    shadowRx?: number;
  },
): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, opts.shadowRx ?? opts.hullFront - opts.hullBack - 2, opts.hullHalf);

  const [dr, dg, db] = ramp.shadow;
  // Track bands slightly wider than the hull on each flank.
  tracks(cell, b, opts.hullBack - 1, opts.hullFront + 1, opts.hullHalf + 1.5, [dr, dg, db]);
  // Hull.
  fillPolygon(cell, boxPoly(b, opts.hullBack, opts.hullFront, opts.hullHalf), ramp, 255);
  // Front glacis highlight.
  strokePolyline(
    cell,
    [b.project(opts.hullFront, opts.hullHalf), b.project(opts.hullFront, -opts.hullHalf)],
    ramp.light,
    1,
    180,
  );

  // Turret.
  if (opts.boxyTurret) {
    fillPolygon(cell, boxPoly(b, -4, 4, opts.turretR), ramp, 255);
  } else {
    const t = b.project(0, 0);
    fillCircle(cell, t.x, t.y, opts.turretR, ramp);
  }
  // Cockpit / sensor glint on the turret.
  glowDot(cell, b, 1, -opts.turretR * 0.4, style, 1.4);

  // Barrel(s) forward.
  if (opts.dualBarrel) {
    barrel(cell, b, 2, opts.barrelLen, [dr, dg, db], opts.barrelThick, 2);
    barrel(cell, b, 2, opts.barrelLen, [dr, dg, db], opts.barrelThick, -2);
  } else {
    barrel(cell, b, 2, opts.barrelLen, [dr, dg, db], opts.barrelThick, 0);
  }
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 120);
}

/** Phantom tank: sleek low stealth hull, long thin barrel, faint cloak shimmer. */
function drawPhantom(cell: PixelBuffer, style: FactionStyle, facing: number): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, 10, 5);
  const [dr, dg, db] = ramp.shadow;
  // Long sleek hexagonal hull.
  fillPolygon(
    cell,
    [
      b.project(14, 0),
      b.project(6, 5),
      b.project(-10, 5),
      b.project(-13, 0),
      b.project(-10, -5),
      b.project(6, -5),
    ],
    ramp,
    255,
  );
  // Low rounded turret.
  const t = b.project(-1, 0);
  fillCircle(cell, t.x, t.y, 4, ramp);
  // Long thin barrel.
  barrel(cell, b, 2, 18, [dr, dg, db], 1, 0);
  // Cloak shimmer: translucent cyan streaks along the flanks.
  const [gr, gg, gb] = style.glass;
  strokePolyline(cell, [b.project(5, 4), b.project(-9, 4)], [gr, gg, gb], 1, 70);
  strokePolyline(cell, [b.project(5, -4), b.project(-9, -4)], [gr, gg, gb], 1, 70);
  glowDot(cell, b, 0, 0, style, 1.4);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 100);
}

/** Arc tank: heavy hull with a coil/emitter column instead of a barrel. */
function drawArcTank(cell: PixelBuffer, style: FactionStyle, facing: number): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, 11, 6);
  const [dr, dg, db] = ramp.shadow;
  tracks(cell, b, -11, 11, 8, [dr, dg, db]);
  fillPolygon(cell, boxPoly(b, -10, 10, 7), ramp, 255);
  // Central coil mount (boxy).
  fillPolygon(cell, boxPoly(b, -3, 4, 5), ramp, 255);
  // Coil rings stacked forward instead of a barrel.
  const [ar, ag, ab] = style.accent;
  for (let i = 0; i < 3; i++) {
    const a = 4 + i * 3;
    strokePolyline(cell, [b.project(a, 3), b.project(a, -3)], [ar, ag, ab], 1, 220);
  }
  // Red arc emitter tip.
  glowDot(cell, b, 14, 0, { ...style, glass: [255, 120, 90] }, 2.4);
  glowDot(cell, b, 0, 0, style, 1.6);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 120);
}

/** Base Crawler (MCV): bulky deployable rig with tracks + folded deploy frame. */
function drawCrawler(cell: PixelBuffer, style: FactionStyle, facing: number): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, 12, 7);
  const [dr, dg, db] = ramp.shadow;
  // Wide tracks.
  tracks(cell, b, -13, 13, 9, [dr, dg, db]);
  // Big boxy body.
  fillPolygon(cell, boxPoly(b, -12, 12, 7.5), ramp, 255);
  // Folded deploy structure on top (a smaller raised box + fold lines).
  fillPolygon(cell, boxPoly(b, -5, 6, 5), ramp, 255);
  const [tr, tg, tb] = style.trim;
  strokePolyline(cell, [b.project(-5, 5), b.project(6, 5)], [tr, tg, tb], 1, 200);
  strokePolyline(cell, [b.project(-5, -5), b.project(6, -5)], [tr, tg, tb], 1, 200);
  strokePolyline(cell, [b.project(0, 5), b.project(0, -5)], [tr, tg, tb], 1, 160);
  // Deploy indicator glow (not a weapon).
  glowDot(cell, b, 0, 0, style, 2);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 130);
}

/** Harvester: bulky hauler with a collector bucket in front and an ore bin. */
function drawHarvester(cell: PixelBuffer, style: FactionStyle, facing: number, boxy: boolean): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, 12, 7);
  const [dr, dg, db] = ramp.shadow;
  const half = boxy ? 8 : 7;
  tracks(cell, b, -13, 11, half + 1.5, [dr, dg, db]);
  // Main body / ore bin (taller block toward the back).
  fillPolygon(cell, boxPoly(b, -12, 6, half), ramp, 255);
  // Ore bin lid: amber ore peeking out of the bin.
  const binTop = boxPoly(b, -10, 2, half - 2);
  fillPolygon(cell, binTop, flat([ramp.mid[0], ramp.mid[1], ramp.mid[2]]), 255);
  for (let i = 0; i < 5; i++) {
    const p = b.project(-9 + i * 2.5, -2 + (i % 3) * 2);
    cell.blend(Math.round(p.x), Math.round(p.y), 220, 190, 90, 230);
  }
  // Collector bucket / intake at the front (a trapezoid mouth).
  fillPolygon(
    cell,
    [b.project(6, half - 1), b.project(6, -(half - 1)), b.project(14, -(half + 1)), b.project(14, half + 1)],
    flat([dr, dg, db]),
    255,
  );
  // Intake teeth.
  const [tr, tg, tb] = style.trim;
  for (let i = -2; i <= 2; i++) {
    const p = b.project(14, i * 3);
    cell.blend(Math.round(p.x), Math.round(p.y), tr, tg, tb, 220);
  }
  glowDot(cell, b, -2, boxy ? -4 : -3, style, 1.4);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 130);
}

/** Aircraft: swept delta/arrow with wings, tail and a cockpit along the nose. */
function drawAircraft(cell: PixelBuffer, style: FactionStyle, facing: number): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  // Aircraft "sit above": longer shadow offset below.
  groundShadow(cell, 9, 4, 9);
  // Swept delta: sharp nose, swept-back wingtips, notched tail.
  const body: Point[] = [
    b.project(16, 0), // nose
    b.project(-2, 3), // right wing root
    b.project(-10, 10), // right wingtip (swept back)
    b.project(-8, 2),
    b.project(-14, 4), // right tailplane
    b.project(-12, 0),
    b.project(-14, -4), // left tailplane
    b.project(-8, -2),
    b.project(-10, -10), // left wingtip
    b.project(-2, -3), // left wing root
  ];
  fillPolygon(cell, body, ramp, 255);
  // Fuselage spine highlight.
  strokePolyline(cell, [b.project(14, 0), b.project(-10, 0)], ramp.light, 1, 160);
  // Cockpit dot near the nose.
  glowDot(cell, b, 8, 0, style, 1.6);
  // Twin engine glow at the tail.
  const [gr, gg, gb] = style.glass;
  strokePolyline(cell, [b.project(-13, 2), b.project(-13, -2)], [gr, gg, gb], 2, 200);
  void gr; void gg; void gb;
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 100);
}

/** Ship: long hull with a bow, superstructure and a deck gun; cruiser longer. */
function drawShip(cell: PixelBuffer, style: FactionStyle, facing: number, cruiser: boolean): void {
  const b = basisFor(facing);
  const ramp = style.ramp;
  groundShadow(cell, cruiser ? 16 : 13, 5);
  const [dr, dg, db] = ramp.shadow;
  const bow = cruiser ? 19 : 15;
  const stern = cruiser ? -17 : -13;
  const half = 5;
  // Wake trailing the stern opposite the facing.
  const [gr, gg, gb] = style.glass;
  strokePolyline(cell, [b.project(stern, 0), b.project(stern - 6, 2)], [210, 225, 240], 1, 90);
  strokePolyline(cell, [b.project(stern, 0), b.project(stern - 6, -2)], [210, 225, 240], 1, 90);
  void gr; void gg; void gb;
  // Pointed hull (bow forward, square stern).
  fillPolygon(
    cell,
    [
      b.project(bow, 0),
      b.project(bow - 6, half),
      b.project(stern, half),
      b.project(stern, -half),
      b.project(bow - 6, -half),
    ],
    ramp,
    255,
  );
  // Superstructure block amidships.
  fillPolygon(cell, boxPoly(b, -4, 3, half - 2), ramp, 255);
  // Deck gun forward (cruiser gets a taller turret stack + longer gun).
  const t = b.project(cruiser ? 5 : 4, 0);
  fillCircle(cell, t.x, t.y, cruiser ? 4 : 3, ramp);
  barrel(cell, b, cruiser ? 7 : 6, cruiser ? 18 : 13, [dr, dg, db], 2, 0);
  if (cruiser) {
    // Second (aft) turret stack.
    const a = b.project(-6, 0);
    fillCircle(cell, a.x, a.y, 3, ramp);
    barrel(cell, b, -4, 4, [dr, dg, db], 1, 0);
  }
  glowDot(cell, b, -1, -1, style, 1.4);
  outline(cell, 0, 0, UNIT_BOX, UNIT_BOX, [0, 0, 0], 110);
}

// --- Dispatch --------------------------------------------------------------

/** The per-facing painter chosen for a unit spec. */
type FacingPainter = (cell: PixelBuffer, facing: number) => void;

/** Resolve the per-id painter (falls back to role defaults for safety). */
function painterFor(spec: UnitSpriteSpec, style: FactionStyle): FacingPainter {
  const id = spec.key.split("/").pop() ?? "";
  switch (id) {
    // Infantry (per-id prop).
    case "rifleman":
      return (c, f) => drawInfantry(c, style, f, "rifle");
    case "trooper":
      return (c, f) => drawInfantry(c, style, f, "rifle");
    case "engineer":
      return (c, f) => drawInfantry(c, style, f, "toolbox");
    case "marksman":
      return (c, f) => drawInfantry(c, style, f, "scoped");
    case "pyro":
      return (c, f) => drawInfantry(c, style, f, "flamer");
    case "irradiator":
      return (c, f) => drawInfantry(c, style, f, "irradiator");
    case "rocketeer":
      return (c, f) => drawInfantry(c, style, f, "jetpack");

    // Vehicles (per-id hull/turret).
    case "scout-buggy":
      return (c, f) => drawScout(c, style, f, false);
    case "scout":
      return (c, f) => drawScout(c, style, f, true);
    case "hunter-tank":
      return (c, f) =>
        drawTank(c, style, f, {
          hullBack: -10,
          hullFront: 10,
          hullHalf: 7,
          turretR: 5,
          barrelLen: 15,
          barrelThick: 2,
          boxyTurret: false,
        });
    case "phantom-tank":
      return (c, f) => drawPhantom(c, style, f);
    case "rhombus-mbt":
      return (c, f) =>
        drawTank(c, style, f, {
          hullBack: -11,
          hullFront: 11,
          hullHalf: 8,
          turretR: 6,
          barrelLen: 17,
          barrelThick: 3,
          boxyTurret: true,
        });
    case "arc-tank":
      return (c, f) => drawArcTank(c, style, f);
    case "doomhammer":
      return (c, f) =>
        drawTank(c, style, f, {
          hullBack: -16,
          hullFront: 16,
          hullHalf: 9,
          turretR: 7,
          barrelLen: 22,
          barrelThick: 3,
          boxyTurret: true,
          dualBarrel: true,
          shadowRx: 16,
        });
    case "base-crawler":
      return (c, f) => drawCrawler(c, style, f);

    // Harvesters.
    case "warp-harvester":
      return (c, f) => drawHarvester(c, style, f, false);
    case "ore-crawler":
      return (c, f) => drawHarvester(c, style, f, true);

    // Aircraft.
    case "interceptor":
    case "talon":
      return (c, f) => drawAircraft(c, style, f);

    // Ships.
    case "frigate":
      return (c, f) => drawShip(c, style, f, false);
    case "siege-cruiser":
      return (c, f) => drawShip(c, style, f, true);
  }

  // Role fallbacks keep coverage safe if a new id is added before art exists.
  switch (spec.role) {
    case "infantry":
      return (c, f) => drawInfantry(c, style, f, "rifle");
    case "aircraft":
      return (c, f) => drawAircraft(c, style, f);
    case "ship":
      return (c, f) => drawShip(c, style, f, false);
    case "harvester":
      return (c, f) => drawHarvester(c, style, f, false);
    case "mcv":
      return (c, f) => drawCrawler(c, style, f);
    default:
      return (c, f) =>
        drawTank(c, style, f, {
          hullBack: -10,
          hullFront: 10,
          hullHalf: 7,
          turretR: 5,
          barrelLen: 15,
          barrelThick: 2,
          boxyTurret: false,
        });
  }
}

export function drawUnit(atlas: PixelBuffer, spec: UnitSpriteSpec, ox: number, oy: number): void {
  const style = factionStyle(spec.faction);
  // Touch the RNG so seeded incidental detail stays deterministic per key.
  const rng: Rng = rngForKey(spec.key);
  void rng;

  const paint = painterFor(spec, style);

  for (let f = 0; f < FACINGS; f++) {
    const cell = new PixelBuffer(UNIT_CELL, UNIT_CELL);
    paint(cell, f);
    const fox = ox + f * UNIT_CELL;
    for (let y = 0; y < UNIT_CELL; y++) {
      for (let x = 0; x < UNIT_CELL; x++) {
        const i = (y * UNIT_CELL + x) * 4;
        if (cell.data[i + 3] === 0) continue;
        atlas.set(fox + x, oy + y, cell.data[i], cell.data[i + 1], cell.data[i + 2], cell.data[i + 3]);
      }
    }
  }
}
