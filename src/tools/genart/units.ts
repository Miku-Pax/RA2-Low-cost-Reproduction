/**
 * Unit sprite generation with 8 facings.
 *
 * Each unit produces 8 frames (facings 0..7, 0 = east, counter-clockwise) laid
 * out horizontally in the atlas. A small parametric body is drawn per role:
 *   - infantry: a small 32px body, a torso dot and a facing-aligned barrel;
 *   - vehicle/harvester/mcv: a 48px hull with a rotating turret/nose wedge;
 *   - aircraft: a swept delta pointing along the facing;
 *   - ship: an elongated hull.
 * The facing rotates the directional feature so the unit visibly points the
 * right way. Fully deterministic (seeded per key).
 *
 * Keys follow `unit/<faction>/<id>`, enumerated from the data registry.
 */

import { PixelBuffer } from "./png";
import { facingVector, fillCircle, fillTriangle, outline, rngForKey } from "./draw";
import { rampForFaction, FACINGS, INFANTRY_BOX, UNIT_BOX, type Ramp } from "./style";

export { FACINGS };

export interface UnitSpriteSpec {
  key: string;
  faction: string;
  role: string;
}

/** Each unit frame is a UNIT_BOX square. */
export const UNIT_CELL = UNIT_BOX;

function drawInfantry(cell: PixelBuffer, ramp: Ramp, facing: number): void {
  const cx = UNIT_BOX / 2;
  const cy = UNIT_BOX / 2;
  const inset = (UNIT_BOX - INFANTRY_BOX) / 2;
  // Shadow.
  fillCircle(cell, cx, cy + 6, 7, {
    shadow: [0, 0, 0],
    base: [0, 0, 0],
    mid: [0, 0, 0],
    light: [0, 0, 0],
    highlight: [0, 0, 0],
  });
  // Body.
  fillCircle(cell, cx, cy, 6, ramp);
  // Head.
  fillCircle(cell, cx, cy - 6, 3, ramp);
  // Facing barrel.
  const dir = facingVector(facing);
  const bx = cx + dir.x * 8;
  const by = cy + dir.y * 8;
  const [dr, dg, db] = ramp.shadow;
  cell.blend(Math.round(bx), Math.round(by), dr, dg, db, 255);
  cell.blend(Math.round(cx + dir.x * 6), Math.round(cy + dir.y * 6), dr, dg, db, 255);
  void inset;
  outline(cell, cx - 10, cy - 12, 20, 24, [0, 0, 0], 130);
}

function drawVehicle(cell: PixelBuffer, ramp: Ramp, facing: number, elongated: boolean): void {
  const cx = UNIT_BOX / 2;
  const cy = UNIT_BOX / 2;
  const dir = facingVector(facing);
  const perp = { x: -dir.y, y: dir.x };
  const len = elongated ? 18 : 13;
  const wid = elongated ? 6 : 10;

  // Hull: a quad built from two triangles along the facing axis.
  const fx = cx + dir.x * len;
  const fy = cy + dir.y * len;
  const rx = cx - dir.x * len;
  const ry = cy - dir.y * len;
  const corners = [
    { x: fx + perp.x * wid, y: fy + perp.y * wid },
    { x: fx - perp.x * wid, y: fy - perp.y * wid },
    { x: rx - perp.x * wid, y: ry - perp.y * wid },
    { x: rx + perp.x * wid, y: ry + perp.y * wid },
  ];
  fillTriangle(cell, corners[0].x, corners[0].y, corners[1].x, corners[1].y, corners[2].x, corners[2].y, ramp.base);
  fillTriangle(cell, corners[0].x, corners[0].y, corners[2].x, corners[2].y, corners[3].x, corners[3].y, ramp.base);

  // Turret / cabin.
  fillCircle(cell, cx, cy, elongated ? 4 : 6, ramp);

  // Barrel / nose wedge pointing along facing.
  const noseL = elongated ? 14 : 12;
  const bx = cx + dir.x * noseL;
  const by = cy + dir.y * noseL;
  fillTriangle(
    cell,
    bx,
    by,
    cx + perp.x * 3,
    cy + perp.y * 3,
    cx - perp.x * 3,
    cy - perp.y * 3,
    ramp.highlight,
  );
  outline(cell, 2, 2, UNIT_BOX - 4, UNIT_BOX - 4, [0, 0, 0], 140);
}

function drawAircraft(cell: PixelBuffer, ramp: Ramp, facing: number): void {
  const cx = UNIT_BOX / 2;
  const cy = UNIT_BOX / 2;
  const dir = facingVector(facing);
  const perp = { x: -dir.y, y: dir.x };
  const nose = { x: cx + dir.x * 16, y: cy + dir.y * 16 };
  const tailL = { x: cx - dir.x * 10 + perp.x * 12, y: cy - dir.y * 10 + perp.y * 12 };
  const tailR = { x: cx - dir.x * 10 - perp.x * 12, y: cy - dir.y * 10 - perp.y * 12 };
  fillTriangle(cell, nose.x, nose.y, tailL.x, tailL.y, tailR.x, tailR.y, ramp.light);
  fillCircle(cell, cx, cy, 3, ramp);
  outline(cell, 2, 2, UNIT_BOX - 4, UNIT_BOX - 4, [0, 0, 0], 140);
}

export function drawUnit(atlas: PixelBuffer, spec: UnitSpriteSpec, ox: number, oy: number): void {
  const ramp = rampForFaction(spec.faction);
  // Touch the RNG so adding stochastic detail later stays deterministic per key.
  rngForKey(spec.key);

  for (let f = 0; f < FACINGS; f++) {
    const cell = new PixelBuffer(UNIT_CELL, UNIT_CELL);
    switch (spec.role) {
      case "infantry":
        drawInfantry(cell, ramp, f);
        break;
      case "aircraft":
        drawAircraft(cell, ramp, f);
        break;
      case "ship":
        drawVehicle(cell, ramp, f, true);
        break;
      default:
        // vehicle, harvester, mcv
        drawVehicle(cell, ramp, f, false);
    }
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
